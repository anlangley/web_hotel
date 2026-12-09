import { useEffect, useRef } from 'react';
import { getSecureItem } from '../utils/storage';

export interface RealtimeNotificationPayload {
  id: string;
  userId?: string;
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  createdAt: string;
}

const API_BASE = import.meta.env.VITE_API_URL || '/api';

/**
 * Kết nối SSE qua fetch() (kèm Authorization Bearer header) để nhận thông báo realtime.
 * Tự dừng khi gặp 401/403 (tránh lặp vô hạn chạm rate-limit) và dùng exponential backoff khi rớt mạng.
 */
export function useNotificationStream(
  enabled: boolean,
  onNotification: (notif: RealtimeNotificationPayload) => void,
  streamKey?: string
): void {
  const onNotificationRef = useRef(onNotification);
  onNotificationRef.current = onNotification;

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;
    let stopRetries = false;
    let controller: AbortController | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;
    let hasDisconnectedOnce = false;

    const connect = async () => {
      if (cancelled || stopRetries) return;
      const token = await getSecureItem('jwt_token');
      if (!token || cancelled) return;

      controller = new AbortController();

      try {
        const response = await fetch(`${API_BASE}/notifications/stream`, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
          },
          signal: controller.signal,
        });

        if (response.status === 401 || response.status === 403) {
          stopRetries = true;
          return;
        }

        if (!response.ok || !response.body) {
          throw new Error(`SSE status ${response.status}`);
        }

        retryAttempt = 0;
        if (hasDisconnectedOnce) {
          hasDisconnectedOnce = false;
          window.dispatchEvent(new CustomEvent('luxstay:notifications-sync'));
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) {
            hasDisconnectedOnce = true;
            break;
          }

          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() || '';

          for (const frame of frames) {
            const dataLines = frame
              .split(/\r?\n/)
              .filter((line) => line.startsWith('data:'))
              .map((line) => line.slice(5).trim());

            if (dataLines.length === 0) continue;

            try {
              const parsed = JSON.parse(dataLines.join('\n')) as RealtimeNotificationPayload;
              onNotificationRef.current(parsed);
              window.dispatchEvent(new CustomEvent('luxstay:notification', { detail: parsed }));
            } catch {
              // Bỏ qua khung dữ liệu không hợp lệ
            }
          }
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || cancelled) return;
        hasDisconnectedOnce = true;
      }

      if (!cancelled && !stopRetries) {
        const backoffMs = Math.min(30_000, 3000 * 2 ** retryAttempt);
        retryAttempt += 1;
        reconnectTimer = setTimeout(() => {
          void connect();
        }, backoffMs);
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      controller?.abort();
    };
  }, [enabled, streamKey]);
}
