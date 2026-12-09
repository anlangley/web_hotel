import { Request, Response, NextFunction } from 'express';
import prisma from '../lib/prisma';

/**
 * GET /api/admin/stats
 * Lấy các con số thống kê tổng hợp cho Dashboard
 */
export async function getDashboardStats(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
    const vnNow = new Date(Date.now() + VN_OFFSET_MS);
    const startOfDayVn = new Date(
      Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate()) - VN_OFFSET_MS
    );
    const startOfMonthVn = new Date(
      Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), 1) - VN_OFFSET_MS
    );

    const [roomsCount, bookingsToday, revenueResult, usersCount] = await Promise.all([
      prisma.room.count(),
      prisma.booking.count({
        where: {
          createdAt: { gte: startOfDayVn },
          status: { not: 'CANCELLED' },
        },
      }),
      prisma.payment.aggregate({
        _sum: { amount: true },
        where: {
          status: 'PAID',
          paidAt: { gte: startOfMonthVn },
          booking: { status: { not: 'CANCELLED' } },
        },
      }),
      prisma.user.count(),
    ]);

    res.status(200).json({
      success: true,
      data: {
        roomsCount,
        bookingsToday,
        monthlyRevenue: Number(revenueResult._sum.amount || 0),
        usersCount,
      },
    });
  } catch (error) {
    next(error);
  }
}

/**
 * GET /api/admin/users
 * Lấy danh sách tất cả người dùng (Admin mới có quyền)
 */
export async function getAllUsers(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawPage = req.query.page;
    const rawLimit = req.query.limit;

    let pageNumber = 1;
    if (rawPage !== undefined) {
      const parsedPage = Number(rawPage);
      if (!Number.isInteger(parsedPage) || parsedPage < 1) {
        res.status(400).json({ success: false, message: 'Tham số page phải là số nguyên dương' });
        return;
      }
      pageNumber = parsedPage;
    }

    let limitNumber = 10;
    if (rawLimit !== undefined) {
      const parsedLimit = Number(rawLimit);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
        res.status(400).json({ success: false, message: 'Tham số limit phải là số nguyên từ 1 đến 100' });
        return;
      }
      limitNumber = parsedLimit;
    }

    const skip = (pageNumber - 1) * limitNumber;

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        skip,
        take: limitNumber,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          avatarUrl: true,
          isEmailVerified: true,
          createdAt: true,
          _count: {
            select: { bookings: true },
          },
        },
      }),
      prisma.user.count(),
    ]);

    res.status(200).json({
      success: true,
      data: {
        users,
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
 * PATCH /api/admin/users/:id/role
 * Cập nhật vai trò (Role) của người dùng
 */
export async function updateUserRole(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;
    const { role } = req.body;

    if (!['ADMIN', 'USER'].includes(role)) {
      res.status(400).json({ success: false, message: 'Vai trò không hợp lệ. Phải là ADMIN hoặc USER.' });
      return;
    }

    // Không cho phép tự hạ quyền của chính mình (đề phòng lỗi)
    if (id === req.user!.userId) {
      res.status(400).json({ success: false, message: 'Bạn không thể tự thay đổi quyền của chính mình.' });
      return;
    }

    await prisma.user.update({
      where: { id },
      data: { role },
    });

    res.status(200).json({ success: true, message: 'Cập nhật quyền thành công' });
  } catch (error) {
    next(error);
  }
}

