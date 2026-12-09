import prisma from '../lib/prisma';

export type MemberTier = 'SILVER' | 'GOLD' | 'PLATINUM';

export interface TargetingRuleInput {
  mode: 'ALL' | 'MANUAL' | 'RULE';
  userIds?: string[];
  newCustomerOnly?: boolean;
  minBookings?: number;
  minTotalSpent?: number;
  memberTier?: MemberTier;
  inactiveDays?: number;
  roomLocation?: string;
  roomType?: 'SINGLE' | 'DOUBLE' | 'SUITE' | 'VIP';
}

export interface TargetUserSummary {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  confirmedCount: number;
  totalSpent: number;
  tier: MemberTier;
  lastBookingAt: Date | null;
}

export function computeMemberTier(totalSpent: number): MemberTier {
  if (totalSpent >= 20_000_000) return 'PLATINUM';
  if (totalSpent >= 5_000_000) return 'GOLD';
  return 'SILVER';
}

/**
 * Đánh giá tập khách hàng thỏa điều kiện nhận voucher (thủ công hoặc tự động theo lịch sử đặt phòng)
 */
export async function resolveTargetUsers(rule: TargetingRuleInput): Promise<{
  total: number;
  users: TargetUserSummary[];
}> {
  const users = await prisma.user.findMany({
    where: {
      role: 'USER',
      isEmailVerified: true,
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      bookings: {
        select: {
          status: true,
          paymentStatus: true,
          totalPrice: true,
          createdAt: true,
          room: {
            select: {
              location: true,
              type: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  const manualSet = new Set(rule.userIds || []);
  const nowMs = Date.now();
  const inactiveThresholdMs =
    rule.inactiveDays && rule.inactiveDays > 0
      ? nowMs - rule.inactiveDays * 24 * 60 * 60 * 1000
      : null;
  const locationQuery = rule.roomLocation?.trim().toLowerCase() || '';

  const summaries: TargetUserSummary[] = users.map((u) => {
    const confirmedBookings = u.bookings.filter(
      (b) => b.status === 'CONFIRMED' || b.status === 'COMPLETED'
    );
    const totalSpent = u.bookings
      .filter((b) => b.paymentStatus === 'PAID')
      .reduce((sum, b) => sum + Number(b.totalPrice || 0), 0);
    const lastBookingAt = confirmedBookings.length > 0 ? confirmedBookings[0].createdAt : null;

    return {
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      confirmedCount: confirmedBookings.length,
      totalSpent,
      tier: computeMemberTier(totalSpent),
      lastBookingAt,
    };
  });

  if (rule.mode === 'ALL') {
    return { total: summaries.length, users: summaries };
  }

  if (rule.mode === 'MANUAL') {
    const matched = summaries.filter((s) => manualSet.has(s.id));
    return { total: matched.length, users: matched };
  }

  // mode === 'RULE': áp dụng đồng thời (AND) tất cả điều kiện được chọn (chỉ tính các đơn CONFIRMED/COMPLETED)
  const confirmedBookingMap = new Map(
    users.map((u) => [
      u.id,
      u.bookings.filter((b) => b.status === 'CONFIRMED' || b.status === 'COMPLETED'),
    ])
  );

  const matched = summaries.filter((s) => {
    const userBookings = confirmedBookingMap.get(s.id) || [];

    if (rule.newCustomerOnly && s.confirmedCount !== 0) {
      return false;
    }

    if (typeof rule.minBookings === 'number' && s.confirmedCount < rule.minBookings) {
      return false;
    }

    if (typeof rule.minTotalSpent === 'number' && s.totalSpent < rule.minTotalSpent) {
      return false;
    }

    if (rule.memberTier && s.tier !== rule.memberTier) {
      return false;
    }

    if (inactiveThresholdMs !== null) {
      if (!s.lastBookingAt || s.lastBookingAt.getTime() > inactiveThresholdMs) {
        return false;
      }
    }

    if (locationQuery) {
      const hasLocation = userBookings.some((b) =>
        (b.room?.location || '').toLowerCase().includes(locationQuery)
      );
      if (!hasLocation) return false;
    }

    if (rule.roomType) {
      const hasType = userBookings.some((b) => b.room?.type === rule.roomType);
      if (!hasType) return false;
    }

    return true;
  });

  return { total: matched.length, users: matched };
}
