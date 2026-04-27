"use client";
import { useEffect, useRef, useState, useCallback } from "react";

export type WSStatus = "connecting" | "connected" | "disconnected" | "error";

interface WSMessage<T = unknown> {
  type: string;
  payload: T;
  timestamp: number;
}

interface UseWebSocketOptions {
  onMessage?: (msg: WSMessage) => void;
  reconnectDelay?: number;
  maxReconnects?: number;
}

export function useWebSocket(url: string, options: UseWebSocketOptions = {}) {
  const { onMessage, reconnectDelay = 2000, maxReconnects = Infinity } = options;
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectCount = useRef(0);
  const reconnectTimer = useRef<ReturnType<typeof setTimeout>>();
  const [status, setStatus] = useState<WSStatus>("connecting");
  const onMessageRef = useRef(onMessage);

  useEffect(() => {
    onMessageRef.current = onMessage;
  }, [onMessage]);

  const send = useCallback((type: string, payload?: unknown) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type, payload }));
    }
  }, []);

  const connect = useCallback(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return;

    setStatus("connecting");
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      setStatus("connected");
      reconnectCount.current = 0;
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as WSMessage;
        onMessageRef.current?.(msg);
      } catch {}
    };

    ws.onclose = () => {
      setStatus("disconnected");
      if (reconnectCount.current < maxReconnects) {
        reconnectCount.current++;
        reconnectTimer.current = setTimeout(connect, reconnectDelay);
      }
    };

    ws.onerror = () => setStatus("error");
  }, [url, reconnectDelay, maxReconnects]);

  useEffect(() => {
    connect();
    return () => {
      clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
    };
  }, [connect]);

  return { status, send };
}
