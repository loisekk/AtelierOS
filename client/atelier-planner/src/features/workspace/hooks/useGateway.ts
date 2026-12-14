import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { isTauriDesktop, syncDesktopSetting } from '../../../platform/desktopBridge';

export interface GatewaySendResult {
  sent: boolean;
  error?: string;
}

interface SidecarWsCredentials {
  wsUrl: string;
  uiWsToken: string;
}

const WS_OPEN_STATE = typeof WebSocket !== 'undefined' ? WebSocket.OPEN : 1;

export function dispatchGatewaySocketMessage(
  socket: { readyState: number; send: (data: string) => void } | null,
  enabled: boolean,
  authenticated: boolean,
  msg: unknown,
  fallbackError?: string | null,
): GatewaySendResult {
  if (!enabled) {
    return { sent: false, error: 'Developer Gateway is disabled (standalone offline mode).' };
  }
  if (!socket || socket.readyState !== WS_OPEN_STATE) {
    return { sent: false, error: fallbackError || 'Python Gateway socket is not connected.' };
  }
  if (!authenticated) {
    return { sent: false, error: fallbackError || 'Python Gateway session is not authenticated.' };
  }
  try {
    socket.send(JSON.stringify(msg));
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Failed to transmit message to Python Gateway.',
    };
  }
}

export interface GatewayMessage {
  type: 'agent_status' | 'terminal_log' | 'cognitive_step' | 'cognitive_complete' | 'approval_required' | 'auth_ok';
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
      // Never retain bearer tokens inside URL query strings (access logs / history / telemetry).
      parsed.searchParams.delete('token');
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

export function stripGatewayTokenFromUrl(rawUrl: string): string {
  return sanitizeGatewayUrl(rawUrl) ?? rawUrl.split('?')[0];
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
      // Migrate any legacy localStorage token into session-only memory and clear disk persistence.
      const legacyToken = window.localStorage?.getItem(GATEWAY_TOKEN_KEY) ?? null;
      if (legacyToken !== null) {
        window.localStorage?.removeItem(GATEWAY_TOKEN_KEY);
        if (legacyToken.trim()) {
          window.sessionStorage?.setItem(GATEWAY_TOKEN_KEY, legacyToken.trim());
        }
      }
      storedToken = window.sessionStorage?.getItem(GATEWAY_TOKEN_KEY) ?? null;
      if (window.location?.search) {
        const qs = new URLSearchParams(window.location.search);
        queryGateway = qs.get('gateway');
        queryToken = qs.get('token');
        if (queryToken !== null) {
          if (queryToken.trim()) {
            window.sessionStorage?.setItem(GATEWAY_TOKEN_KEY, queryToken.trim());
          }
          // Scrub token out of address bar / history immediately.
          qs.delete('token');
          const nextSearch = qs.toString();
          const cleanLoc = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
          window.history?.replaceState?.(null, '', cleanLoc);
        }
      }
    }
  } catch {
    // Ignore storage read failures
  }

  const desktopMode = isTauriDesktop();
  try {
    if (desktopMode && typeof window !== 'undefined') {
      // Desktop runtime fetches scoped per-launch WS credentials from Rust IPC in memory only.
      window.localStorage?.removeItem(GATEWAY_TOKEN_KEY);
      window.sessionStorage?.removeItem(GATEWAY_TOKEN_KEY);
    }
  } catch {
    // Ignore storage cleanup failures
  }

  const token = desktopMode ? '' : (queryToken ?? storedToken ?? '').trim();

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
    try {
      const cleaned = token.trim();
      window.localStorage?.removeItem(GATEWAY_TOKEN_KEY);
      if (cleaned) window.sessionStorage?.setItem(GATEWAY_TOKEN_KEY, cleaned);
      else window.sessionStorage?.removeItem(GATEWAY_TOKEN_KEY);
    } catch {
      // Ignore storage failures in restricted webviews
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GATEWAY_CONFIG_EVENT));
  }
}

