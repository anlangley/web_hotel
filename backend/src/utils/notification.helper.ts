import { randomUUID } from 'crypto';
import prisma from '../lib/prisma';
import { pushNotificationToUser } from './notification-stream';

export enum NotificationType {
  BOOKING = 'BOOKING',
  SYSTEM = 'SYSTEM',
  PROMOTION = 'PROMOTION',
  REFUND = 'REFUND',
  WALLET = 'WALLET',
}

/**
 * Helper để tạo thông báo cho 1 user và đẩy realtime qua SSE
 */
export async function createNotification(
  userId: string,
  title: string,
  message: string,
  type: keyof typeof NotificationType = 'INFO' as any
) {
  try {
    const notification = await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type,
      },
    });
    pushNotificationToUser(userId, notification);
    return notification;
  } catch (error) {
    console.error('Error creating notification:', error);
    return null;
  }
}

/**
 * Tạo và đẩy thông báo realtime hàng loạt cho danh sách userId cụ thể
 */
export async function createNotificationsForUsers(
  userIds: string[],
  title: string,
  message: string,
  type: keyof typeof NotificationType = 'SYSTEM'
): Promise<number> {
  try {
    const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
    if (uniqueIds.length === 0) return 0;

    const now = new Date();
    const rows = uniqueIds.map((userId) => ({
      id: randomUUID(),
      userId,
      title,
      message,
      type,
      isRead: false,
      createdAt: now,
    }));

    await prisma.notification.createMany({
      data: rows,
    });

    for (const row of rows) {
      pushNotificationToUser(row.userId, row);
    }

    return rows.length;
  } catch (error) {
    console.error('Error creating batch notifications:', error);
    return 0;
  }
}

/**
 * Gửi thông báo realtime tới toàn bộ tài khoản Admin
 */
export async function notifyAdmins(
  title: string,
  message: string,
  type: keyof typeof NotificationType = 'SYSTEM'
): Promise<void> {
  try {
    const admins = await prisma.user.findMany({
      where: { role: 'ADMIN' },
      select: { id: true },
    });
    if (admins.length === 0) return;

    await createNotificationsForUsers(
      admins.map((a) => a.id),
      title,
      message,
      type
    );
  } catch (error) {
    console.error('Error notifying admins:', error);
  }
}
