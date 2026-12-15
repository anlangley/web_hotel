import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import { SePayPgClient } from 'sepay-pg-node';
import prisma from '../lib/prisma';
import { env } from '../config/env';
import {
  BOOKING_HOLD_TIME_MS,
  cancelExpiredAwaitingConfirmationBookings,
  cancelExpiredUnpaidBookings,
} from '../jobs/booking.jobs';
import { getOrCreateLockedWalletInTx } from './wallet.controller';
import { createNotification, notifyAdmins } from '../utils/notification.helper';
import { sendBookingConfirmationEmail, sendWalletPaymentOtpEmail } from '../services/email.service';
import {
  isPaymentMethodAllowedForRoom,
  parseAllowedPaymentMethods,
} from '../utils/room-payment.helper';

const WALLET_OTP_TTL_MINUTES = 5;
const WALLET_OTP_TTL_MS = WALLET_OTP_TTL_MINUTES * 60 * 1000;
const WALLET_OTP_COOLDOWN_MS = 60 * 1000;
const WALLET_OTP_MAX_ATTEMPTS = 5;

function hashWalletOtp(bookingId: string, userId: string, otp: string): string {
  return crypto.createHash('sha256').update(`${bookingId}:${userId}:${otp}`).digest('hex');
}

function safeHashEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function buildPaymentCode(bookingId: string): string {
  return `LUX${bookingId.replace(/-/g, '').slice(0, 10).toUpperCase()}`;
}

function extractSepayApiKey(authHeader?: string): string {
  if (!authHeader || typeof authHeader !== 'string') return '';
  const trimmed = authHeader.trim();
  const match = trimmed.match(/^(?:Apikey|Bearer)\s+(.+)$/i);
  return match ? match[1].trim() : trimmed;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

// ══════════════════════════════════════════════
// PAYMENT CONTROLLER — VietQR (MB Bank)
// ══════════════════════════════════════════════

/**
 * POST /api/payments/vietqr/create
 * Khởi tạo thông tin thanh toán VietQR (MB Bank)
 */
export async function createVietQRPaymentRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { bookingId } = req.body as { bookingId: string };
    const userId = req.user!.userId;

    if (!bookingId) {
      res.status(400).json({ success: false, message: 'bookingId là bắt buộc' });
      return;
    }

    // Lấy booking và kiểm tra quyền
    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { room: { select: { name: true, allowedPaymentMethods: true } } },
    });

    if (!booking) {
      res.status(404).json({ success: false, message: 'Không tìm thấy booking' });
      return;
    }

    if (booking.userId !== userId) {
      res.status(403).json({ success: false, message: 'Bạn không có quyền thanh toán booking này' });
      return;
    }

    if (!isPaymentMethodAllowedForRoom(booking.room.allowedPaymentMethods, 'VIETQR')) {
      res.status(400).json({
        success: false,
        message: 'Phòng này không hỗ trợ thanh toán chuyển khoản VietQR',
        code: 'PAYMENT_METHOD_NOT_ALLOWED',
        data: {
          allowedPaymentMethods: parseAllowedPaymentMethods(booking.room.allowedPaymentMethods),
        },
      });
      return;
    }

    if (booking.paymentStatus === 'PAID') {
      res.status(400).json({ success: false, message: 'Booking này đã được thanh toán' });
      return;
    }

    if (
      booking.status === 'AWAITING_PAYMENT' &&
      Date.now() - booking.createdAt.getTime() >= BOOKING_HOLD_TIME_MS
    ) {
      await cancelExpiredUnpaidBookings({ bookingId });
      res.status(400).json({
        success: false,
        message: 'Đơn đặt phòng đã quá hạn thanh toán 10 phút và đã bị hủy',
        code: 'BOOKING_EXPIRED',
      });
      return;
    }

    if (booking.status !== 'AWAITING_PAYMENT') {
      res.status(400).json({
        success: false,
        message: 'Không thể thanh toán cho đơn đặt phòng ở trạng thái hiện tại',
        code: 'INVALID_BOOKING_STATUS',
      });
      return;
    }

    // Thông tin tài khoản MB Bank từ cấu hình SePay (.env)
    const bankId = env.SEPAY_BANK_ID;
    const accountNo = env.SEPAY_ACCOUNT_NO;
    const accountName = env.SEPAY_ACCOUNT_NAME;
    const amount = Math.round(Number(booking.totalPrice));

    const existingPayment = await prisma.payment.findUnique({
      where: { bookingId },
      select: { paymentCode: true },
    });
    const description = existingPayment?.paymentCode || buildPaymentCode(bookingId);

    // URL QR VietQR thật qua vietqr.app (tự động điền STK MB Bank, số tiền và mã đối soát)
    const qrCodeUrl = `https://vietqr.app/img?bank=${encodeURIComponent(bankId)}&acc=${encodeURIComponent(accountNo)}&amount=${amount}&des=${encodeURIComponent(description)}&template=compact&showinfo=true&holder=${encodeURIComponent(accountName)}`;

    // Cập nhật phương thức thanh toán cho Booking
    await prisma.booking.update({
      where: { id: bookingId },
      data: {
        paymentMethod: 'VIETQR',
        paymentStatus: 'UNPAID',
      },
    });

    // Tạo hoặc cập nhật bản ghi Payment kèm paymentCode để SePay webhook đối soát
    await prisma.payment.upsert({
      where: { bookingId },
      create: {
        bookingId,
        method: 'VIETQR',
        amount: booking.totalPrice,
        paymentCode: description,
        status: 'UNPAID',
      },
      update: {
        method: 'VIETQR',
        paymentCode: description,
        status: 'UNPAID',
      },
    });

    res.status(200).json({
      success: true,
      message: 'Thông tin thanh toán VietQR đã sẵn sàng',
      data: {
        qrCodeUrl,
        amount,
        bankId,
        accountNo,
        accountName,
        description,
        bookingId
      },
    });
  } catch (error) {
    next(error);
  }
}

