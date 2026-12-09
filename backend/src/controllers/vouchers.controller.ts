import { NextFunction, Request, Response } from 'express';
import prisma from '../lib/prisma';
import { createNotificationsForUsers } from '../utils/notification.helper';
import { resolveTargetUsers, type TargetingRuleInput } from '../services/voucher-targeting.service';
import {
  applyVoucherSchema,
  assignVoucherSchema,
  createVoucherSchema,
  previewAudienceSchema,
} from '../validators/vouchers.validator';

// ══════════════════════════════════════════════
// VOUCHERS CONTROLLER (Admin & User)
// ══════════════════════════════════════════════

function isVoucherInDateRange(startDate: Date, endDate: Date): { valid: boolean; reason?: 'NOT_STARTED' | 'EXPIRED'; start: Date } {
  const now = new Date();
  now.setHours(0, 0, 0, 0);

  const start = new Date(startDate);
  start.setHours(0, 0, 0, 0);

  const end = new Date(endDate);
  end.setHours(23, 59, 59, 999);

  if (now < start) return { valid: false, reason: 'NOT_STARTED', start };
  if (now > end) return { valid: false, reason: 'EXPIRED', start };
  return { valid: true, start };
}

/**
 * POST /api/vouchers/preview-audience [ADMIN]
 * Xem trước danh sách khách hàng thỏa điều kiện trước khi tạo/gửi voucher
 */
