import { useCallback, useEffect, useRef, useState } from 'react';
import { syncDesktopSetting } from '../../../platform/desktopBridge';

export interface GatewayMessage {
  type: 'agent_status' | 'terminal_log' | 'cognitive_step' | 'cognitive_complete' | 'approval_required';
  task_id: string;
  agent_id?: string;
  status?: string;
  log?: string;
  step?: string;
  message?: string;
  sub_task_id?: string;
  role?: string;
  command?: string;
}

export const DEFAULT_GATEWAY_URL = 'ws://127.0.0.1:8000/ws/cognitive';
const GATEWAY_ENABLED_KEY = 'atelier.gatewayEnabled.v1';
const GATEWAY_URL_KEY = 'atelier.gatewayUrl.v1';
const GATEWAY_TOKEN_KEY = 'atelier.gatewayToken.v1';
const GATEWAY_CONFIG_EVENT = 'atelier:gateway-config';

export function sanitizeGatewayUrl(raw?: string | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isLocalHost =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '::1';
    if (parsed.protocol === 'wss:' || (parsed.protocol === 'ws:' && isLocalHost)) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function closeWebSocketSafely(socket: WebSocket | null): void {
  if (!socket) return;
  socket.onopen = null;
  socket.onclose = null;
  socket.onmessage = null;
  if (socket.readyState === WebSocket.CONNECTING) {
    // Closing synchronously while CONNECTING emits Chromium's "WebSocket is closed before the connection is established" warning.
    socket.onerror = () => { };
    socket.addEventListener('open', () => socket.close(), { once: true });
    return;
  }
  socket.onerror = null;
  if (socket.readyState === WebSocket.OPEN) {
    socket.close();
  }
}

export function getGatewayConfig(): { enabled: boolean; url: string; token: string } {
  let storedEnabled: string | null = null;
  let storedUrl: string | null = null;
  let storedToken: string | null = null;
  let queryGateway: string | null = null;
  let queryToken: string | null = null;
  try {
    if (typeof window !== 'undefined') {
      storedEnabled = window.localStorage?.getItem(GATEWAY_ENABLED_KEY) ?? null;
      storedUrl = window.localStorage?.getItem(GATEWAY_URL_KEY) ?? null;
      storedToken = window.localStorage?.getItem(GATEWAY_TOKEN_KEY) ?? null;
      if (window.location?.search) {
        const qs = new URLSearchParams(window.location.search);
        queryGateway = qs.get('gateway');
        queryToken = qs.get('token');
      }
    }
  } catch {
    // Ignore storage read failures
  }

  const token = (queryToken ?? storedToken ?? '').trim();

  if (queryGateway === 'off') {
    return { enabled: false, url: sanitizeGatewayUrl(storedUrl) ?? DEFAULT_GATEWAY_URL, token };
  }

  const queryValid = sanitizeGatewayUrl(queryGateway);
  if (queryValid) {
    return { enabled: true, url: queryValid, token };
  }

  const url = sanitizeGatewayUrl(storedUrl) ?? DEFAULT_GATEWAY_URL;
  // Standalone local workspace mode stays offline unless explicitly enabled via Settings or ?gateway=<ws-url>.
  const enabled = storedEnabled === 'true';
  return { enabled, url, token };
}

export function setGatewayConfig(enabled: boolean, url?: string, token?: string): void {
  syncDesktopSetting(GATEWAY_ENABLED_KEY, enabled ? 'true' : 'false');
  if (url !== undefined) {
    const valid = sanitizeGatewayUrl(url) ?? DEFAULT_GATEWAY_URL;
    syncDesktopSetting(GATEWAY_URL_KEY, valid);
  }
  if (token !== undefined) {
    syncDesktopSetting(GATEWAY_TOKEN_KEY, token.trim());
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GATEWAY_CONFIG_EVENT));
  }
}

export function buildAuthenticatedGatewayUrl(baseUrl: string, token: string): string {
  const trimmed = token.trim();
  if (!trimmed) return baseUrl;
  try {
    const parsed = new URL(baseUrl);
    if (!parsed.searchParams.has('token')) {
      parsed.searchParams.set('token', trimmed);
    }
    return parsed.toString();
  } catch {
    return baseUrl;
  }
}

export const useGateway = (onMessage: (msg: GatewayMessage) => void) => {
  const [socketConnected, setSocketConnected] = useState(false);
  const [configVersion, setConfigVersion] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const cbRef = useRef(onMessage);
  useEffect(() => {
    cbRef.current = onMessage;
  });

  useEffect(() => {
    const onConfigChange = () => setConfigVersion((v) => v + 1);
    window.addEventListener(GATEWAY_CONFIG_EVENT, onConfigChange);
    return () => window.removeEventListener(GATEWAY_CONFIG_EVENT, onConfigChange);
  }, []);

  const { enabled: gatewayEnabled, url: gatewayUrl, token: gatewayToken } = getGatewayConfig();
  const connectUrl = buildAuthenticatedGatewayUrl(gatewayUrl, gatewayToken);

  useEffect(() => {
    if (!gatewayEnabled) {
      closeWebSocketSafely(wsRef.current);
      wsRef.current = null;
      return;
    }

    let disposed = false;
    let retry = 0;
    let connectTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let ws: WebSocket | null = null;

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(connectUrl);
      } catch {
        setSocketConnected(false);
        return;
      }
      wsRef.current = ws;
      ws.onopen = () => {
        if (disposed) {
          closeWebSocketSafely(ws);
          return;
        }
        retry = 0;
        setSocketConnected(true);
      };
      ws.onclose = () => {
        setSocketConnected(false);
        if (!disposed) {
          const delayMs = Math.min(10_000, 1000 * 2 ** retry++);
          reconnectTimer = window.setTimeout(connect, delayMs);
        }
      };
      ws.onerror = () => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };
      ws.onmessage = (e) => {
        try {
          cbRef.current(JSON.parse(e.data) as GatewayMessage);
        } catch (err) {
          console.error('WS parse error', err);
        }
      };
    };

    connectTimer = window.setTimeout(connect, 0);
    return () => {
      disposed = true;
      if (connectTimer !== null) window.clearTimeout(connectTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      closeWebSocketSafely(ws);
      wsRef.current = null;
    };
  }, [gatewayEnabled, connectUrl, configVersion]);

  const sendMessage = useCallback((msg: unknown) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  return { isConnected: gatewayEnabled && socketConnected, sendMessage };
};
