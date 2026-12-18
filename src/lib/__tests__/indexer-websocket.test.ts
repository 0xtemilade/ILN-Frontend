import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectIndexerWebSocket } from '../indexer-websocket';

class FakeWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  closeMock = vi.fn();

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED;
    this.closeMock();
  }
}

describe('connectIndexerWebSocket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('connects and reports connecting -> connected on open', () => {
    const onEvent = vi.fn();
    const onStatusChange = vi.fn();
    connectIndexerWebSocket({ onEvent, onStatusChange });

    expect(onStatusChange).toHaveBeenCalledWith('connecting');
    const ws = FakeWebSocket.instances[0];
    ws.onopen?.();
    expect(onStatusChange).toHaveBeenCalledWith('connected');
  });

  it('parses and forwards contract_event messages', () => {
    const onEvent = vi.fn();
    connectIndexerWebSocket({ onEvent });
    const ws = FakeWebSocket.instances[0];
    ws.onopen?.();

    ws.onmessage?.({
      data: JSON.stringify({ type: 'contract_event', event: { invoiceId: '1', type: 'updated' } }),
    });
    expect(onEvent).toHaveBeenCalledWith({ invoiceId: '1', type: 'updated' });
  });

  it('ignores non contract_event messages and malformed JSON', () => {
    const onEvent = vi.fn();
    connectIndexerWebSocket({ onEvent });
    const ws = FakeWebSocket.instances[0];
    ws.onopen?.();

    expect(() => {
      ws.onmessage?.({ data: JSON.stringify({ type: 'other' }) });
      ws.onmessage?.({ data: 'not json' });
    }).not.toThrow();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it('buffers events received while the socket is not open, then flushes on reconnect', () => {
    const onEvent = vi.fn();
    connectIndexerWebSocket({ onEvent });
    const ws = FakeWebSocket.instances[0];
    ws.readyState = FakeWebSocket.CLOSED;

    ws.onmessage?.({
      data: JSON.stringify({ type: 'contract_event', event: { invoiceId: '1' } }),
    });
    expect(onEvent).not.toHaveBeenCalled();

    ws.readyState = FakeWebSocket.OPEN;
    ws.onopen?.();
    expect(onEvent).toHaveBeenCalledWith({ invoiceId: '1' });
  });

  it('caps the event buffer at 100 entries, dropping the oldest', () => {
    const onEvent = vi.fn();
    connectIndexerWebSocket({ onEvent });
    const ws = FakeWebSocket.instances[0];
    ws.readyState = FakeWebSocket.CLOSED;

    for (let i = 0; i < 105; i++) {
      ws.onmessage?.({
        data: JSON.stringify({ type: 'contract_event', event: { invoiceId: String(i) } }),
      });
    }

    ws.readyState = FakeWebSocket.OPEN;
    ws.onopen?.();
    expect(onEvent).toHaveBeenCalledTimes(100);
    expect(onEvent).toHaveBeenCalledWith({ invoiceId: '5' });
    expect(onEvent).not.toHaveBeenCalledWith({ invoiceId: '0' });
  });

  it('reports an error status on onerror', () => {
    const onStatusChange = vi.fn();
    connectIndexerWebSocket({ onEvent: vi.fn(), onStatusChange });
    FakeWebSocket.instances[0].onerror?.();
    expect(onStatusChange).toHaveBeenCalledWith('error');
  });

  it('schedules a reconnect with increasing backoff on close, up to maxReconnectAttempts', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const onStatusChange = vi.fn();
    connectIndexerWebSocket({
      onEvent: vi.fn(),
      onStatusChange,
      maxReconnectAttempts: 2,
      reconnectDelayMs: 1000,
    });

    FakeWebSocket.instances[0].onclose?.();
    expect(onStatusChange).toHaveBeenCalledWith('disconnected');
    vi.advanceTimersByTime(1000);
    expect(FakeWebSocket.instances).toHaveLength(2);

    FakeWebSocket.instances[1].onclose?.();
    vi.advanceTimersByTime(2000);
    expect(FakeWebSocket.instances).toHaveLength(3);

    FakeWebSocket.instances[2].onclose?.();
    expect(onStatusChange).toHaveBeenCalledWith('error');
  });

  it('ignores messages and status callbacks from a superseded socket', () => {
    const onEvent = vi.fn();
    const onStatusChange = vi.fn();
    connectIndexerWebSocket({ onEvent, onStatusChange, reconnectDelayMs: 100 });
    const oldSocket = FakeWebSocket.instances[0];
    oldSocket.onclose?.();
    vi.advanceTimersByTime(100);
    const activeSocket = FakeWebSocket.instances[1];

    oldSocket.onmessage?.({
      data: JSON.stringify({ type: 'contract_event', event: { invoiceId: 'stale' } }),
    });
    oldSocket.onerror?.();
    oldSocket.onclose?.();

    expect(onEvent).not.toHaveBeenCalled();
    expect(onStatusChange.mock.calls.filter(([status]) => status === 'disconnected')).toHaveLength(1);
    activeSocket.onopen?.();
    expect(onStatusChange).toHaveBeenLastCalledWith('connected');
  });

  it('does not log the configured endpoint or close reason', () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    connectIndexerWebSocket({ onEvent: vi.fn() });
    const socket = FakeWebSocket.instances[0];
    socket.onopen?.();
    socket.onclose?.({ code: 1000, reason: 'Bearer sensitive-value' } as CloseEvent);

    const output = JSON.stringify([...log.mock.calls, ...error.mock.calls]);
    expect(output).not.toContain(socket.url);
    expect(output).not.toContain('sensitive-value');
  });

  it('does not schedule a reconnect after close() has been called', () => {
    connectIndexerWebSocket({ onEvent: vi.fn() }).close();
    const ws = FakeWebSocket.instances[0];
    expect(ws.closeMock).toHaveBeenCalled();

    FakeWebSocket.instances.length = 0;
    ws.onclose?.();
    vi.advanceTimersByTime(10_000);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('reports isConnected based on the underlying readyState', () => {
    const handle = connectIndexerWebSocket({ onEvent: vi.fn() });
    const ws = FakeWebSocket.instances[0];
    expect(handle.isConnected()).toBe(true);
    ws.readyState = FakeWebSocket.CLOSED;
    expect(handle.isConnected()).toBe(false);
  });

  it('reports an error status immediately when WebSocket is unavailable', () => {
    vi.stubGlobal('WebSocket', undefined);
    const onStatusChange = vi.fn();
    connectIndexerWebSocket({ onEvent: vi.fn(), onStatusChange });
    expect(onStatusChange).toHaveBeenCalledWith('error');
  });

  it('reports an error and schedules a reconnect if constructing the WebSocket throws', () => {
    vi.stubGlobal(
      'WebSocket',
      class {
        constructor() {
          throw new Error('boom');
        }
      }
    );
    const onStatusChange = vi.fn();
    connectIndexerWebSocket({ onEvent: vi.fn(), onStatusChange, reconnectDelayMs: 500 });
    expect(onStatusChange).toHaveBeenCalledWith('error');
  });

  it('close() clears state so isConnected reflects a null socket', () => {
    const handle = connectIndexerWebSocket({ onEvent: vi.fn() });
    handle.close();
    expect(handle.isConnected()).toBe(false);
  });

  it('applies exponential backoff with jitter and a cap', () => {
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    vi.spyOn(Math, 'random').mockReturnValue(1);

    connectIndexerWebSocket({
      onEvent: vi.fn(),
      maxReconnectAttempts: 3,
      reconnectDelayMs: 1000,
      maxReconnectDelayMs: 2500,
    });

    FakeWebSocket.instances[0].onclose?.();
    expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 1250);
    vi.advanceTimersByTime(1250);

    FakeWebSocket.instances[1].onclose?.();
    expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 2500);
    vi.advanceTimersByTime(2500);

    FakeWebSocket.instances[2].onclose?.();
    expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 3125);
  });

  it('resumes connection on online event after giving up', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const onStatusChange = vi.fn();
    connectIndexerWebSocket({
      onEvent: vi.fn(),
      onStatusChange,
      maxReconnectAttempts: 1,
      reconnectDelayMs: 500,
    });

    FakeWebSocket.instances[0].onclose?.();
    vi.advanceTimersByTime(500);
    FakeWebSocket.instances[1].onclose?.();
    expect(onStatusChange).toHaveBeenLastCalledWith('error');
    expect(FakeWebSocket.instances).toHaveLength(2);

    window.dispatchEvent(new Event('online'));
    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(onStatusChange).toHaveBeenLastCalledWith('connecting');

    FakeWebSocket.instances[2].onopen?.();
    expect(onStatusChange).toHaveBeenLastCalledWith('connected');
  });

  it('resumes connection on visibilitychange to visible after giving up', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const onStatusChange = vi.fn();
    connectIndexerWebSocket({
      onEvent: vi.fn(),
      onStatusChange,
      maxReconnectAttempts: 1,
      reconnectDelayMs: 500,
    });

    FakeWebSocket.instances[0].onclose?.();
    vi.advanceTimersByTime(500);
    FakeWebSocket.instances[1].onclose?.();
    expect(onStatusChange).toHaveBeenLastCalledWith('error');

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'hidden',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(FakeWebSocket.instances).toHaveLength(2);

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => 'visible',
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(FakeWebSocket.instances).toHaveLength(3);
    expect(onStatusChange).toHaveBeenLastCalledWith('connecting');
  });

  it('removes online and visibilitychange listeners on close()', () => {
    const removeWindowListener = vi.spyOn(window, 'removeEventListener');
    const removeDocumentListener = vi.spyOn(document, 'removeEventListener');

    const handle = connectIndexerWebSocket({ onEvent: vi.fn(), maxReconnectAttempts: 0 });
    FakeWebSocket.instances[0].onclose?.();
    handle.close();

    expect(removeWindowListener).toHaveBeenCalledWith('online', expect.any(Function));
    expect(removeDocumentListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));

    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});