export async function previewVoucherAudience(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const parsed = previewAudienceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0].message,
      });
      return;
    }

    const result = await resolveTargetUsers(parsed.data as TargetingRuleInput);

    res.status(200).json({
      success: true,
      data: {
        total: result.total,
        users: result.users.slice(0, 50),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/vouchers [ADMIN]
 * Tạo voucher mới (PUBLIC hoặc TARGETED) + gán cho khách + đẩy thông báo realtime
 */
export async function createVoucher(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parseResult = createVoucherSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        message: parseResult.error.issues[0].message,
      });
      return;
    }

    const { code, description, discount, scope, maxUsesPerUser, targeting, startDate, endDate, isActive } =
      parseResult.data;

    const existing = await prisma.voucher.findUnique({ where: { code } });
    if (existing) {
      res.status(409).json({
        success: false,
        message: 'Mã voucher này đã tồn tại trên hệ thống',
      });
      return;
    }

    const effectiveRule: TargetingRuleInput =
      scope === 'TARGETED' && targeting
        ? targeting
        : { mode: 'ALL' };

    const audience = await resolveTargetUsers(effectiveRule);

    if (scope === 'TARGETED' && audience.total === 0) {
      res.status(400).json({
        success: false,
        message: 'Không có khách hàng nào thỏa điều kiện đã chọn để phát voucher',
      });
      return;
    }

    const voucher = await prisma.$transaction(async (tx) => {
      const created = await tx.voucher.create({
        data: {
          code,
          description: description || null,
          discount,
          scope,
          maxUsesPerUser,
          targetingRule: scope === 'TARGETED' && targeting ? JSON.stringify(targeting) : null,
          startDate: new Date(startDate),
          endDate: new Date(endDate),
          isActive,
        },
      });

      if (scope === 'TARGETED' && audience.users.length > 0) {
        await tx.userVoucher.createMany({
          data: audience.users.map((u) => ({
            userId: u.id,
            voucherId: created.id,
            status: 'ASSIGNED',
          })),
        });
      }

      return created;
    });

    // Đẩy thông báo realtime (SSE + DB) tới đúng nhóm đối tượng được nhận
    const percentLabel = Math.round(Number(discount) * 100);
    const notifTitle =
      scope === 'TARGETED' ? 'Ưu đãi dành riêng cho bạn! 🎁' : 'Mã giảm giá mới! 🎁';
    const notifMessage =
      scope === 'TARGETED'
        ? `Bạn vừa được tặng voucher riêng ${code} giảm ${percentLabel}%${description ? ` (${description})` : ''}. Vào đặt phòng ngay để sử dụng!`
        : `Chúng tôi vừa thêm mã giảm giá mới: ${code}. Nhập mã này để được giảm ${percentLabel}%!`;

    const notifiedCount = await createNotificationsForUsers(
      audience.users.map((u) => u.id),
      notifTitle,
      notifMessage,
      'PROMOTION'
    );

    res.status(201).json({
      success: true,
      message:
        scope === 'TARGETED'
          ? `Đã tạo voucher riêng và gửi thông báo realtime cho ${audience.total} khách hàng!`
          : 'Tạo voucher công khai thành công!',
      data: {
        voucher,
        assignedCount: scope === 'TARGETED' ? audience.total : notifiedCount,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/vouchers/:id/assign [ADMIN]
 * Phát thêm voucher TARGETED cho nhóm khách hàng mới (bỏ qua người đã được gán)
 */
export async function assignVoucherToUsers(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { id } = req.params;
    const parsed = assignVoucherSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0].message,
      });
      return;
    }

    const voucher = await prisma.voucher.findUnique({ where: { id } });
    if (!voucher) {
      res.status(404).json({ success: false, message: 'Voucher không tồn tại' });
      return;
    }

    if (voucher.scope !== 'TARGETED') {
      res.status(400).json({
        success: false,
        message: 'Voucher công khai đã áp dụng cho tất cả, không cần gán từng khách',
      });
      return;
    }

    const audience = await resolveTargetUsers(parsed.data as TargetingRuleInput);
    if (audience.total === 0) {
      res.status(400).json({
        success: false,
        message: 'Không có khách hàng nào thỏa điều kiện đã chọn',
      });
      return;
    }

    const existingAssignments = await prisma.userVoucher.findMany({
      where: {
        voucherId: id,
        userId: { in: audience.users.map((u) => u.id) },
      },
      select: { userId: true },
    });

    const alreadySet = new Set(existingAssignments.map((a) => a.userId));
    const newRecipients = audience.users.filter((u) => !alreadySet.has(u.id));

    if (newRecipients.length === 0) {
      res.status(200).json({
        success: true,
        message: 'Tất cả khách hàng được chọn đều đã sở hữu voucher này trước đó',
        data: { newlyAssignedCount: 0 },
      });
      return;
    }

    await prisma.userVoucher.createMany({
      data: newRecipients.map((u) => ({
        userId: u.id,
        voucherId: id,
        status: 'ASSIGNED',
      })),
    });

    const percentLabel = Math.round(Number(voucher.discount) * 100);
    await createNotificationsForUsers(
      newRecipients.map((u) => u.id),
      'Ưu đãi dành riêng cho bạn! 🎁',
      `Bạn vừa được tặng voucher riêng ${voucher.code} giảm ${percentLabel}%${voucher.description ? ` (${voucher.description})` : ''}.`,
      'PROMOTION'
    );

    res.status(200).json({
      success: true,
      message: `Đã phát thêm voucher cho ${newRecipients.length} khách hàng mới!`,
      data: { newlyAssignedCount: newRecipients.length },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/vouchers [ADMIN]
 * Lấy danh sách tất cả voucher kèm thống kê đã phát / đã dùng
 */
export async function getAllVouchers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const [vouchers, usedGroups] = await Promise.all([
      prisma.voucher.findMany({
        orderBy: { createdAt: 'desc' },
        include: {
          _count: {
            select: { userVouchers: true },
          },
        },
      }),
      prisma.userVoucher.groupBy({
        by: ['voucherId'],
        where: { status: 'USED' },
        _count: { id: true },
      }),
    ]);

    const usedMap = new Map(usedGroups.map((g) => [g.voucherId, g._count.id]));

    res.status(200).json({
      success: true,
      data: {
        vouchers: vouchers.map((v) => ({
          ...v,
          assignedCount: v._count.userVouchers,
          usedCount: usedMap.get(v.id) || 0,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * PUT /api/vouchers/:id [ADMIN]
 */
export async function updateVoucher(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;

    const parseResult = createVoucherSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        message: parseResult.error.issues[0].message,
      });
      return;
    }

    const existingVoucher = await prisma.voucher.findUnique({ where: { id } });
    if (!existingVoucher) {
      res.status(404).json({ success: false, message: 'Voucher không tồn tại' });
      return;
    }

    const { code, description, discount, startDate, endDate, isActive } = parseResult.data;

    if (code && code !== existingVoucher.code) {
      const duplicate = await prisma.voucher.findUnique({ where: { code } });
      if (duplicate) {
        res.status(409).json({ success: false, message: 'Mã voucher này đã được sử dụng' });
        return;
      }
    }

    const updated = await prisma.voucher.update({
      where: { id },
      data: {
        code,
        description: description || null,
        discount,
        startDate: new Date(startDate),
        endDate: new Date(endDate),
        isActive,
      },
    });

    res.status(200).json({
      success: true,
      message: 'Cập nhật voucher thành công',
      data: { voucher: updated },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * DELETE /api/vouchers/:id [ADMIN]
 */
export async function deleteVoucher(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;

    const existingVoucher = await prisma.voucher.findUnique({ where: { id } });
    if (!existingVoucher) {
      res.status(404).json({ success: false, message: 'Voucher không tồn tại' });
      return;
    }

    await prisma.voucher.delete({ where: { id } });

    res.status(200).json({
      success: true,
      message: 'Xóa voucher thành công',
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/vouchers/my-vouchers [USER]
 * Lấy danh sách voucher khả dụng của user (voucher được gán riêng + voucher công khai chưa hết lượt)
 */
export async function getMyVouchers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.userId;

    const [assignedRows, publicVouchers, usedPublicGroups] = await Promise.all([
      prisma.userVoucher.findMany({
        where: {
          userId,
          status: 'ASSIGNED',
          voucher: { isActive: true },
        },
        include: {
          voucher: true,
        },
        orderBy: { assignedAt: 'desc' },
      }),
      prisma.voucher.findMany({
        where: {
          scope: 'PUBLIC',
          isActive: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.booking.groupBy({
        by: ['voucherCode'],
        where: {
          userId,
          voucherCode: { not: null },
        },
        _count: { id: true },
      }),
    ]);

    const usedPublicMap = new Map(
      usedPublicGroups.map((g) => [g.voucherCode as string, g._count.id])
    );

    const targetedList = assignedRows
      .filter((row) => isVoucherInDateRange(row.voucher.startDate, row.voucher.endDate).valid)
      .map((row) => ({
        id: row.voucher.id,
        code: row.voucher.code,
        description: row.voucher.description,
        discount: Number(row.voucher.discount),
        scope: row.voucher.scope,
        endDate: row.voucher.endDate,
        assignedAt: row.assignedAt,
      }));

    const targetedCodes = new Set(targetedList.map((v) => v.code));

    const publicList = publicVouchers
      .filter((v) => {
        if (targetedCodes.has(v.code)) return false;
        if (!isVoucherInDateRange(v.startDate, v.endDate).valid) return false;
        const usedCount = usedPublicMap.get(v.code) || 0;
        return usedCount < v.maxUsesPerUser;
      })
      .map((v) => ({
        id: v.id,
        code: v.code,
        description: v.description,
        discount: Number(v.discount),
        scope: v.scope,
        endDate: v.endDate,
        assignedAt: null,
      }));

    res.status(200).json({
      success: true,
      data: {
        vouchers: [...targetedList, ...publicList],
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/vouchers/apply [USER]
 * Kiểm tra hợp lệ + quyền sở hữu voucher trước khi đặt phòng
 */
export async function applyVoucher(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.user!.userId;
    const parseResult = applyVoucherSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        success: false,
        message: parseResult.error.issues[0].message,
      });
      return;
    }

    const { code } = parseResult.data;

    const voucher = await prisma.voucher.findUnique({ where: { code } });
    if (!voucher) {
      res.status(404).json({
        success: false,
        message: 'Mã voucher không hợp lệ hoặc đã hết hạn sử dụng.',
      });
      return;
    }

    if (!voucher.isActive) {
      res.status(400).json({
        success: false,
        message: 'Mã voucher này hiện đang bị tạm khóa.',
      });
      return;
    }

    const dateCheck = isVoucherInDateRange(voucher.startDate, voucher.endDate);
    if (!dateCheck.valid) {
      res.status(400).json({
        success: false,
        message:
          dateCheck.reason === 'NOT_STARTED'
            ? `Mã voucher này chưa đến thời gian sử dụng (Bắt đầu từ ${dateCheck.start.toLocaleDateString('vi-VN')}).`
            : 'Mã voucher này đã hết hạn sử dụng.',
      });
      return;
    }

    if (voucher.scope === 'TARGETED') {
      const assignment = await prisma.userVoucher.findUnique({
        where: { userId_voucherId: { userId, voucherId: voucher.id } },
      });

      if (!assignment) {
        res.status(403).json({
          success: false,
          message: 'Mã giảm giá này không áp dụng cho tài khoản của bạn.',
          code: 'VOUCHER_NOT_ASSIGNED',
        });
        return;
      }

      if (assignment.status === 'USED') {
        res.status(400).json({
          success: false,
          message: 'Bạn đã sử dụng mã giảm giá này rồi.',
          code: 'VOUCHER_ALREADY_USED',
        });
        return;
      }
    } else {
      const usedCount = await prisma.booking.count({
        where: {
          userId,
          voucherCode: voucher.code,
        },
      });
      if (usedCount >= voucher.maxUsesPerUser) {
        res.status(400).json({
          success: false,
          message: 'Bạn đã dùng hết lượt áp dụng cho mã giảm giá này.',
          code: 'VOUCHER_ALREADY_USED',
        });
        return;
      }
    }

    res.status(200).json({
      success: true,
      message: `Áp dụng mã giảm giá thành công! Giảm ${Math.round(Number(voucher.discount) * 100)}% trên tổng tiền phòng.`,
      data: {
        code: voucher.code,
        discount: Number(voucher.discount),
      },
    });
  } catch (error) {
    next(error);
  }
}
