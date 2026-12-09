import { NextFunction, Request, Response } from 'express';
import prisma from '../lib/prisma';
import { sendBookingConfirmationEmail, sendRefundResultEmail } from '../services/email.service';
import { createNotification } from '../utils/notification.helper';
import { getOrCreateLockedWalletInTx } from './wallet.controller';
import { isWeekendBooking } from '../utils/date.helper';
import {
  isPaymentMethodAllowedForRoom,
  parseAllowedPaymentMethods,
} from '../utils/room-payment.helper';
import {
  ADMIN_CONFIRM_TIMEOUT_MINUTES,
  autoCheckOut,
  BOOKING_HOLD_TIME_MS,
  cancelExpiredAwaitingConfirmationBookings,
  cancelExpiredUnpaidBookings,
  cancelNoShowCounterBookings,
} from '../jobs/booking.jobs';
import type { BookingQueryInput, CreateBookingInput, UpdateBookingStatusInput } from '../validators/bookings.validator';

// ══════════════════════════════════════════════
// BOOKINGS CONTROLLER
// ══════════════════════════════════════════════

const TAX_RATE = 0.10; // 10% thuế phí dịch vụ

/** Tính số đêm giữa 2 ngày */
function calcNights(checkIn: Date, checkOut: Date): number {
  return Math.ceil((checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60 * 24));
}

// Định nghĩa Custom Error Class để xử lý lỗi xác thực đặt phòng bên trong transaction
class BookingValidationError extends Error {
  code: string;
  data: any;
  statusCode: number;

  constructor(message: string, code: string, data: any, statusCode: number = 409) {
    super(message);
    this.name = 'BookingValidationError';
    this.code = code;
    this.data = data;
    this.statusCode = statusCode;
  }
}

/**
 * POST /api/bookings
 * Tạo đơn đặt phòng mới (server tính giá — tránh gian lận)
 */