export const useGateway = (onMessage: (msg: GatewayMessage) => void) => {
  const [socketConnected, setSocketConnected] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [configVersion, setConfigVersion] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const authenticatedRef = useRef(false);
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
  const connectUrl = stripGatewayTokenFromUrl(gatewayUrl);
  const desktopMode = isTauriDesktop();

  useEffect(() => {
    if (!gatewayEnabled) {
      authenticatedRef.current = false;
      closeWebSocketSafely(wsRef.current);
      wsRef.current = null;
      return;
    }

    let disposed = false;
    let retry = 0;
    let connectTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let ws: WebSocket | null = null;

    const scheduleReconnect = () => {
      if (disposed) return;
      const delayMs = Math.min(10_000, 1000 * 2 ** retry++);
      reconnectTimer = window.setTimeout(() => {
        void connect();
      }, delayMs);
    };

    const connect = async () => {
      if (disposed) return;
      let targetUrl = connectUrl;
      let runtimeToken = gatewayToken;

      if (desktopMode) {
        try {
          const creds = await invoke<SidecarWsCredentials>('sidecar_get_ws_credentials');
          if (disposed) return;
          targetUrl = stripGatewayTokenFromUrl(creds.wsUrl) || connectUrl;
          runtimeToken = creds.uiWsToken;
        } catch (err) {
          if (disposed) return;
          authenticatedRef.current = false;
          setSocketConnected(false);
          setConnectionError(err instanceof Error ? err.message : String(err));
          scheduleReconnect();
          return;
        }
      }

      if (disposed) return;
      try {
        ws = new WebSocket(targetUrl);
      } catch (err) {
        authenticatedRef.current = false;
        setSocketConnected(false);
        setConnectionError(err instanceof Error ? err.message : 'Failed to open WebSocket connection.');
        scheduleReconnect();
        return;
      }

      authenticatedRef.current = false;
      wsRef.current = ws;
      ws.onopen = () => {
        if (disposed) {
          closeWebSocketSafely(ws);
          return;
        }
        if (!runtimeToken) {
          setConnectionError('Gateway WS authentication token missing.');
          closeWebSocketSafely(ws);
          return;
        }
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'auth', token: runtimeToken }));
          runtimeToken = '';
        }
      };
      ws.onclose = (ev) => {
        const wasAuthenticated = authenticatedRef.current;
        authenticatedRef.current = false;
        setSocketConnected(false);
        if (!disposed) {
          setConnectionError(
            ev.reason
              ? ev.reason
              : wasAuthenticated
                ? 'Gateway connection closed.'
                : 'Gateway authentication failed or sidecar unavailable.',
          );
          scheduleReconnect();
        }
      };
      ws.onerror = () => {
        authenticatedRef.current = false;
        setConnectionError('Gateway socket transport error.');
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.close();
        }
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data) as GatewayMessage;
          if (msg.type === 'auth_ok') {
            authenticatedRef.current = true;
            retry = 0;
            setConnectionError(null);
            setSocketConnected(true);
            return;
          }
          cbRef.current(msg);
        } catch (err) {
          console.error('WS parse error:', err instanceof Error ? err.message : 'invalid payload');
        }
      };
    };

    connectTimer = window.setTimeout(() => {
      void connect();
    }, 0);
    return () => {
      disposed = true;
      authenticatedRef.current = false;
      if (connectTimer !== null) window.clearTimeout(connectTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      closeWebSocketSafely(ws);
      wsRef.current = null;
    };
  }, [gatewayEnabled, connectUrl, gatewayToken, desktopMode, configVersion]);

  const sendMessage = useCallback(
    (msg: unknown): GatewaySendResult =>
      dispatchGatewaySocketMessage(
        wsRef.current,
        gatewayEnabled,
        authenticatedRef.current,
        msg,
        connectionError,
      ),
    [gatewayEnabled, connectionError],
  );

  return {
    isConnected: gatewayEnabled && socketConnected,
    connectionError: gatewayEnabled ? connectionError : null,
    sendMessage,
  };
};
