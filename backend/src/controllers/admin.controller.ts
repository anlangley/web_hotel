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

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  VIETQR: 'VietQR',
  WALLET: 'Ví LuxStay',
  CASH: 'Tại lễ tân',
  MOMO: 'MoMo',
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * GET /api/admin/revenue-chart?range=7d|30d|12m
 * Thống kê doanh số theo mốc thời gian và cơ cấu phương thức thanh toán
 */
export async function getRevenueChart(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const rawRange = typeof req.query.range === 'string' ? req.query.range.trim() : '30d';
    if (!['7d', '30d', '12m'].includes(rawRange)) {
      res.status(400).json({
        success: false,
        message: 'Tham số range không hợp lệ (chấp nhận: 7d, 30d, 12m)',
      });
      return;
    }

    const range = rawRange as '7d' | '30d' | '12m';
    const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
    const now = new Date();
    const vnNow = new Date(now.getTime() + VN_OFFSET_MS);

    type Bucket = { key: string; label: string; revenue: number; bookingsCount: number };
    const buckets: Bucket[] = [];
    const bucketMap = new Map<string, Bucket>();

    let currentStart: Date;
    let prevStart: Date;

    if (range === '12m') {
      const baseYear = vnNow.getUTCFullYear();
      const baseMonth = vnNow.getUTCMonth();
      currentStart = new Date(Date.UTC(baseYear, baseMonth - 11, 1) - VN_OFFSET_MS);
      prevStart = new Date(Date.UTC(baseYear, baseMonth - 23, 1) - VN_OFFSET_MS);

      for (let i = 11; i >= 0; i--) {
        const d = new Date(Date.UTC(baseYear, baseMonth - i, 1));
        const y = d.getUTCFullYear();
        const m = d.getUTCMonth() + 1;
        const key = `${y}-${pad2(m)}`;
        const bucket: Bucket = {
          key,
          label: `${pad2(m)}/${y}`,
          revenue: 0,
          bookingsCount: 0,
        };
        buckets.push(bucket);
        bucketMap.set(key, bucket);
      }
    } else {
      const days = range === '7d' ? 7 : 30;
      const startOfTodayVn =
        Date.UTC(vnNow.getUTCFullYear(), vnNow.getUTCMonth(), vnNow.getUTCDate()) - VN_OFFSET_MS;
      currentStart = new Date(startOfTodayVn - (days - 1) * 86400000);
      prevStart = new Date(currentStart.getTime() - days * 86400000);

      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(vnNow.getTime() - i * 86400000);
        const y = d.getUTCFullYear();
        const m = d.getUTCMonth() + 1;
        const day = d.getUTCDate();
        const key = `${y}-${pad2(m)}-${pad2(day)}`;
        const bucket: Bucket = {
          key,
          label: `${pad2(day)}/${pad2(m)}`,
          revenue: 0,
          bookingsCount: 0,
        };
        buckets.push(bucket);
        bucketMap.set(key, bucket);
      }
    }

    const [currentPayments, prevAgg] = await Promise.all([
      prisma.payment.findMany({
        where: {
          status: 'PAID',
          paidAt: { gte: currentStart, lte: now },
          booking: { status: { not: 'CANCELLED' } },
        },
        select: {
          amount: true,
          method: true,
          paidAt: true,
        },
      }),
      prisma.payment.aggregate({
        _sum: { amount: true },
        where: {
          status: 'PAID',
          paidAt: { gte: prevStart, lt: currentStart },
          booking: { status: { not: 'CANCELLED' } },
        },
      }),
    ]);

    let totalRevenue = 0;
    const methodAgg = new Map<string, { revenue: number; count: number }>();

    for (const p of currentPayments) {
      if (!p.paidAt) continue;
      const amount = Number(p.amount || 0);
      totalRevenue += amount;

      const vnPaid = new Date(p.paidAt.getTime() + VN_OFFSET_MS);
      const y = vnPaid.getUTCFullYear();
      const m = pad2(vnPaid.getUTCMonth() + 1);
      const d = pad2(vnPaid.getUTCDate());
      const bucketKey = range === '12m' ? `${y}-${m}` : `${y}-${m}-${d}`;

      const targetBucket = bucketMap.get(bucketKey);
      if (targetBucket) {
        targetBucket.revenue += amount;
        targetBucket.bookingsCount += 1;
      }

      const methodCode = (p.method || 'OTHER').trim().toUpperCase();
      const prevMethod = methodAgg.get(methodCode) || { revenue: 0, count: 0 };
      prevMethod.revenue += amount;
      prevMethod.count += 1;
      methodAgg.set(methodCode, prevMethod);
    }

    const totalPaidBookings = currentPayments.length;
    const previousRevenue = Number(prevAgg._sum.amount || 0);
    const avgOrderValue = totalPaidBookings > 0 ? Math.round(totalRevenue / totalPaidBookings) : 0;
    const growthPercent =
      previousRevenue === 0
        ? totalRevenue > 0
          ? 100
          : 0
        : Math.round(((totalRevenue - previousRevenue) / previousRevenue) * 1000) / 10;

    const byMethod = Array.from(methodAgg.entries())
      .map(([method, stats]) => ({
        method,
        label: PAYMENT_METHOD_LABELS[method] || method,
        revenue: stats.revenue,
        count: stats.count,
        percent: totalRevenue > 0 ? Math.round((stats.revenue / totalRevenue) * 1000) / 10 : 0,
      }))
      .sort((a, b) => b.revenue - a.revenue);

    res.status(200).json({
      success: true,
      data: {
        range,
        series: buckets,
        summary: {
          totalRevenue,
          previousRevenue,
          totalPaidBookings,
          avgOrderValue,
          growthPercent,
        },
        byMethod,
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

