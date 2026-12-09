import { Request, Response } from 'express';

// Quản lý danh sách kết nối SSE theo userId (hỗ trợ nhiều tab/thiết bị cùng lúc)
const sseClients = new Map<string, Set<Response>>();

/**
 * Đăng ký kết nối SSE cho người dùng đang đăng nhập
 */
export function registerSseClient(userId: string, req: Request, res: Response): void {
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  // Xác nhận kết nối đã sẵn sàng
  res.write(`: connected\n\n`);

  let userStreams = sseClients.get(userId);
  if (!userStreams) {
    userStreams = new Set<Response>();
    sseClients.set(userId, userStreams);
  }
  userStreams.add(res);

  // Giữ kết nối qua proxy/tunnel bằng heartbeat mỗi 25s
  const heartbeat = setInterval(() => {
    try {
      res.write(`: ping\n\n`);
    } catch {
      clearInterval(heartbeat);
    }
  }, 25_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    const set = sseClients.get(userId);
    if (set) {
      set.delete(res);
      if (set.size === 0) {
        sseClients.delete(userId);
      }
    }
  });
}

/**
 * Đẩy sự kiện thông báo realtime tới tất cả tab đang mở của userId
 */
export function pushNotificationToUser(userId: string, notification: unknown): void {
  const userStreams = sseClients.get(userId);
  if (!userStreams || userStreams.size === 0) return;

  const payload = `event: notification\ndata: ${JSON.stringify(notification)}\n\n`;
  for (const res of Array.from(userStreams)) {
    try {
      res.write(payload);
    } catch {
      userStreams.delete(res);
    }
  }
  if (userStreams.size === 0) {
    sseClients.delete(userId);
  }
}
