import cron from 'node-cron';
import prisma from '../lib/prisma';
import { env } from '../config/env';
import { createNotification, notifyAdmins } from '../utils/notification.helper';
import { sendAdminTimeoutRefundEmail } from '../services/email.service';

export const BOOKING_HOLD_TIME_MINUTES = 10;
export const BOOKING_HOLD_TIME_MS = BOOKING_HOLD_TIME_MINUTES * 60 * 1000;
export const ADMIN_CONFIRM_TIMEOUT_MINUTES = env.ADMIN_CONFIRM_TIMEOUT_MINUTES;
export const ADMIN_CONFIRM_TIMEOUT_MS = ADMIN_CONFIRM_TIMEOUT_MINUTES * 60 * 1000;

/**
 * Initialize all scheduled jobs
 */
export function initJobs() {
  // Quét ngay khi khởi động server để không bỏ sót đơn quá hạn / quá giờ check-out
  void autoCheckOut();
  void cancelExpiredUnpaidBookings();
  void cancelExpiredAwaitingConfirmationBookings();

  // Chạy mỗi giờ một lần vào phút thứ 0 (0 * * * *)
  cron.schedule('0 * * * *', async () => {
    console.log('[Job] Đang kiểm tra và tự động giải phóng phòng...');
    await autoCheckOut();
  });

  // Chạy quét mỗi 1 phút để tự động hủy đơn hết hạn thanh toán & đơn chờ Admin duyệt quá hạn
  cron.schedule('*/1 * * * *', async () => {
    console.log('[Job] Đang quét các đơn quá hạn thanh toán và quá hạn xác nhận...');
    await cancelExpiredUnpaidBookings();
    await cancelExpiredAwaitingConfirmationBookings();
  });

  // Chạy test mỗi 5 phút trong môi trường dev (tùy chọn)
  if (process.env.NODE_ENV === 'development') {
    cron.schedule('*/5 * * * *', async () => {
      console.log('[Job-Dev] Quét nhanh trạng thái booking...');
      await autoCheckOut();
    });
  }
}

/**
 * Tự động chuyển CONFIRMED -> COMPLETED nếu đã qua 12:00 trưa ngày trả phòng (giờ VN, UTC+7).
 * Vì checkOutDate từ chuỗi YYYY-MM-DD lưu ở 00:00 UTC (07:00 VN), 12:00 VN tương ứng +5 giờ UTC.
 */
export async function autoCheckOut(filter?: {
  userId?: string;
  bookingId?: string;
}): Promise<number> {
  try {
    const CHECKOUT_UTC_OFFSET_MS = 5 * 60 * 60 * 1000;
    const checkoutThreshold = new Date(Date.now() - CHECKOUT_UTC_OFFSET_MS);

    const result = await prisma.booking.updateMany({
      where: {
        status: 'CONFIRMED',
        checkOutDate: { lte: checkoutThreshold },
        ...(filter?.userId ? { userId: filter.userId } : {}),
        ...(filter?.bookingId ? { id: filter.bookingId } : {}),
      },
      data: { status: 'COMPLETED' },
    });

    if (result.count > 0) {
      console.log(`[Job] Đã tự động chuyển ${result.count} booking quá giờ trả phòng (12:00 VN) sang COMPLETED.`);
    }

    return result.count;
  } catch (error) {
    console.error('[Job Error] Lỗi khi xử lý checkout tự động:', error);
    return 0;
  }
}

/**
 * Tự động hủy các booking ở trạng thái AWAITING_PAYMENT nếu đã quá thời gian chờ thanh toán 10 phút.
 * Có thể truyền filter để hủy theo userId, bookingId hoặc roomId khi đọc/tạo dữ liệu.
 */
export async function cancelExpiredUnpaidBookings(filter?: {
  userId?: string;
  bookingId?: string;
  roomId?: string;
}): Promise<number> {
  try {
    const holdThreshold = new Date(Date.now() - BOOKING_HOLD_TIME_MS);

    const result = await prisma.booking.updateMany({
      where: {
        status: 'AWAITING_PAYMENT',
        createdAt: { lte: holdThreshold },
        ...(filter?.userId ? { userId: filter.userId } : {}),
        ...(filter?.bookingId ? { id: filter.bookingId } : {}),
        ...(filter?.roomId ? { roomId: filter.roomId } : {}),
      },
      data: {
        status: 'CANCELLED',
      },
    });

    if (result.count > 0) {
      console.log(`[Job] Đã tự động hủy ${result.count} đơn đặt phòng quá hạn thanh toán (${BOOKING_HOLD_TIME_MINUTES} phút).`);
    }

    return result.count;
  } catch (error) {
    console.error('[Job Error] Lỗi khi tự động hủy đơn chờ thanh toán:', error);
    return 0;
  }
}