export async function createBooking(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.userId;
    const {
      roomId,
      checkInDate,
      checkOutDate,
      guestsCount,
      roomsCount,
      specialRequest,
      paymentMethod,
      useWeekendDiscount,
    }: CreateBookingInput = req.body;

    const checkIn = new Date(checkInDate);
    const checkOut = new Date(checkOutDate);

    // Giải phóng các đơn VietQR quá hạn duyệt và đơn CASH no-show của phòng này trước khi đếm phòng trống
    await Promise.all([
      cancelExpiredAwaitingConfirmationBookings({ roomId }),
      cancelNoShowCounterBookings({ roomId }),
    ]);

    // Chạy trong Interactive Transaction để đảm bảo tính nhất quán và concurrency control
    const booking = await prisma.$transaction(async (tx) => {
      // 1. Thực hiện khóa dòng (Row locking) trên phòng để ngăn các request khác đọc/ghi đồng thời trong cùng thời điểm
      const rooms: any[] = await tx.$queryRaw`
        SELECT id, name, status, pricePerNight, capacityAdults, capacityChildren, quantity, allowedPaymentMethods
        FROM Rooms WITH (UPDLOCK, HOLDLOCK)
        WHERE id = ${roomId}
      `;

      const room = rooms[0];

      if (!room) {
        throw new BookingValidationError('Không tìm thấy phòng', 'ROOM_NOT_FOUND', null, 404);
      }

      if (paymentMethod && !isPaymentMethodAllowedForRoom(room.allowedPaymentMethods, paymentMethod)) {
        throw new BookingValidationError(
          'Phòng này không hỗ trợ phương thức thanh toán đã chọn',
          'PAYMENT_METHOD_NOT_ALLOWED',
          { allowedPaymentMethods: parseAllowedPaymentMethods(room.allowedPaymentMethods) },
          400
        );
      }

      if (room.status === 'MAINTENANCE') {
        throw new BookingValidationError(
          'Phòng này hiện đang bảo trì, vui lòng chọn phòng khác',
          'ROOM_MAINTENANCE',
          null,
          400
        );
      }

      const maxGuests =
        (Number(room.capacityAdults || 0) + Number(room.capacityChildren || 0)) * roomsCount;
      if (maxGuests > 0 && guestsCount > maxGuests) {
        throw new BookingValidationError(
          `Sức chứa tối đa cho ${roomsCount} phòng là ${maxGuests} khách (bạn chọn ${guestsCount} khách)`,
          'EXCEEDS_CAPACITY',
          { maxGuests, guestsCount, roomsCount },
          400
        );
      }

      // Giải phóng các đơn giữ phòng quá hạn 10 phút của phòng này trước khi đếm phòng trống
      const holdThreshold = new Date(Date.now() - BOOKING_HOLD_TIME_MS);
      await tx.booking.updateMany({
        where: {
          roomId,
          status: 'AWAITING_PAYMENT',
          createdAt: { lte: holdThreshold },
        },
        data: { status: 'CANCELLED' },
      });

      // 2. Tính tổng số phòng đã được đặt (các trạng thái active) trong khoảng ngày checkIn - checkOut
      const bookedResult = await tx.booking.aggregate({
        where: {
          roomId,
          status: { in: ['PENDING', 'CONFIRMED', 'AWAITING_PAYMENT', 'AWAITING_CONFIRMATION'] },
          checkInDate: { lt: checkOut },
          checkOutDate: { gt: checkIn },
        },
        _sum: { roomsCount: true },
      });

      const totalBooked = bookedResult._sum.roomsCount || 0;
      const availableRooms = room.quantity - totalBooked;

      // 3. Nếu số phòng yêu cầu vượt quá số phòng còn trống
      if (roomsCount > availableRooms) {
        if (availableRooms <= 0) {
          throw new BookingValidationError(
            `Phòng "${room.name}" đã hết trong khoảng ngày ${checkInDate} đến ${checkOutDate}. Vui lòng chọn ngày khác hoặc loại phòng khác.`,
            'ROOM_SOLD_OUT',
            {
              roomId,
              roomName: room.name,
              totalQuantity: room.quantity,
              bookedCount: totalBooked,
              availableRooms: 0,
              requestedDate: { checkIn: checkInDate, checkOut: checkOutDate },
            },
            409
          );
        } else {
          throw new BookingValidationError(
            `Phòng "${room.name}" chỉ còn ${availableRooms} phòng trống trong khoảng ngày ${checkInDate} đến ${checkOutDate}. Bạn yêu cầu ${roomsCount} phòng. Vui lòng giảm số lượng hoặc chọn ngày khác.`,
            'INSUFFICIENT_ROOMS',
            {
              roomId,
              roomName: room.name,
              totalQuantity: room.quantity,
              bookedCount: totalBooked,
              availableRooms,
              requestedRooms: roomsCount,
              requestedDate: { checkIn: checkInDate, checkOut: checkOutDate },
            },
            409
          );
        }
      }

      // 4. Tính tiền (server-side)
      const nightCount = calcNights(checkIn, checkOut);
      const pricePerNight = Number(room.pricePerNight);
      const rawSubtotal = pricePerNight * nightCount * roomsCount;

      let finalDiscount = 0;
      let finalVoucherCode: string | null = null;
      let claimedTargetedVoucherId: string | null = null;

      // ── Kiểm tra ưu đãi cuối tuần (giảm 30%) hoặc dùng voucher riêng ──
      const trimmedVoucherCode =
        typeof req.body.voucherCode === 'string' ? req.body.voucherCode.trim() : '';
      const isWeekend = isWeekendBooking(checkIn, checkOut);
      const useWeekend = isWeekend && !trimmedVoucherCode && useWeekendDiscount !== false;

      if (useWeekend) {
        finalDiscount = 0.30;
      } else if (trimmedVoucherCode) {
        const voucher = await tx.voucher.findUnique({
          where: { code: trimmedVoucherCode.toUpperCase() },
        });

        if (!voucher || !voucher.isActive) {
          throw new BookingValidationError('Mã giảm giá không tồn tại hoặc đã bị ngừng kích hoạt.', 'INVALID_VOUCHER', null, 400);
        }

        const now = new Date();
        now.setHours(0, 0, 0, 0);

        const start = new Date(voucher.startDate);
        start.setHours(0, 0, 0, 0);

        const end = new Date(voucher.endDate);
        end.setHours(23, 59, 59, 999);

        if (now < start || now > end) {
          throw new BookingValidationError('Mã giảm giá đã hết hạn hoặc chưa đến ngày bắt đầu sử dụng.', 'VOUCHER_EXPIRED', null, 400);
        }

        if (voucher.scope === 'TARGETED') {
          const claimed = await tx.userVoucher.updateMany({
            where: { userId, voucherId: voucher.id, status: 'ASSIGNED' },
            data: { status: 'USED', usedAt: new Date() },
          });

          if (claimed.count === 0) {
            const existingAssignment = await tx.userVoucher.findUnique({
              where: { userId_voucherId: { userId, voucherId: voucher.id } },
            });
            if (existingAssignment?.status === 'USED') {
              throw new BookingValidationError('Bạn đã sử dụng mã giảm giá này rồi.', 'VOUCHER_ALREADY_USED', null, 400);
            }
            throw new BookingValidationError('Mã giảm giá này không áp dụng cho tài khoản của bạn.', 'VOUCHER_NOT_ASSIGNED', null, 403);
          }

          claimedTargetedVoucherId = voucher.id;
        } else {
          // Khóa dòng voucher trong transaction để tránh race condition vượt maxUsesPerUser khi đặt nhiều phòng đồng thời
          await tx.$queryRaw`
            SELECT id FROM Vouchers WITH (UPDLOCK, HOLDLOCK) WHERE id = ${voucher.id}
          `;
          const usedPublicCount = await tx.booking.count({
            where: {
              userId,
              voucherCode: voucher.code,
            },
          });
          if (usedPublicCount >= voucher.maxUsesPerUser) {
            throw new BookingValidationError('Bạn đã dùng hết lượt áp dụng cho mã giảm giá này.', 'VOUCHER_ALREADY_USED', null, 400);
          }
        }

        finalDiscount = Number(voucher.discount);
        finalVoucherCode = voucher.code;
      }
      // Lưu ý: KHÔNG nhận mức giảm giá từ client — chỉ tính từ voucher hoặc ưu đãi cuối tuần ở server

      // Chặn mức giảm giá ngoài khoảng hợp lệ [0, 1] (phòng dữ liệu voucher sai)
      if (!Number.isFinite(finalDiscount) || finalDiscount < 0) finalDiscount = 0;
      if (finalDiscount > 1) finalDiscount = 1;

      const discountAmount = finalDiscount ? rawSubtotal * finalDiscount : 0;
      const subtotal = rawSubtotal - discountAmount;
      const taxAmount = subtotal * TAX_RATE;
      const totalPrice = subtotal + taxAmount;

      // 5. Tạo booking
      const created = await tx.booking.create({
        data: {
          userId,
          roomId,
          checkInDate: checkIn,
          checkOutDate: checkOut,
          nightCount,
          guestsCount,
          roomsCount,
          specialRequest: specialRequest || null,
          pricePerNight: room.pricePerNight,
          subtotal,
          taxRate: TAX_RATE,
          taxAmount,
          totalPrice,
          status: 'AWAITING_PAYMENT',
          paymentStatus: 'UNPAID',
          paymentMethod: paymentMethod || null,
          voucherCode: finalVoucherCode,
          discountAmount,
        },
        include: {
          room: { select: { name: true, location: true } },
          user: { select: { name: true, email: true } },
        },
      });

      if (claimedTargetedVoucherId) {
        await tx.userVoucher.update({
          where: { userId_voucherId: { userId, voucherId: claimedTargetedVoucherId } },
          data: { bookingId: created.id },
        });
      }

      return created;
    });

    res.status(201).json({
      success: true,
      message: 'Đặt phòng thành công! Vui lòng tiến hành thanh toán.',
      data: { booking },
    });
  } catch (error) {
    if (error instanceof BookingValidationError) {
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

/**
 * GET /api/bookings/my-bookings
 * Lịch sử đặt phòng của user đang đăng nhập
 */
export async function getMyBookings(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { page, limit, status }: BookingQueryInput = req.query as any;

    const pageNumber = Number(page) || 1;
    const limitNumber = Number(limit) || 10;
    const skip = (pageNumber - 1) * limitNumber;

    const where: any = { userId };
    if (status) where.status = status;

    await Promise.all([
      autoCheckOut({ userId }),
      cancelNoShowCounterBookings({ userId }),
      cancelExpiredUnpaidBookings({ userId }),
      cancelExpiredAwaitingConfirmationBookings({ userId }),
    ]);

    const [bookings, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        skip,
        take: limitNumber,
        orderBy: { createdAt: 'desc' },
        include: {
          room: {
            select: {
              id: true,
              name: true,
              location: true,
              type: true,
              allowedPaymentMethods: true,
              images: { where: { isPrimary: true }, take: 1, select: { url: true } },
            },
          },
          payment: {
            select: {
              method: true,
              status: true,
              submittedAt: true,
              paidAt: true,
            },
          },
          refundRequest: true,
        },
      }),
      prisma.booking.count({ where }),
    ]);

    const mappedBookings = bookings.map((b) => ({
      ...b,
      room: b.room
        ? {
            ...b.room,
            allowedPaymentMethods: parseAllowedPaymentMethods(b.room.allowedPaymentMethods),
          }
        : b.room,
    }));

    res.status(200).json({
      success: true,
      data: {
        bookings: mappedBookings,
        adminConfirmTimeoutMinutes: ADMIN_CONFIRM_TIMEOUT_MINUTES,
        pagination: { total, page: pageNumber, limit: limitNumber, totalPages: Math.ceil(total / limitNumber) },
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/bookings/:id
 * Chi tiết 1 đơn đặt phòng (chủ đơn hoặc Admin)
 */
export async function getBookingById(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;

    await Promise.all([
      autoCheckOut({ bookingId: id }),
      cancelNoShowCounterBookings({ bookingId: id }),
      cancelExpiredUnpaidBookings({ bookingId: id }),
      cancelExpiredAwaitingConfirmationBookings({ bookingId: id }),
    ]);

    const booking = await prisma.booking.findUnique({
      where: { id },
      include: {
        room: {
          select: {
            id: true,
            name: true,
            location: true,
            type: true,
            allowedPaymentMethods: true,
            images: { where: { isPrimary: true }, take: 1, select: { url: true } },
          },
        },
        payment: {
          select: {
            method: true,
            status: true,
            submittedAt: true,
            paidAt: true,
          },
        },
        refundRequest: true,
      },
    });

    if (!booking) {
      res.status(404).json({ success: false, message: 'Không tìm thấy đơn đặt phòng' });
      return;
    }

    if (booking.userId !== userId && req.user!.role !== 'ADMIN') {
      res.status(403).json({ success: false, message: 'Bạn không có quyền xem đơn đặt phòng này' });
      return;
    }

    const mappedBooking = {
      ...booking,
      room: booking.room
        ? {
            ...booking.room,
            allowedPaymentMethods: parseAllowedPaymentMethods(booking.room.allowedPaymentMethods),
          }
        : booking.room,
    };

    res.status(200).json({
      success: true,
      data: {
        booking: mappedBooking,
        adminConfirmTimeoutMinutes: ADMIN_CONFIRM_TIMEOUT_MINUTES,
        serverTime: new Date().toISOString(),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/bookings [Admin]
 * Lấy tất cả bookings với filter theo status
 */
export async function getAllBookings(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { page, limit, status, userId }: BookingQueryInput = req.query as any;

    const pageNumber = Number(page) || 1;
    const limitNumber = Number(limit) || 10;
    const skip = (pageNumber - 1) * limitNumber;

    const where: any = {};
    if (status) where.status = status;
    if (userId) where.userId = userId;

    await Promise.all([
      autoCheckOut(),
      cancelNoShowCounterBookings(),
      cancelExpiredUnpaidBookings(),
      cancelExpiredAwaitingConfirmationBookings(),
    ]);

    const [bookings, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        skip,
        take: limitNumber,
        orderBy: { createdAt: 'desc' },
        include: {
          user: { select: { id: true, name: true, email: true, phone: true } },
          room: { select: { id: true, name: true, type: true } },
          payment: { select: { method: true, status: true, submittedAt: true, paidAt: true } },
          refundRequest: true,
        },
      }),
      prisma.booking.count({ where }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        bookings,
        pagination: { total, page: pageNumber, limit: limitNumber, totalPages: Math.ceil(total / limitNumber) },
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * PUT /api/bookings/:id/status [Admin]
 * Admin duyệt/từ chối/hoàn thành booking
 */
export async function updateBookingStatus(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;
    const adminId = req.user!.userId;
    const { status, reason }: UpdateBookingStatusInput = req.body;

    const booking = await prisma.booking.findUnique({
      where: { id },
      include: {
        user: { select: { name: true, email: true } },
        room: { select: { name: true } },
      },
    });

    if (!booking) {
      res.status(404).json({ success: false, message: 'Không tìm thấy booking' });
      return;
    }

    if (booking.status === status) {
      res.status(200).json({
        success: true,
        message: 'Trạng thái booking không thay đổi',
        data: { booking },
      });
      return;
    }

    if (booking.paymentStatus === 'REFUNDED') {
      res.status(400).json({
        success: false,
        message: 'Không thể thay đổi trạng thái của đơn đã hoàn tiền',
        code: 'INVALID_STATUS_TRANSITION',
      });
      return;
    }

    const ALLOWED_TRANSITIONS: Record<string, string[]> = {
      AWAITING_PAYMENT: ['AWAITING_CONFIRMATION', 'CONFIRMED', 'CANCELLED'],
      PENDING: ['AWAITING_CONFIRMATION', 'CONFIRMED', 'CANCELLED'],
      AWAITING_CONFIRMATION: ['CONFIRMED', 'CANCELLED'],
      CONFIRMED: ['COMPLETED', 'CANCELLED'],
      COMPLETED: [],
      CANCELLED: [],
    };

    if (!(ALLOWED_TRANSITIONS[booking.status] || []).includes(status)) {
      res.status(400).json({
        success: false,
        message: 'Không thể chuyển đơn từ trạng thái hiện tại sang trạng thái mới',
        code: 'INVALID_STATUS_TRANSITION',
      });
      return;
    }

    const isCounterPayment = booking.paymentMethod === 'CASH';
    const shouldMarkPaidOnConfirm = status === 'CONFIRMED' && !isCounterPayment;

    const txResult = await prisma.$transaction(async (tx) => {
      const shouldAutoRefundToWallet =
        status === 'CANCELLED' &&
        booking.status === 'CONFIRMED' &&
        booking.paymentStatus === 'PAID';

      const b = await tx.booking.update({
        where: { id },
        data: {
          status,
          ...(shouldMarkPaidOnConfirm ? { paymentStatus: 'PAID' } : {}),
          ...(shouldAutoRefundToWallet ? { paymentStatus: 'REFUNDED' } : {}),
        },
      });

      let autoRefunded = false;
      let newWalletBalance: number | undefined;

      // Đồng bộ thanh toán và hoàn tiền về ví (không ghi đè Room.status vì phòng trống tính theo quantity + ngày)
      if (status === 'CONFIRMED') {
        if (shouldMarkPaidOnConfirm) {
          await tx.payment.updateMany({
            where: { bookingId: id },
            data: {
              status: 'PAID',
              paidAt: new Date(),
            },
          });
        } else {
          // Thanh toán tại lễ tân: xác nhận giữ phòng nhưng vẫn giữ trạng thái chưa thanh toán cho tới khi khách đến nhận phòng
          await tx.payment.updateMany({
            where: { bookingId: id },
            data: {
              status: 'UNPAID',
            },
          });
        }
      } else if (status === 'CANCELLED') {
        if (shouldAutoRefundToWallet) {
          const refundNote =
            reason || 'Tự động hoàn 100% về Ví LuxStay do Admin hủy đơn đã thanh toán';
          const refundRecord = await tx.refundRequest.upsert({
            where: { bookingId: id },
            create: {
              bookingId: id,
              userId: booking.userId,
              amount: booking.totalPrice,
              reason: 'Admin hủy đơn đã thanh toán',
              status: 'REFUNDED',
              adminNote: refundNote,
              processedBy: adminId,
              processedAt: new Date(),
            },
            update: {
              status: 'REFUNDED',
              adminNote: refundNote,
              processedBy: adminId,
              processedAt: new Date(),
            },
          });

          const existingRefundTx = await tx.walletTransaction.findFirst({
            where: { refundRequestId: refundRecord.id },
            select: { id: true },
          });

          if (!existingRefundTx) {
            const lockedWallet = await getOrCreateLockedWalletInTx(tx, booking.userId);
            const refundAmount = Number(booking.totalPrice);
            const balanceBefore = lockedWallet.balance;
            const balanceAfter = balanceBefore + refundAmount;
            newWalletBalance = balanceAfter;

            await tx.wallet.update({
              where: { id: lockedWallet.id },
              data: { balance: balanceAfter },
            });

            const shortCode = id.slice(0, 8).toUpperCase();
            await tx.walletTransaction.create({
              data: {
                walletId: lockedWallet.id,
                type: 'REFUND',
                amount: refundAmount,
                balanceBefore,
                balanceAfter,
                bookingId: id,
                refundRequestId: refundRecord.id,
                description: `Hoàn tiền tự động do Admin hủy đơn #${shortCode} (${booking.room.name})`,
              },
            });

            autoRefunded = true;
          }

          await tx.payment.updateMany({
            where: { bookingId: id },
            data: { status: 'REFUNDED' },
          });
        } else if (
          // Nếu Admin từ chối/hủy đơn VietQR đang chờ xác nhận → tự tạo yêu cầu hoàn tiền
          booking.status === 'AWAITING_CONFIRMATION' &&
          booking.paymentMethod === 'VIETQR'
        ) {
          await tx.payment.updateMany({
            where: { bookingId: id },
            data: { status: 'REFUND_REQUIRED' },
          });
          await tx.refundRequest.upsert({
            where: { bookingId: id },
            create: {
              bookingId: id,
              userId: booking.userId,
              amount: booking.totalPrice,
              reason: reason || 'Admin không xác nhận / hủy đơn thanh toán VietQR',
              status: 'PENDING',
            },
            update: {},
          });
        }
      }

      return { booking: b, autoRefunded, newWalletBalance };
    });

    const { booking: updated, autoRefunded, newWalletBalance } = txResult;

    // Gửi email xác nhận nếu booking được duyệt
    if (status === 'CONFIRMED') {
      sendBookingConfirmationEmail(
        booking.user.email,
        booking.user.name,
        {
          id: booking.id,
          roomName: booking.room.name,
          checkIn: booking.checkInDate.toLocaleDateString('vi-VN'),
          checkOut: booking.checkOutDate.toLocaleDateString('vi-VN'),
          totalPrice: Number(booking.totalPrice).toLocaleString('vi-VN'),
          guests: booking.guestsCount,
        }
      ).catch(console.error);
    } else if (autoRefunded) {
      const formattedAmount = Number(booking.totalPrice).toLocaleString('vi-VN');
      const formattedBalance =
        newWalletBalance !== undefined ? newWalletBalance.toLocaleString('vi-VN') : undefined;
      sendRefundResultEmail(booking.user.email, booking.user.name, {
        bookingId: booking.id,
        roomName: booking.room.name,
        amount: formattedAmount,
        status: 'REFUNDED',
        adminNote: reason || 'Tự động hoàn 100% về Ví LuxStay do Admin hủy đơn đã thanh toán',
        newBalance: formattedBalance,
      }).catch(console.error);
    }

    // ── GỬI THÔNG BÁO TRONG ỨNG DỤNG ──
    try {
      let notifTitle = '';
      let notifMessage = '';
      let notifType: 'BOOKING' | 'WALLET' = 'BOOKING';

      if (status === 'CONFIRMED') {
        if (isCounterPayment) {
          notifTitle = 'Đơn đặt phòng đã được xác nhận giữ phòng! ✅';
          notifMessage = `Phòng "${booking.room.name}" đã được giữ cho bạn. Quý khách vui lòng thanh toán tại quầy lễ tân khi đến nhận phòng vào ngày ${booking.checkInDate.toLocaleDateString('vi-VN')}.`;
        } else {
          notifTitle = 'Đơn đặt phòng đã được xác nhận! ✅';
          notifMessage = `Phòng "${booking.room.name}" của bạn đã được xác nhận thành công. Hẹn gặp bạn vào ngày ${booking.checkInDate.toLocaleDateString('vi-VN')}.`;
        }
      } else if (status === 'CANCELLED') {
        if (autoRefunded) {
          const formattedAmount = Number(booking.totalPrice).toLocaleString('vi-VN');
          const formattedBalance =
            newWalletBalance !== undefined ? `${newWalletBalance.toLocaleString('vi-VN')}đ` : '';
          notifTitle = 'Đơn bị hủy — Đã hoàn 100% vào Ví LuxStay 💰';
          notifMessage = `Đơn "${booking.room.name}" đã bị hủy${reason ? ` (${reason})` : ''}. Hệ thống đã hoàn +${formattedAmount}đ về Ví LuxStay của bạn${formattedBalance ? ` (Số dư hiện tại: ${formattedBalance})` : ''}.`;
          notifType = 'WALLET';
        } else {
          notifTitle = 'Đơn đặt phòng bị hủy ❌';
          notifMessage = `Rất tiếc, đơn đặt phòng "${booking.room.name}" của bạn đã bị hủy. Vui lòng liên hệ hỗ trợ để biết thêm chi tiết.`;
        }
      } else if (status === 'COMPLETED') {
        notifTitle = 'Chuyến đi hoàn tất 🏨';
        notifMessage = `Cảm ơn bạn đã sử dụng dịch vụ tại LuxStay. Chúc bạn có những trải nghiệm tuyệt vời!`;
      }

      if (notifTitle) {
        await createNotification(booking.userId, notifTitle, notifMessage, notifType);
      }
    } catch (notifError) {
      console.error('Lỗi khi gửi thông báo (không làm gián đoạn booking):', notifError);
    }

    res.status(200).json({
      success: true,
      message: autoRefunded
        ? 'Đã hủy đơn và tự động hoàn 100% tiền về Ví LuxStay của khách hàng'
        : 'Cập nhật trạng thái booking thành công',
      data: { booking: updated, autoRefunded, newWalletBalance },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * PUT /api/bookings/:id/cancel
 * User tự hủy booking (chỉ khi status = PENDING)
 */
export async function cancelBooking(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;
    const userId = req.user!.userId;

    const booking = await prisma.booking.findUnique({ where: { id } });

    if (!booking) {
      res.status(404).json({ success: false, message: 'Không tìm thấy booking' });
      return;
    }

    // Chỉ chủ booking mới được hủy
    if (booking.userId !== userId) {
      res.status(403).json({ success: false, message: 'Bạn không có quyền hủy booking này' });
      return;
    }

    const cancellableStatuses = ['PENDING', 'AWAITING_PAYMENT', 'AWAITING_CONFIRMATION'];
    if (!cancellableStatuses.includes(booking.status)) {
      res.status(400).json({
        success: false,
        message: 'Chỉ có thể hủy booking khi chưa được xác nhận hoàn tất',
      });
      return;
    }

    await prisma.booking.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });

    res.status(200).json({ success: true, message: 'Hủy đặt phòng thành công' });
  } catch (error) {
    next(error);
  }
}

/**
 * PUT /api/bookings/:id/mark-paid [Admin]
 * Admin / Lễ tân xác nhận đã thu tiền trực tiếp khi khách đến nhận phòng
 */
export async function markBookingAsPaid(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;

    const booking = await prisma.booking.findUnique({
      where: { id },
      include: {
        user: { select: { name: true, email: true } },
        room: { select: { name: true } },
      },
    });

    if (!booking) {
      res.status(404).json({ success: false, message: 'Không tìm thấy booking' });
      return;
    }

    if (booking.paymentStatus === 'PAID') {
      res.status(400).json({
        success: false,
        message: 'Đơn đặt phòng này đã được thanh toán',
        code: 'ALREADY_PAID',
      });
      return;
    }

    if (booking.paymentStatus === 'REFUNDED') {
      res.status(400).json({
        success: false,
        message: 'Không thể xác nhận thu tiền cho đơn đã hoàn tiền',
        code: 'INVALID_STATUS',
      });
      return;
    }

    if (!['CONFIRMED', 'COMPLETED'].includes(booking.status)) {
      res.status(400).json({
        success: false,
        message: 'Chỉ có thể xác nhận thu tiền tại lễ tân cho đơn đã xác nhận giữ phòng hoặc hoàn thành',
        code: 'INVALID_BOOKING_STATUS',
      });
      return;
    }

    const paidAt = new Date();
    const method = booking.paymentMethod || 'CASH';

    const updatedWithPayment = await prisma.$transaction(async (tx) => {
      await tx.payment.upsert({
        where: { bookingId: id },
        create: {
          bookingId: id,
          method,
          amount: booking.totalPrice,
          status: 'PAID',
          paidAt,
        },
        update: {
          method,
          status: 'PAID',
          paidAt,
        },
      });

      return tx.booking.update({
        where: { id },
        data: {
          paymentStatus: 'PAID',
          paymentMethod: method,
        },
        include: {
          payment: {
            select: {
              method: true,
              status: true,
              submittedAt: true,
              paidAt: true,
            },
          },
        },
      });
    });

    try {
      const shortCode = id.slice(0, 8).toUpperCase();
      const formattedAmount = Number(booking.totalPrice).toLocaleString('vi-VN');
      await createNotification(
        booking.userId,
        'Thanh toán tại lễ tân thành công ✅',
        `Lễ tân đã xác nhận thu đủ ${formattedAmount}đ cho đơn #${shortCode} (${booking.room.name}). Chúc bạn có kỳ nghỉ tuyệt vời!`,
        'BOOKING'
      );
    } catch (notifError) {
      console.error('Lỗi khi gửi thông báo xác nhận thu tiền lễ tân:', notifError);
    }

    res.status(200).json({
      success: true,
      message: 'Đã xác nhận thu tiền tại lễ tân thành công',
      data: { booking: updatedWithPayment },
    });
  } catch (error) {
    next(error);
  }
}
