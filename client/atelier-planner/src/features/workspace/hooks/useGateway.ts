import { useCallback, useEffect, useRef, useState } from 'react';
import { isTauriDesktop, syncDesktopSetting } from '../../../platform/desktopBridge';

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

export function getGatewayConfig(): { enabled: boolean; url: string } {
  let storedEnabled: string | null = null;
  let storedUrl: string | null = null;
  let queryGateway: string | null = null;
  try {
    storedEnabled = window.localStorage.getItem(GATEWAY_ENABLED_KEY);
    storedUrl = window.localStorage.getItem(GATEWAY_URL_KEY);
    if (window.location?.search) {
      queryGateway = new URLSearchParams(window.location.search).get('gateway');
    }
  } catch {
    // Ignore storage read failures
  }

  const queryValid = sanitizeGatewayUrl(queryGateway);
  if (queryValid) {
    return { enabled: true, url: queryValid };
  }

  const url = sanitizeGatewayUrl(storedUrl) ?? DEFAULT_GATEWAY_URL;
  // In standalone Tauri desktop and packaged production builds, default to local offline mode
  // unless the user explicitly enables the optional external cognitive gateway.
  const isViteDev = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
  const enabled =
    storedEnabled === 'true' ||
    (storedEnabled === null && !isTauriDesktop() && isViteDev && queryGateway !== 'off');
  return { enabled, url };
}

export function setGatewayConfig(enabled: boolean, url?: string): void {
  syncDesktopSetting(GATEWAY_ENABLED_KEY, enabled ? 'true' : 'false');
  if (url !== undefined) {
    const valid = sanitizeGatewayUrl(url) ?? DEFAULT_GATEWAY_URL;
    syncDesktopSetting(GATEWAY_URL_KEY, valid);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(GATEWAY_CONFIG_EVENT));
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

  const { enabled: gatewayEnabled, url: gatewayUrl } = getGatewayConfig();

  useEffect(() => {
    if (!gatewayEnabled) {
      wsRef.current?.close();
      wsRef.current = null;
      return;
    }

    let disposed = false;
    let retry = 0;
    let reconnectTimer: number | null = null;
    let ws: WebSocket | null = null;

    const connect = () => {
      if (disposed) return;
      try {
        ws = new WebSocket(gatewayUrl);
      } catch {
        setSocketConnected(false);
        return;
      }
      wsRef.current = ws;
      ws.onopen = () => {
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
      ws.onerror = () => ws?.close();
      ws.onmessage = (e) => {
        try {
          cbRef.current(JSON.parse(e.data) as GatewayMessage);
        } catch (err) {
          console.error('WS parse error', err);
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
      wsRef.current = null;
    };
  }, [gatewayEnabled, gatewayUrl, configVersion]);

  const sendMessage = useCallback((msg: unknown) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  return { isConnected: gatewayEnabled && socketConnected, sendMessage };
};
