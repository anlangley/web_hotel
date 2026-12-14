import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';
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

    // Thông tin tài khoản MB Bank
    const bankId = 'MB'; // Ngân hàng Quân Đội
    const accountNo = '0923847453';
    const template = 'compact2';
    const amount = Math.round(Number(booking.totalPrice));
    const description = `LUX${bookingId.slice(-6).toUpperCase()}`;
    const accountName = 'LuxStay';

    // Tạo URL QR Code từ VietQR API
    const qrCodeUrl = `https://img.vietqr.io/image/${bankId}-${accountNo}-${template}.png?amount=${amount}&addInfo=${description}&accountName=${accountName}`;

    // Cập nhật phương thức thanh toán cho Booking
    await prisma.booking.update({
      where: { id: bookingId },
      data: {
        paymentMethod: 'VIETQR',
        paymentStatus: 'UNPAID',
      },
    });

    // Tạo hoặc cập nhật bản ghi Payment
    await prisma.payment.upsert({
      where: { bookingId },
      create: {
        bookingId,
        method: 'VIETQR',
        amount: booking.totalPrice,
        status: 'UNPAID',
      },
      update: {
        method: 'VIETQR',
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

    res.status(200).json({ success: true, data: { booking } });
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
