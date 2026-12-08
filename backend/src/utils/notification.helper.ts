import prisma from '../lib/prisma';

export enum NotificationType {
  BOOKING = 'BOOKING',
  SYSTEM = 'SYSTEM',
  PROMOTION = 'PROMOTION',
  REFUND = 'REFUND',
  WALLET = 'WALLET',
}

/**
 * Helper để tạo thông báo cho user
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
    return notification;
  } catch (error) {
    console.error('Error creating notification:', error);
    // Không ném lỗi để tránh làm gián đoạn luồng chính (vd: đặt phòng)
    return null;
  }
}

/**
 * Gửi thông báo tới toàn bộ tài khoản Admin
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

    await prisma.notification.createMany({
      data: admins.map((admin) => ({
        userId: admin.id,
        title,
        message,
        type,
      })),
    });
  } catch (error) {
    console.error('Error notifying admins:', error);
  }
}