const ALLOWED_CONFIRM_METHODS = ['VIETQR', 'CASH'] as const;

/**
 * POST /api/payments/confirm
 * Người dùng xác nhận đã thực hiện chuyển khoản hoặc thanh toán tại quầy
 */
export async function confirmPayment(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { bookingId, method } = req.body as { bookingId: string; method?: string };
    const userId = req.user!.userId;

    if (!bookingId || typeof bookingId !== 'string') {
      res.status(400).json({ success: false, message: 'bookingId là bắt buộc' });
      return;
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { room: { select: { name: true, allowedPaymentMethods: true } } },
    });

    if (!booking || booking.userId !== userId) {
      res.status(404).json({ success: false, message: 'Không tìm thấy đơn đặt phòng' });
      return;
    }

    // Đơn đã thanh toán → không cho xác nhận lại
    if (booking.paymentStatus === 'PAID') {
      res.status(400).json({ success: false, message: 'Đơn đặt phòng này đã được thanh toán' });
      return;
    }

    // Đã gửi xác nhận trước đó → trả về thành công (idempotent), không cập nhật lại
    if (booking.status === 'AWAITING_CONFIRMATION') {
      res.status(200).json({
        success: true,
        message: 'Bạn đã gửi xác nhận trước đó. Vui lòng chờ Admin kiểm tra và duyệt.',
      });
      return;
    }

    if (
      booking.status === 'AWAITING_PAYMENT' &&
      Date.now() - booking.createdAt.getTime() >= BOOKING_HOLD_TIME_MS
    ) {
      await cancelExpiredUnpaidBookings({ bookingId });
      res.status(400).json({
        success: false,
        message: 'Đơn đặt phòng đã quá hạn thanh toán 10 phút và đã bị hủy',
        code: 'BOOKING_EXPIRED',
      });
      return;
    }

    // Chỉ cho phép xác nhận khi đơn đang chờ thanh toán
    if (!['AWAITING_PAYMENT', 'PENDING'].includes(booking.status)) {
      res.status(400).json({
        success: false,
        message: 'Không thể xác nhận thanh toán cho đơn ở trạng thái hiện tại',
        code: 'INVALID_BOOKING_STATUS',
      });
      return;
    }

    const normalizedMethod =
      typeof method === 'string' &&
      ALLOWED_CONFIRM_METHODS.includes(method.toUpperCase() as (typeof ALLOWED_CONFIRM_METHODS)[number])
        ? method.toUpperCase()
        : booking.paymentMethod || 'VIETQR';

    if (!isPaymentMethodAllowedForRoom(booking.room.allowedPaymentMethods, normalizedMethod)) {
      res.status(400).json({
        success: false,
        message:
          normalizedMethod === 'CASH'
            ? 'Phòng này không hỗ trợ thanh toán tại lễ tân'
            : 'Phòng này không hỗ trợ phương thức thanh toán đã chọn',
        code: 'PAYMENT_METHOD_NOT_ALLOWED',
        data: {
          allowedPaymentMethods: parseAllowedPaymentMethods(booking.room.allowedPaymentMethods),
        },
      });
      return;
    }

    const submittedAt = new Date();

    // Cập nhật trạng thái sang AWAITING_CONFIRMATION để chờ Admin xác nhận
    await prisma.$transaction([
      prisma.booking.update({
        where: { id: bookingId },
        data: { 
          status: 'AWAITING_CONFIRMATION',
          paymentStatus: 'UNPAID', // Vẫn là UNPAID cho đến khi Admin duyệt (hoặc khách trả tại lễ tân khi đến nơi)
          paymentMethod: normalizedMethod,
        },
      }),
      // Dùng upsert để không lỗi khi chưa gọi /vietqr/create trước đó
      prisma.payment.upsert({
        where: { bookingId },
        create: {
          bookingId,
          method: normalizedMethod,
          amount: booking.totalPrice,
          status: 'PENDING',
          submittedAt,
        },
        update: { method: normalizedMethod, status: 'PENDING', submittedAt },
      }),
    ]);

    const shortCode = bookingId.slice(0, 8).toUpperCase();
    const formattedAmount = Number(booking.totalPrice).toLocaleString('vi-VN');
    if (normalizedMethod === 'VIETQR') {
      void notifyAdmins(
        'Có đơn chuyển khoản VietQR chờ duyệt',
        `Đơn #${shortCode} (${formattedAmount}đ) vừa báo đã chuyển khoản VietQR và đang chờ Admin xác nhận.`,
        'BOOKING'
      );
    } else if (normalizedMethod === 'CASH') {
      void notifyAdmins(
        'Có đơn đặt phòng thanh toán tại lễ tân chờ xác nhận',
        `Đơn #${shortCode} (${formattedAmount}đ) chọn thanh toán tại lễ tân và đang chờ Admin xác nhận giữ phòng.`,
        'BOOKING'
      );
    }

    res.status(200).json({
      success: true,
      message:
        normalizedMethod === 'CASH'
          ? 'Yêu cầu giữ phòng và thanh toán tại lễ tân đã được ghi nhận. Vui lòng chờ Admin xác nhận giữ phòng.'
          : 'Hệ thống đã ghi nhận xác nhận của bạn. Vui lòng chờ Admin kiểm tra và duyệt.',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/payments/status/:bookingId
 * Kiểm tra trạng thái thanh toán của booking
 */
export async function getPaymentStatus(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { bookingId } = req.params;
    const userId = req.user!.userId;

    await Promise.all([
      cancelExpiredUnpaidBookings({ bookingId }),
      cancelExpiredAwaitingConfirmationBookings({ bookingId }),
    ]);

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: {
        id: true,
        userId: true,
        paymentStatus: true,
        status: true,
        totalPrice: true,
        payment: { 
          select: { 
            method: true,
            status: true,
            paidAt: true 
          } 
        },
      },
    });

    if (!booking) {
      res.status(404).json({ success: false, message: 'Không tìm thấy booking' });
      return;
    }

    // Chỉ cho phép xem payment của chính mình (hoặc admin)
    if (booking.userId !== userId && req.user!.role !== 'ADMIN') {
      res.status(403).json({ success: false, message: 'Không có quyền xem' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.status(200).json({ success: true, data: { booking } });
  } catch (error) {
    next(error);
  }
}

async function settleAutomatedVietQrPayment(params: {
  matchedCode: string;
  receivedAmount: number;
  sepayTransId: string;
  sepayGateway: string;
  sourceLabel: string;
}) {
  const { matchedCode, receivedAmount, sepayTransId, sepayGateway, sourceLabel } = params;

  const txResult = await prisma.$transaction(async (tx) => {
    // 1. Idempotency check theo sepayTransId
    const existingByTrans: Array<{ id: string }> = await tx.$queryRaw`
      SELECT id FROM Payments WITH (UPDLOCK, HOLDLOCK) WHERE sepayTransId = ${sepayTransId}
    `;
    if (existingByTrans.length > 0) {
      return { outcome: 'DUPLICATE' as const };
    }

    // 2. Khóa và tìm Payment theo paymentCode
    const matchedPayments: Array<{ id: string; bookingId: string; status: string }> =
      await tx.$queryRaw`
        SELECT id, bookingId, status
        FROM Payments WITH (UPDLOCK, HOLDLOCK)
        WHERE paymentCode = ${matchedCode}
      `;

    if (matchedPayments.length === 0) {
      return { outcome: 'NOT_FOUND' as const };
    }

    const paymentRecord = matchedPayments[0];
    const booking = await tx.booking.findUnique({
      where: { id: paymentRecord.bookingId },
      include: {
        user: { select: { id: true, name: true, email: true } },
        room: { select: { id: true, name: true, location: true } },
      },
    });

    if (!booking) {
      return { outcome: 'NOT_FOUND' as const };
    }

    if (booking.paymentStatus === 'PAID' || paymentRecord.status === 'PAID') {
      return { outcome: 'ALREADY_PAID' as const };
    }

    const expectedAmount = Math.round(Number(booking.totalPrice));

    if (receivedAmount < expectedAmount) {
      await tx.payment.update({
        where: { id: paymentRecord.id },
        data: { sepayTransId, sepayGateway },
      });
      return {
        outcome: 'UNDERPAID' as const,
        booking,
        expectedAmount,
        receivedAmount,
      };
    }

    // Nếu đơn đã bị hủy quá hạn giữ phòng -> không mở lại đơn (tránh overbooking), tạo yêu cầu hoàn tiền về Ví LuxStay
    if (booking.status === 'CANCELLED') {
      await tx.payment.update({
        where: { id: paymentRecord.id },
        data: { sepayTransId, sepayGateway },
      });

      await tx.refundRequest.upsert({
        where: { bookingId: booking.id },
        create: {
          bookingId: booking.id,
          userId: booking.userId,
          amount: receivedAmount,
          reason: `Khách thanh toán qua ${sourceLabel} (${matchedCode}) sau khi đơn đã quá hạn giữ phòng và bị hủy`,
          status: 'PENDING',
        },
        update: {},
      });

      return {
        outcome: 'EXPIRED_REFUND_CREATED' as const,
        booking,
        receivedAmount,
      };
    }

    const paidAt = new Date();
    await tx.booking.update({
      where: { id: booking.id },
      data: {
        status: 'CONFIRMED',
        paymentStatus: 'PAID',
        paymentMethod: 'VIETQR',
      },
    });

    await tx.payment.update({
      where: { id: paymentRecord.id },
      data: {
        method: 'VIETQR',
        status: 'PAID',
        submittedAt: paidAt,
        paidAt,
        sepayTransId,
        sepayGateway,
      },
    });

    return {
      outcome: 'CONFIRMED' as const,
      booking,
      receivedAmount,
    };
  });

  if (txResult.outcome === 'CONFIRMED') {
    const { booking, receivedAmount: amt } = txResult;
    const shortCode = booking.id.slice(0, 8).toUpperCase();
    const formattedAmount = amt.toLocaleString('vi-VN');

    void createNotification(
      booking.userId,
      'Thanh toán thành công ✅',
      `Hệ thống đã tự động nhận ${formattedAmount}đ qua ${sourceLabel} cho đơn #${shortCode} (${booking.room.name}). Đặt phòng của bạn đã được xác nhận!`,
      'BOOKING'
    );

    void notifyAdmins(
      `${sourceLabel} tự động xác nhận thanh toán`,
      `Đơn #${shortCode} (${formattedAmount}đ) đã được ${sourceLabel} (${sepayGateway}) tự động đối soát thành công.`,
      'BOOKING'
    );

    sendBookingConfirmationEmail(booking.user.email, booking.user.name, {
      id: booking.id,
      roomName: booking.room.name,
      checkIn: booking.checkInDate.toLocaleDateString('vi-VN'),
      checkOut: booking.checkOutDate.toLocaleDateString('vi-VN'),
      totalPrice: formattedAmount,
      guests: booking.guestsCount,
    }).catch(console.error);
  } else if (txResult.outcome === 'UNDERPAID') {
    const { booking, expectedAmount, receivedAmount: amt } = txResult;
    const shortCode = booking.id.slice(0, 8).toUpperCase();
    const missing = (expectedAmount - amt).toLocaleString('vi-VN');

    void createNotification(
      booking.userId,
      'Số tiền chuyển khoản chưa đủ',
      `Đơn #${shortCode} mới nhận được ${amt.toLocaleString('vi-VN')}đ, còn thiếu ${missing}đ so với ${expectedAmount.toLocaleString('vi-VN')}đ. Vui lòng liên hệ hỗ trợ để đối soát.`,
      'BOOKING'
    );

    void notifyAdmins(
      `Cảnh báo thanh toán thiếu tiền (${sourceLabel})`,
      `Đơn #${shortCode} nhận ${amt.toLocaleString('vi-VN')}đ / cần ${expectedAmount.toLocaleString('vi-VN')}đ.`,
      'BOOKING'
    );
  } else if (txResult.outcome === 'EXPIRED_REFUND_CREATED') {
    const { booking, receivedAmount: amt } = txResult;
    const shortCode = booking.id.slice(0, 8).toUpperCase();
    const formattedAmount = amt.toLocaleString('vi-VN');

    void createNotification(
      booking.userId,
      'Đơn quá hạn đã tự động tạo yêu cầu hoàn tiền',
      `Khoản thanh toán ${formattedAmount}đ cho đơn #${shortCode} đến sau khi hết hạn giữ phòng 10 phút. Hệ thống đã tự động tạo yêu cầu hoàn tiền về Ví LuxStay để Admin duyệt.`,
      'BOOKING'
    );

    void notifyAdmins(
      `${sourceLabel} nhận tiền đơn đã hủy (Chờ duyệt hoàn tiền)`,
      `Đơn #${shortCode} nhận ${formattedAmount}đ sau khi đã hủy. Hệ thống đã tự tạo yêu cầu hoàn tiền về Ví.`,
      'BOOKING'
    );
  }

  return txResult.outcome;
}

/**
 * POST /api/payments/sepay/webhook
 * Nhận webhook biến động số dư từ SePay (MB Bank) để tự động xác nhận đơn VietQR
 */
export async function handleSepayWebhook(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!env.SEPAY_WEBHOOK_API_KEY) {
      res.status(503).json({
        success: false,
        message: 'SePay webhook chưa được cấu hình trên máy chủ',
      });
      return;
    }

    const incomingKey = extractSepayApiKey(req.headers.authorization);
    if (
      !incomingKey ||
      !safeHashEqual(sha256Hex(incomingKey), sha256Hex(env.SEPAY_WEBHOOK_API_KEY))
    ) {
      console.warn('[SePay Webhook] 401 Unauthorized (invalid or missing Authorization API key)');
      res.status(401).json({
        success: false,
        message: 'Unauthorized SePay webhook',
      });
      return;
    }

    const body = (req.body || {}) as {
      id?: number | string;
      gateway?: string;
      transactionDate?: string;
      accountNumber?: string;
      code?: string | null;
      content?: string | null;
      transferType?: string;
      transferAmount?: number | string;
      referenceCode?: string | null;
    };

    const transferType = String(body.transferType || '').trim().toLowerCase();
    const transferAmount = Number(body.transferAmount);

    console.log('[SePay Webhook] Incoming:', {
      id: body.id,
      gateway: body.gateway,
      transferType,
      transferAmount,
      code: body.code,
      content: body.content,
    });

    if (transferType !== 'in' || !Number.isFinite(transferAmount) || transferAmount <= 0) {
      console.log('[SePay Webhook] Ignored: NOT_INCOMING_TRANSFER');
      res.status(200).json({
        success: true,
        ignored: true,
        reason: 'NOT_INCOMING_TRANSFER',
      });
      return;
    }

    const searchSources = [body.code, body.content]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');
    const codeMatch = searchSources.match(/LUX[A-Z0-9]{6,16}/i);
    if (!codeMatch) {
      console.log('[SePay Webhook] Ignored: NO_PAYMENT_CODE in', searchSources);
      res.status(200).json({
        success: true,
        ignored: true,
        reason: 'NO_PAYMENT_CODE',
      });
      return;
    }

    const matchedCode = codeMatch[0].toUpperCase();
    const sepayTransId = String(body.id ?? body.referenceCode ?? '').trim() || `sepay_${Date.now()}`;
    const sepayGateway =
      typeof body.gateway === 'string' && body.gateway.trim()
        ? body.gateway.trim().slice(0, 50)
        : env.SEPAY_BANK_ID;

    const outcome = await settleAutomatedVietQrPayment({
      matchedCode,
      receivedAmount: Math.round(transferAmount),
      sepayTransId,
      sepayGateway,
      sourceLabel: 'SePay',
    });

    console.log('[SePay Webhook] Settled:', { matchedCode, outcome });

    res.status(200).json({
      success: true,
      outcome,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/payments/sepay/checkout
 * Khởi tạo form fields đã ký từ SePay Payment Gateway (sepay-pg-node)
 */
export async function createSepayPgCheckout(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!env.SEPAY_PG_MERCHANT_ID || !env.SEPAY_PG_SECRET_KEY) {
      res.status(503).json({
        success: false,
        message: 'Cổng thanh toán SePay Gateway chưa được cấu hình SEPAY_PG_MERCHANT_ID / SEPAY_PG_SECRET_KEY trong backend/.env',
      });
      return;
    }

    const { bookingId } = req.body as { bookingId: string };
    const userId = req.user!.userId;

    if (!bookingId) {
      res.status(400).json({ success: false, message: 'bookingId là bắt buộc' });
      return;
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: { room: { select: { name: true, allowedPaymentMethods: true } } },
    });

    if (!booking) {
      res.status(404).json({ success: false, message: 'Không tìm thấy booking' });
      return;
    }

    if (booking.userId !== userId) {
      res.status(403).json({ success: false, message: 'Bạn không có quyền thanh toán booking này' });
      return;
    }

    if (!isPaymentMethodAllowedForRoom(booking.room.allowedPaymentMethods, 'VIETQR')) {
      res.status(400).json({
        success: false,
        message: 'Phòng này không hỗ trợ thanh toán trực tuyến qua SePay Gateway',
        code: 'PAYMENT_METHOD_NOT_ALLOWED',
        data: {
          allowedPaymentMethods: parseAllowedPaymentMethods(booking.room.allowedPaymentMethods),
        },
      });
      return;
    }

    if (booking.paymentStatus === 'PAID') {
      res.status(400).json({ success: false, message: 'Booking này đã được thanh toán' });
      return;
    }

    if (
      booking.status === 'AWAITING_PAYMENT' &&
      Date.now() - booking.createdAt.getTime() >= BOOKING_HOLD_TIME_MS
    ) {
      await cancelExpiredUnpaidBookings({ bookingId });
      res.status(400).json({
        success: false,
        message: 'Đơn đặt phòng đã quá hạn thanh toán 10 phút và đã bị hủy',
        code: 'BOOKING_EXPIRED',
      });
      return;
    }

    if (booking.status !== 'AWAITING_PAYMENT') {
      res.status(400).json({
        success: false,
        message: 'Không thể thanh toán cho đơn đặt phòng ở trạng thái hiện tại',
        code: 'INVALID_BOOKING_STATUS',
      });
      return;
    }

    const existingPayment = await prisma.payment.findUnique({
      where: { bookingId },
      select: { paymentCode: true },
    });
    const paymentCode = existingPayment?.paymentCode || buildPaymentCode(bookingId);
    const amount = Math.round(Number(booking.totalPrice));

    await prisma.$transaction([
      prisma.booking.update({
        where: { id: bookingId },
        data: {
          paymentMethod: 'VIETQR',
          paymentStatus: 'UNPAID',
        },
      }),
      prisma.payment.upsert({
        where: { bookingId },
        create: {
          bookingId,
          method: 'VIETQR',
          amount: booking.totalPrice,
          paymentCode,
          status: 'UNPAID',
        },
        update: {
          method: 'VIETQR',
          paymentCode,
          status: 'UNPAID',
        },
      }),
    ]);

    const client = new SePayPgClient({
      env: env.SEPAY_PG_ENV,
      merchant_id: env.SEPAY_PG_MERCHANT_ID,
      secret_key: env.SEPAY_PG_SECRET_KEY,
    });

    const checkoutUrl = client.checkout.initCheckoutUrl();
    const fields = client.checkout.initOneTimePaymentFields({
      payment_method: 'BANK_TRANSFER',
      order_invoice_number: paymentCode,
      order_amount: amount,
      currency: 'VND',
      order_description: `Thanh toan dat phong ${paymentCode}`,
      success_url: `${env.FRONTEND_URL}/booking/payment?bookingId=${bookingId}&sepayStatus=success`,
      error_url: `${env.FRONTEND_URL}/booking/payment?bookingId=${bookingId}&sepayStatus=error`,
      cancel_url: `${env.FRONTEND_URL}/booking/payment?bookingId=${bookingId}&sepayStatus=cancel`,
    });

    res.status(200).json({
      success: true,
      message: 'Khởi tạo phiên thanh toán SePay Gateway thành công',
      data: {
        checkoutUrl,
        fields,
        paymentCode,
        bookingId,
        amount,
        env: env.SEPAY_PG_ENV,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/payments/sepay/ipn
 * Nhận IPN callback từ SePay Payment Gateway (X-Secret-Key)
 */
export async function handleSepayPgIpn(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const expectedSecret = env.SEPAY_PG_IPN_SECRET_KEY || env.SEPAY_PG_SECRET_KEY;
    if (!expectedSecret) {
      res.status(503).json({
        success: false,
        message: 'SePay Gateway IPN chưa được cấu hình trên máy chủ',
      });
      return;
    }

    const incomingSecret = String(req.headers['x-secret-key'] || '').trim();
    if (
      !incomingSecret ||
      !safeHashEqual(sha256Hex(incomingSecret), sha256Hex(expectedSecret))
    ) {
      console.warn('[SePay IPN] 401 Unauthorized (invalid or missing X-Secret-Key)');
      res.status(401).json({
        success: false,
        message: 'Unauthorized SePay IPN',
      });
      return;
    }

    const body = (req.body || {}) as {
      notification_type?: string;
      order?: {
        id?: string;
        order_id?: string;
        order_status?: string;
        order_amount?: number | string;
        order_invoice_number?: string;
      };
      transaction?: {
        id?: string;
        transaction_id?: string;
      };
    };

    console.log('[SePay IPN] Incoming:', {
      notification_type: body.notification_type,
      order_invoice_number: body.order?.order_invoice_number,
      order_amount: body.order?.order_amount,
      order_status: body.order?.order_status,
    });

    if (body.notification_type !== 'ORDER_PAID') {
      res.status(200).json({
        success: true,
        ignored: true,
        reason: 'IGNORED_EVENT',
      });
      return;
    }

    const matchedCode = String(body.order?.order_invoice_number || '').trim().toUpperCase();
    const receivedAmount = Math.round(Number(body.order?.order_amount || 0));
    const sepayTransId =
      String(
        body.transaction?.transaction_id ||
          body.transaction?.id ||
          body.order?.order_id ||
          body.order?.id ||
          ''
      ).trim() || `sepay_ipn_${Date.now()}`;

    if (!matchedCode || !Number.isFinite(receivedAmount) || receivedAmount <= 0) {
      res.status(200).json({
        success: true,
        ignored: true,
        reason: 'INVALID_ORDER_DATA',
      });
      return;
    }

    const outcome = await settleAutomatedVietQrPayment({
      matchedCode,
      receivedAmount,
      sepayTransId,
      sepayGateway: 'SePayPG',
      sourceLabel: 'SePay Gateway',
    });

    console.log('[SePay IPN] Settled:', { matchedCode, outcome });

    res.status(200).json({
      success: true,
      outcome,
    });
  } catch (error) {
    next(error);
  }
}

class WalletPayError extends Error {
  statusCode: number;
  code: string;
  data?: unknown;

  constructor(message: string, statusCode: number, code: string, data?: unknown) {
    super(message);
    this.name = 'WalletPayError';
    this.statusCode = statusCode;
    this.code = code;
    this.data = data;
  }
}

/**
 * POST /api/payments/wallet/request-otp
 * Gửi mã OTP 6 số về email trước khi cho phép trừ Ví LuxStay
 */
export async function requestWalletPaymentOtp(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { bookingId } = req.body as { bookingId: string };
    const userId = req.user!.userId;

    if (!bookingId || typeof bookingId !== 'string') {
      res.status(400).json({ success: false, message: 'bookingId là bắt buộc' });
      return;
    }

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        room: { select: { name: true, allowedPaymentMethods: true } },
        user: { select: { name: true, email: true } },
      },
    });

    if (!booking || booking.userId !== userId) {
      res.status(404).json({ success: false, message: 'Không tìm thấy đơn đặt phòng' });
      return;
    }

    if (!isPaymentMethodAllowedForRoom(booking.room.allowedPaymentMethods, 'WALLET')) {
      res.status(400).json({
        success: false,
        message: 'Phòng này không hỗ trợ thanh toán bằng Ví LuxStay',
        code: 'PAYMENT_METHOD_NOT_ALLOWED',
        data: {
          allowedPaymentMethods: parseAllowedPaymentMethods(booking.room.allowedPaymentMethods),
        },
      });
      return;
    }

    if (booking.paymentStatus === 'PAID') {
      res.status(400).json({ success: false, message: 'Đơn đặt phòng này đã được thanh toán' });
      return;
    }

    if (
      booking.status === 'AWAITING_PAYMENT' &&
      Date.now() - booking.createdAt.getTime() >= BOOKING_HOLD_TIME_MS
    ) {
      await cancelExpiredUnpaidBookings({ bookingId });
      res.status(400).json({
        success: false,
        message: 'Đơn đặt phòng đã quá hạn thanh toán 10 phút và đã bị hủy',
        code: 'BOOKING_EXPIRED',
      });
      return;
    }

    if (booking.status !== 'AWAITING_PAYMENT') {
      res.status(400).json({
        success: false,
        message: 'Không thể thanh toán cho đơn đặt phòng ở trạng thái hiện tại',
        code: 'INVALID_BOOKING_STATUS',
      });
      return;
    }

    const wallet = await prisma.wallet.findUnique({ where: { userId } });
    const balance = Number(wallet?.balance || 0);
    const required = Number(booking.totalPrice);
    if (balance < required) {
      res.status(400).json({
        success: false,
        message: 'Số dư Ví LuxStay không đủ để thanh toán đơn này',
        code: 'INSUFFICIENT_BALANCE',
        data: { balance, required },
      });
      return;
    }

    const existingOtp = await prisma.walletPaymentOtp.findUnique({
      where: { bookingId },
    });

    if (existingOtp && Date.now() - existingOtp.sentAt.getTime() < WALLET_OTP_COOLDOWN_MS) {
      const retryAfterSeconds = Math.ceil(
        (WALLET_OTP_COOLDOWN_MS - (Date.now() - existingOtp.sentAt.getTime())) / 1000
      );
      res.status(429).json({
        success: false,
        message: `Vui lòng đợi ${retryAfterSeconds} giây trước khi yêu cầu gửi lại mã OTP.`,
        code: 'OTP_COOLDOWN',
        data: { retryAfterSeconds },
      });
      return;
    }

    const otp = crypto.randomInt(100000, 1000000).toString();
    const otpHash = hashWalletOtp(bookingId, userId, otp);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + WALLET_OTP_TTL_MS);

    await prisma.walletPaymentOtp.upsert({
      where: { bookingId },
      create: {
        bookingId,
        userId,
        otpHash,
        attempts: 0,
        expiresAt,
        sentAt: now,
      },
      update: {
        userId,
        otpHash,
        attempts: 0,
        expiresAt,
        sentAt: now,
      },
    });

    sendWalletPaymentOtpEmail(booking.user.email, booking.user.name, {
      bookingId,
      roomName: booking.room.name,
      amount: required.toLocaleString('vi-VN'),
      otp,
      expiresMinutes: WALLET_OTP_TTL_MINUTES,
    }).catch(console.error);

    res.status(200).json({
      success: true,
      message: 'Mã OTP xác nhận thanh toán đã được gửi về email của bạn',
      data: {
        expiresInSeconds: WALLET_OTP_TTL_MINUTES * 60,
        cooldownSeconds: Math.ceil(WALLET_OTP_COOLDOWN_MS / 1000),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/payments/wallet/pay
 * Xác thực OTP và thanh toán ngay lập tức bằng số dư Ví LuxStay (xác nhận đơn tức thì)
 */
export async function payWithWallet(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { bookingId, otp } = req.body as { bookingId: string; otp?: string };
    const userId = req.user!.userId;

    if (!bookingId || typeof bookingId !== 'string') {
      res.status(400).json({ success: false, message: 'bookingId là bắt buộc' });
      return;
    }

    const normalizedOtp = typeof otp === 'string' ? otp.trim() : '';
    if (!/^\d{6}$/.test(normalizedOtp)) {
      res.status(400).json({
        success: false,
        message: 'Vui lòng nhập mã OTP 6 chữ số được gửi về email',
        code: 'OTP_REQUIRED',
      });
      return;
    }

    const existingBooking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        room: { select: { name: true, allowedPaymentMethods: true } },
        user: { select: { name: true, email: true } },
      },
    });

    if (!existingBooking || existingBooking.userId !== userId) {
      res.status(404).json({ success: false, message: 'Không tìm thấy đơn đặt phòng' });
      return;
    }

    if (!isPaymentMethodAllowedForRoom(existingBooking.room.allowedPaymentMethods, 'WALLET')) {
      res.status(400).json({
        success: false,
        message: 'Phòng này không hỗ trợ thanh toán bằng Ví LuxStay',
        code: 'PAYMENT_METHOD_NOT_ALLOWED',
        data: {
          allowedPaymentMethods: parseAllowedPaymentMethods(
            existingBooking.room.allowedPaymentMethods
          ),
        },
      });
      return;
    }

    if (existingBooking.paymentStatus === 'PAID') {
      res.status(400).json({ success: false, message: 'Đơn đặt phòng này đã được thanh toán' });
      return;
    }

    if (
      existingBooking.status === 'AWAITING_PAYMENT' &&
      Date.now() - existingBooking.createdAt.getTime() >= BOOKING_HOLD_TIME_MS
    ) {
      await cancelExpiredUnpaidBookings({ bookingId });
      res.status(400).json({
        success: false,
        message: 'Đơn đặt phòng đã quá hạn thanh toán 10 phút và đã bị hủy',
        code: 'BOOKING_EXPIRED',
      });
      return;
    }

    if (existingBooking.status !== 'AWAITING_PAYMENT') {
      res.status(400).json({
        success: false,
        message: 'Không thể thanh toán cho đơn đặt phòng ở trạng thái hiện tại',
        code: 'INVALID_BOOKING_STATUS',
      });
      return;
    }

    // Kiểm tra OTP trước khi thực hiện trừ tiền trong transaction
    const otpRecord = await prisma.walletPaymentOtp.findUnique({
      where: { bookingId },
    });

    if (!otpRecord || otpRecord.userId !== userId) {
      res.status(400).json({
        success: false,
        message: 'Bạn chưa yêu cầu mã OTP hoặc mã đã hết hiệu lực. Vui lòng gửi lại mã.',
        code: 'OTP_NOT_FOUND',
      });
      return;
    }

    if (otpRecord.expiresAt.getTime() < Date.now()) {
      await prisma.walletPaymentOtp.deleteMany({ where: { bookingId } });
      res.status(400).json({
        success: false,
        message: 'Mã OTP đã hết hạn. Vui lòng yêu cầu mã mới.',
        code: 'OTP_EXPIRED',
      });
      return;
    }

    if (otpRecord.attempts >= WALLET_OTP_MAX_ATTEMPTS) {
      await prisma.walletPaymentOtp.deleteMany({ where: { bookingId } });
      res.status(400).json({
        success: false,
        message: 'Bạn đã nhập sai OTP quá nhiều lần. Vui lòng yêu cầu mã mới.',
        code: 'OTP_MAX_ATTEMPTS',
      });
      return;
    }

    const expectedHash = hashWalletOtp(bookingId, userId, normalizedOtp);
    if (!safeHashEqual(otpRecord.otpHash, expectedHash)) {
      const nextAttempts = otpRecord.attempts + 1;
      if (nextAttempts >= WALLET_OTP_MAX_ATTEMPTS) {
        await prisma.walletPaymentOtp.deleteMany({ where: { bookingId } });
        res.status(400).json({
          success: false,
          message: 'Bạn đã nhập sai OTP quá 5 lần. Vui lòng yêu cầu mã mới.',
          code: 'OTP_MAX_ATTEMPTS',
        });
        return;
      }

      await prisma.walletPaymentOtp.update({
        where: { bookingId },
        data: { attempts: nextAttempts },
      });
      res.status(400).json({
        success: false,
        message: `Mã OTP không chính xác (còn ${WALLET_OTP_MAX_ATTEMPTS - nextAttempts} lần thử).`,
        code: 'INVALID_OTP',
      });
      return;
    }

    const txResult = await prisma.$transaction(async (tx) => {
      // Tiêu thụ OTP nguyên tử (dùng 1 lần) trong transaction
      const consumedOtp = await tx.walletPaymentOtp.deleteMany({
        where: {
          bookingId,
          userId,
          otpHash: expectedHash,
          expiresAt: { gt: new Date() },
        },
      });

      if (consumedOtp.count === 0) {
        throw new WalletPayError('Mã OTP không hợp lệ hoặc đã được sử dụng', 400, 'INVALID_OTP');
      }

      const currentBooking = await tx.booking.findUnique({
        where: { id: bookingId },
        select: { id: true, status: true, paymentStatus: true, totalPrice: true },
      });

      if (!currentBooking || currentBooking.status !== 'AWAITING_PAYMENT' || currentBooking.paymentStatus === 'PAID') {
        throw new WalletPayError(
          'Trạng thái đơn đặt phòng đã thay đổi, không thể thanh toán',
          409,
          'INVALID_BOOKING_STATUS'
        );
      }

      const lockedWallet = await getOrCreateLockedWalletInTx(tx, userId);
      const amount = Number(currentBooking.totalPrice);

      if (lockedWallet.balance < amount) {
        throw new WalletPayError(
          'Số dư Ví LuxStay không đủ để thanh toán đơn này',
          400,
          'INSUFFICIENT_BALANCE',
          { balance: lockedWallet.balance, required: amount }
        );
      }

      const balanceBefore = lockedWallet.balance;
      const balanceAfter = balanceBefore - amount;
      const paidAt = new Date();

      await tx.wallet.update({
        where: { id: lockedWallet.id },
        data: { balance: balanceAfter },
      });

      const shortCode = bookingId.slice(0, 8).toUpperCase();
      await tx.walletTransaction.create({
        data: {
          walletId: lockedWallet.id,
          type: 'BOOKING_PAYMENT',
          amount,
          balanceBefore,
          balanceAfter,
          bookingId,
          description: `Thanh toán đặt phòng #${shortCode} (${existingBooking.room.name})`,
        },
      });

      const updatedBooking = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: 'CONFIRMED',
          paymentStatus: 'PAID',
          paymentMethod: 'WALLET',
        },
      });

      await tx.payment.upsert({
        where: { bookingId },
        create: {
          bookingId,
          method: 'WALLET',
          amount: currentBooking.totalPrice,
          status: 'PAID',
          paidAt,
        },
        update: {
          method: 'WALLET',
          status: 'PAID',
          paidAt,
        },
      });

      return { updatedBooking, walletBalance: balanceAfter };
    });

    const shortCode = bookingId.slice(0, 8).toUpperCase();
    const formattedAmount = Number(existingBooking.totalPrice).toLocaleString('vi-VN');

    void createNotification(
      userId,
      'Thanh toán bằng Ví LuxStay thành công ✅',
      `Đơn #${shortCode} (${existingBooking.room.name}) đã thanh toán ${formattedAmount}đ bằng Ví LuxStay và được xác nhận ngay lập tức.`,
      'BOOKING'
    );

    sendBookingConfirmationEmail(existingBooking.user.email, existingBooking.user.name, {
      id: existingBooking.id,
      roomName: existingBooking.room.name,
      checkIn: existingBooking.checkInDate.toLocaleDateString('vi-VN'),
      checkOut: existingBooking.checkOutDate.toLocaleDateString('vi-VN'),
      totalPrice: formattedAmount,
      guests: existingBooking.guestsCount,
    }).catch(console.error);

    res.status(200).json({
      success: true,
      message: 'Thanh toán bằng Ví LuxStay thành công! Đơn đặt phòng đã được xác nhận.',
      data: {
        booking: txResult.updatedBooking,
        walletBalance: txResult.walletBalance,
      },
    });
  } catch (error) {
    if (error instanceof WalletPayError) {
      res.status(error.statusCode).json({
        success: false,
        message: error.message,
        code: error.code,
        data: error.data,
      });
      return;
    }
    next(error);
  }
}
