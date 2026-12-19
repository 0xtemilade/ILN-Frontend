import { INDEXER_WS_URL } from '@/constants';
import type { ParsedContractEvent } from '@/lib/contract-events';

export interface IndexerWebSocketOptions {
  onEvent: (event: ParsedContractEvent) => void;
  onStatusChange?: (status: 'connected' | 'disconnected' | 'error' | 'connecting') => void;
  maxReconnectAttempts?: number;
  reconnectDelayMs?: number;
  maxReconnectDelayMs?: number;
}

export interface IndexerWebSocketHandle {
  close: () => void;
  isConnected: () => boolean;
}

const DEFAULT_MAX_RECONNECT_ATTEMPTS = 5;
const DEFAULT_RECONNECT_DELAY_MS = 2000;
const DEFAULT_MAX_RECONNECT_DELAY_MS = 30000;
const RECONNECT_JITTER_RATIO = 0.25;
const BUFFER_MAX_SIZE = 100;

export function connectIndexerWebSocket(options: IndexerWebSocketOptions): IndexerWebSocketHandle {
  const maxAttempts = options.maxReconnectAttempts ?? DEFAULT_MAX_RECONNECT_ATTEMPTS;
  const reconnectDelay = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
  const maxReconnectDelay = options.maxReconnectDelayMs ?? DEFAULT_MAX_RECONNECT_DELAY_MS;

  let attempt = 0;
  let gaveUp = false;
  let closed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let eventBuffer: ParsedContractEvent[] = [];

  const clearReconnect = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const flushBuffer = () => {
    while (eventBuffer.length > 0) {
      const event = eventBuffer.shift();
      if (event) {
        options.onEvent(event);
      }
    }
  };

  const getReconnectDelay = (attemptNumber: number) => {
    const exponentialDelay = Math.min(maxReconnectDelay, reconnectDelay * 2 ** (attemptNumber - 1));
    // Jitter prevents reconnect spikes when many clients lose the socket together.
    const jitter = (Math.random() * 2 - 1) * RECONNECT_JITTER_RATIO * exponentialDelay;
    return Math.max(0, Math.round(exponentialDelay + jitter));
  };

  const scheduleReconnect = () => {
    if (closed) return;
    options.onStatusChange?.('disconnected');

    if (attempt >= maxAttempts) {
      gaveUp = true;
      options.onStatusChange?.('error');
      return;
    }

    attempt += 1;
    reconnectTimer = setTimeout(connect, getReconnectDelay(attempt));
  };

  const connect = () => {
    if (closed || typeof WebSocket === 'undefined') {
      console.warn('[IndexerWebSocket] WebSocket unavailable or connection closed');
      options.onStatusChange?.('error');
      return;
    }

    gaveUp = false;
    clearReconnect();
    const previousSocket = ws;
    ws = null;
    previousSocket?.close();

    try {
      options.onStatusChange?.('connecting');
      const socket = new WebSocket(INDEXER_WS_URL);
      ws = socket;

      socket.onopen = () => {
        if (closed || ws !== socket) return;
        attempt = 0;
        console.log('[IndexerWebSocket] Connected successfully');
        options.onStatusChange?.('connected');
        flushBuffer();
      };

      socket.onmessage = (message) => {
        if (closed || ws !== socket) return;
        try {
          const data = JSON.parse(message.data);
          if (data.type === 'contract_event' && data.event) {
            const event: ParsedContractEvent = data.event;

            if (socket.readyState === WebSocket.OPEN) {
              options.onEvent(event);
            } else {
              eventBuffer.push(event);
              if (eventBuffer.length > BUFFER_MAX_SIZE) {
                eventBuffer.shift();
              }
            }
          }
        } catch (error) {
          console.error('[IndexerWebSocket] Failed to parse message:', error);
        }
      };

      socket.onerror = () => {
        if (closed || ws !== socket) return;
        console.error('[IndexerWebSocket] WebSocket error');
        options.onStatusChange?.('error');
      };

      socket.onclose = (event: CloseEvent) => {
        if (ws !== socket) return;
        console.log('[IndexerWebSocket] Connection closed:', event?.code);
        ws = null;
        if (!closed) {
          scheduleReconnect();
        }
      };
    } catch (error) {
      console.error('[IndexerWebSocket] Failed to create WebSocket:', error);
      options.onStatusChange?.('error');
      scheduleReconnect();
    }
  };

  const resumeFromError = () => {
    if (closed || !gaveUp) return;
    gaveUp = false;
    attempt = 0;
    connect();
  };

  const handleOnline = () => {
    resumeFromError();
  };

  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      resumeFromError();
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  connect();

  return {
    close: () => {
      closed = true;
      gaveUp = false;
      clearReconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      ws?.close();
      ws = null;
      eventBuffer = [];
    },
    isConnected: () => typeof WebSocket !== 'undefined' && ws?.readyState === WebSocket.OPEN,
  };
}
