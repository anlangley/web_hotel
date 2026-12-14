import { NextFunction, Request, Response } from 'express';
import prisma from '../lib/prisma';
import {
  cancelExpiredAwaitingConfirmationBookings,
  cancelExpiredUnpaidBookings,
} from '../jobs/booking.jobs';
import { getOrCreateLockedWalletInTx } from './wallet.controller';
import { createNotification, notifyAdmins } from '../utils/notification.helper';
import { sendRefundResultEmail } from '../services/email.service';
import type {
  CreateRefundRequestInput,
  ProcessRefundInput,
  RefundQueryInput,
} from '../validators/refunds.validator';

class RefundProcessError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = 'RefundProcessError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * POST /api/refunds
 * Khách gửi hoặc bổ sung biên lai cho yêu cầu hoàn tiền về Ví LuxStay
 */
export async function createOrUpdateRefundRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const { bookingId, reason, proofImageUrl }: CreateRefundRequestInput = req.body;

    // Đồng bộ trạng thái quá hạn trước khi kiểm tra điều kiện hoàn tiền
    await Promise.all([
      cancelExpiredUnpaidBookings({ bookingId }),
      cancelExpiredAwaitingConfirmationBookings({ bookingId }),
    ]);

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        room: { select: { name: true } },
        user: { select: { name: true } },
        payment: { select: { status: true, submittedAt: true } },
        refundRequest: true,
      },
    });

    if (!booking || booking.userId !== userId) {
      res.status(404).json({ success: false, message: 'Không tìm thấy đơn đặt phòng' });
      return;
    }

    if (booking.paymentMethod !== 'VIETQR') {
      res.status(400).json({
        success: false,
        message: 'Chỉ các đơn thanh toán qua VietQR mới hỗ trợ hoàn tiền về Ví LuxStay',
      });
      return;
    }

    if (booking.status !== 'CANCELLED') {
      res.status(400).json({
        success: false,
        message: 'Chỉ có thể yêu cầu hoàn tiền khi đơn đặt phòng đã bị hủy',
      });
      return;
    }

    if (booking.paymentStatus === 'REFUNDED' || booking.refundRequest?.status === 'REFUNDED') {
      res.status(400).json({
        success: false,
        message: 'Đơn đặt phòng này đã được hoàn tiền vào Ví LuxStay trước đó',
      });
      return;
    }

    const hasSubmittedOrPaid =
      booking.paymentStatus === 'PAID' ||
      Boolean(booking.payment?.submittedAt) ||
      ['PENDING', 'REFUND_REQUIRED', 'PAID'].includes(booking.payment?.status || '');

    if (!hasSubmittedOrPaid) {
      res.status(400).json({
        success: false,
        message: 'Đơn đặt phòng chưa có xác nhận chuyển khoản VietQR nên không thể yêu cầu hoàn tiền',
        code: 'NO_PAYMENT_SUBMITTED',
      });
      return;
    }

    const defaultReason = 'Khách yêu cầu hoàn tiền thanh toán VietQR về Ví LuxStay';
    const nextReason = reason && reason.length > 0 ? reason : booking.refundRequest?.reason || defaultReason;
    const nextProof = proofImageUrl || booking.refundRequest?.proofImageUrl || null;

    let refundRequest;
    let isNewOrResubmitted = false;

    if (booking.refundRequest) {
      const wasRejected = booking.refundRequest.status === 'REJECTED';
      isNewOrResubmitted = wasRejected;
      refundRequest = await prisma.refundRequest.update({
        where: { id: booking.refundRequest.id },
        data: {
          reason: nextReason,
          proofImageUrl: nextProof,
          ...(wasRejected
            ? {
                status: 'PENDING',
                adminNote: null,
                processedBy: null,
                processedAt: null,
              }
            : {}),
        },
      });
    } else {
      isNewOrResubmitted = true;
      refundRequest = await prisma.$transaction(async (tx) => {
        await tx.payment.updateMany({
          where: { bookingId },
          data: { status: 'REFUND_REQUIRED' },
        });
        return tx.refundRequest.create({
          data: {
            bookingId,
            userId,
            amount: booking.totalPrice,
            reason: nextReason,
            proofImageUrl: nextProof,
            status: 'PENDING',
          },
        });
      });
    }

    if (isNewOrResubmitted) {
      const shortCode = bookingId.slice(0, 8).toUpperCase();
      const formattedAmount = Number(booking.totalPrice).toLocaleString('vi-VN');
      void notifyAdmins(
        'Yêu cầu hoàn tiền VietQR mới',
        `${booking.user.name} gửi yêu cầu hoàn ${formattedAmount}đ về Ví LuxStay cho đơn #${shortCode} (${booking.room.name}).`,
        'REFUND'
      );
    }

    res.status(booking.refundRequest ? 200 : 201).json({
      success: true,
      message: booking.refundRequest
        ? 'Đã cập nhật thông tin yêu cầu hoàn tiền'
        : 'Đã gửi yêu cầu hoàn tiền về Ví LuxStay tới Quản trị viên',
      data: {
        refundRequest: {
          ...refundRequest,
          amount: Number(refundRequest.amount),
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/refunds/my-refunds
 * Danh sách yêu cầu hoàn tiền của khách đang đăng nhập
 */
export async function getMyRefundRequests(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    await cancelExpiredAwaitingConfirmationBookings({ userId });

    const refunds = await prisma.refundRequest.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        booking: {
          select: {
            id: true,
            checkInDate: true,
            checkOutDate: true,
            totalPrice: true,
            status: true,
            paymentStatus: true,
            room: { select: { id: true, name: true } },
          },
        },
      },
    });

    res.status(200).json({
      success: true,
      data: {
        refundRequests: refunds.map((r) => ({
          ...r,
          amount: Number(r.amount),
          transferCode: `LUX${r.bookingId.slice(-6).toUpperCase()}`,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/refunds [Admin]
 * Danh sách yêu cầu hoàn tiền để Admin đối soát và duyệt hoàn về Ví LuxStay
 */
export async function getAllRefundRequests(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { status, page, limit }: RefundQueryInput = req.query as any;
    const pageNumber = Number(page) || 1;
    const limitNumber = Number(limit) || 20;
    const skip = (pageNumber - 1) * limitNumber;

    await cancelExpiredAwaitingConfirmationBookings();

    const where: any = {};
    if (status) where.status = status;

    const [refunds, total] = await Promise.all([
      prisma.refundRequest.findMany({
        where,
        skip,
        take: limitNumber,
        orderBy: { createdAt: 'desc' },
        include: {
          user: { select: { id: true, name: true, email: true, phone: true } },
          booking: {
            select: {
              id: true,
              checkInDate: true,
              checkOutDate: true,
              totalPrice: true,
              status: true,
              paymentStatus: true,
              paymentMethod: true,
              createdAt: true,
              room: { select: { id: true, name: true } },
            },
          },
        },
      }),
      prisma.refundRequest.count({ where }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        refundRequests: refunds.map((r) => ({
          ...r,
          amount: Number(r.amount),
          transferCode: `LUX${r.bookingId.slice(-6).toUpperCase()}`,
        })),
        pagination: {
          total,
          page: pageNumber,
          limit: limitNumber,
          totalPages: Math.ceil(total / limitNumber),
        },
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * PUT /api/refunds/:id/process [Admin]
 * Admin duyệt hoàn tiền về Ví LuxStay (REFUNDED) hoặc từ chối (REJECTED)
 */
export async function processRefundRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { id } = req.params;
    const adminId = req.user!.userId;
    const { action, adminNote }: ProcessRefundInput = req.body;

    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.refundRequest.findUnique({
        where: { id },
        include: {
          user: { select: { id: true, name: true, email: true } },
          booking: {
            select: {
              id: true,
              room: { select: { name: true } },
            },
          },
        },
      });

      if (!existing) {
        throw new RefundProcessError('Không tìm thấy yêu cầu hoàn tiền', 404, 'REFUND_NOT_FOUND');
      }

      // Claim nguyên tử — chỉ xử lý nếu vẫn đang PENDING (chống Admin bấm đúp)
      const claim = await tx.refundRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: {
          status: action,
          adminNote: adminNote?.trim() || null,
          processedBy: adminId,
          processedAt: new Date(),
        },
      });

      if (claim.count === 0) {
        throw new RefundProcessError('Yêu cầu hoàn tiền này đã được xử lý trước đó', 409, 'ALREADY_PROCESSED');
      }

      let newBalance: number | undefined;

      if (action === 'REFUNDED') {
        const duplicateTx = await tx.walletTransaction.findFirst({
          where: { refundRequestId: id },
          select: { id: true },
        });

        if (duplicateTx) {
          throw new RefundProcessError('Giao dịch hoàn tiền cho yêu cầu này đã tồn tại', 409, 'DUPLICATE_REFUND');
        }

        const lockedWallet = await getOrCreateLockedWalletInTx(tx, existing.userId);
        const refundAmount = Number(existing.amount);
        const balanceBefore = lockedWallet.balance;
        const balanceAfter = balanceBefore + refundAmount;
        newBalance = balanceAfter;

        await tx.wallet.update({
          where: { id: lockedWallet.id },
          data: { balance: balanceAfter },
        });

        const shortCode = existing.bookingId.slice(0, 8).toUpperCase();
        await tx.walletTransaction.create({
          data: {
            walletId: lockedWallet.id,
            type: 'REFUND',
            amount: refundAmount,
            balanceBefore,
            balanceAfter,
            bookingId: existing.bookingId,
            refundRequestId: id,
            description: `Hoàn tiền đơn #${shortCode} (${existing.booking.room.name})`,
          },
        });

        await tx.booking.update({
          where: { id: existing.bookingId },
          data: { paymentStatus: 'REFUNDED' },
        });

        await tx.payment.updateMany({
          where: { bookingId: existing.bookingId },
          data: { status: 'REFUNDED' },
        });
      }

      const updatedRefund = await tx.refundRequest.findUnique({ where: { id } });

      return {
        updatedRefund,
        existing,
        newBalance,
      };
    });

    const { existing, updatedRefund, newBalance } = result;
    const shortCode = existing.bookingId.slice(0, 8).toUpperCase();
    const formattedAmount = Number(existing.amount).toLocaleString('vi-VN');

    if (action === 'REFUNDED') {
      const formattedBalance = newBalance !== undefined ? newBalance.toLocaleString('vi-VN') : undefined;
      void createNotification(
        existing.userId,
        'Hoàn tiền về Ví LuxStay thành công 💰',
        `+${formattedAmount}đ đã được hoàn vào Ví LuxStay cho đơn #${shortCode} (${existing.booking.room.name}). Số dư hiện tại: ${formattedBalance}đ.`,
        'WALLET'
      );

      sendRefundResultEmail(existing.user.email, existing.user.name, {
        bookingId: existing.bookingId,
        roomName: existing.booking.room.name,
        amount: formattedAmount,
        status: 'REFUNDED',
        adminNote,
        newBalance: formattedBalance,
      }).catch(console.error);
    } else {
      void createNotification(
        existing.userId,
        'Yêu cầu hoàn tiền bị từ chối ❌',
        `Yêu cầu hoàn tiền cho đơn #${shortCode} (${existing.booking.room.name}) bị từ chối. Lý do: ${adminNote}`,
        'REFUND'
      );

      sendRefundResultEmail(existing.user.email, existing.user.name, {
        bookingId: existing.bookingId,
        roomName: existing.booking.room.name,
        amount: formattedAmount,
        status: 'REJECTED',
        adminNote,
      }).catch(console.error);
    }

    res.status(200).json({
      success: true,
      message:
        action === 'REFUNDED'
          ? 'Đã duyệt và cộng tiền hoàn vào Ví LuxStay của khách hàng'
          : 'Đã từ chối yêu cầu hoàn tiền',
      data: {
        refundRequest: updatedRefund
          ? { ...updatedRefund, amount: Number(updatedRefund.amount) }
          : null,
        newBalance,
      },
    });
  } catch (error) {
    if (error instanceof RefundProcessError) {
      res.status(error.statusCode).json({
        success: false,
        message: error.message,
        code: error.code,
      });
      return;
    }
    next(error);
  }
}