/**
 * Tự động hủy các đơn VietQR đang AWAITING_CONFIRMATION nếu Admin không xác nhận quá hạn
 * và tự động tạo RefundRequest (PENDING) để hoàn tiền về Ví LuxStay cho khách.
 */
export async function cancelExpiredAwaitingConfirmationBookings(filter?: {
  userId?: string;
  bookingId?: string;
  roomId?: string;
}): Promise<number> {
  try {
    const threshold = new Date(Date.now() - ADMIN_CONFIRM_TIMEOUT_MS);

    const candidates = await prisma.booking.findMany({
      where: {
        status: 'AWAITING_CONFIRMATION',
        paymentMethod: 'VIETQR',
        ...(filter?.userId ? { userId: filter.userId } : {}),
        ...(filter?.bookingId ? { id: filter.bookingId } : {}),
        ...(filter?.roomId ? { roomId: filter.roomId } : {}),
        OR: [
          { payment: { is: { submittedAt: { lte: threshold } } } },
          { payment: { is: { submittedAt: null, updatedAt: { lte: threshold } } } },
          { payment: { is: null }, updatedAt: { lte: threshold } },
        ],
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
        room: { select: { name: true } },
      },
    });

    if (candidates.length === 0) return 0;

    let cancelledCount = 0;

    for (const booking of candidates) {
      const didCancel = await prisma.$transaction(async (tx) => {
        const claim = await tx.booking.updateMany({
          where: { id: booking.id, status: 'AWAITING_CONFIRMATION' },
          data: { status: 'CANCELLED' },
        });

        if (claim.count === 0) return false;

        await tx.payment.updateMany({
          where: { bookingId: booking.id },
          data: { status: 'REFUND_REQUIRED' },
        });

        await tx.refundRequest.upsert({
          where: { bookingId: booking.id },
          create: {
            bookingId: booking.id,
            userId: booking.userId,
            amount: booking.totalPrice,
            reason: `Quá thời gian chờ Admin xác nhận thanh toán VietQR (${ADMIN_CONFIRM_TIMEOUT_MINUTES} phút)`,
            status: 'PENDING',
          },
          update: {},
        });

        return true;
      });

      if (!didCancel) continue;
      cancelledCount++;

      const shortCode = booking.id.slice(0, 8).toUpperCase();
      const formattedAmount = Number(booking.totalPrice).toLocaleString('vi-VN');

      void createNotification(
        booking.userId,
        'Đơn quá hạn xác nhận — Đã tạo yêu cầu hoàn tiền',
        `Đơn #${shortCode} (${booking.room.name}) đã tự hủy vì quá ${ADMIN_CONFIRM_TIMEOUT_MINUTES} phút chờ Admin xác nhận VietQR. Yêu cầu hoàn ${formattedAmount}đ về Ví LuxStay đã được gửi tới Admin.`,
        'REFUND'
      );

      void notifyAdmins(
        'Yêu cầu hoàn tiền mới (Quá hạn duyệt VietQR)',
        `Đơn #${shortCode} của ${booking.user.name} (${formattedAmount}đ) đã tự hủy do quá ${ADMIN_CONFIRM_TIMEOUT_MINUTES} phút chưa xác nhận và đang chờ hoàn về Ví LuxStay.`,
        'REFUND'
      );

      sendAdminTimeoutRefundEmail(booking.user.email, booking.user.name, {
        bookingId: booking.id,
        roomName: booking.room.name,
        amount: formattedAmount,
        timeoutMinutes: ADMIN_CONFIRM_TIMEOUT_MINUTES,
      }).catch(console.error);
    }

    if (cancelledCount > 0) {
      console.log(`[Job] Đã tự động hủy ${cancelledCount} đơn VietQR quá hạn duyệt và tạo yêu cầu hoàn tiền.`);
    }

    return cancelledCount;
  } catch (error) {
    console.error('[Job Error] Lỗi khi tự động hủy đơn chờ xác nhận VietQR:', error);
    return 0;
  }
}
