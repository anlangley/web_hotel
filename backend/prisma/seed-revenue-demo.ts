import dotenv from 'dotenv';
import path from 'path';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const prisma = new PrismaClient();
const DEMO_TAG = '[DEMO_REVENUE_SEED]';
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

interface SeedSpec {
  daysAgo: number;
  nightCount: number;
  roomsCount: number;
  method: 'VIETQR' | 'WALLET' | 'CASH';
  roomIndex: number;
  hourVn: number;
}

function makeVnDateAt(daysAgo: number, hourVn: number): Date {
  const vnNow = new Date(Date.now() + VN_OFFSET_MS);
  const utcMs =
    Date.UTC(
      vnNow.getUTCFullYear(),
      vnNow.getUTCMonth(),
      vnNow.getUTCDate() - daysAgo,
      hourVn,
      15,
      0
    ) - VN_OFFSET_MS;
  return new Date(utcMs);
}

function makeVnMonthDate(monthsAgo: number, dayOfMonth: number, hourVn: number): Date {
  const vnNow = new Date(Date.now() + VN_OFFSET_MS);
  const utcMs =
    Date.UTC(
      vnNow.getUTCFullYear(),
      vnNow.getUTCMonth() - monthsAgo,
      dayOfMonth,
      hourVn,
      30,
      0
    ) - VN_OFFSET_MS;
  return new Date(utcMs);
}

async function seedHistoricalRevenue() {
  const resetFlag = process.argv.includes('--reset');

  if (resetFlag) {
    const existingDemo = await prisma.booking.findMany({
      where: { specialRequest: DEMO_TAG },
      select: { id: true },
    });
    const ids = existingDemo.map((b) => b.id);
    if (ids.length > 0) {
      await prisma.payment.deleteMany({ where: { bookingId: { in: ids } } });
      await prisma.booking.deleteMany({ where: { id: { in: ids } } });
      console.log(`🧹 Đã xóa ${ids.length} đơn demo cũ.`);
    }
  } else {
    const existingCount = await prisma.booking.count({
      where: { specialRequest: DEMO_TAG },
    });
    if (existingCount > 0) {
      console.log(`ℹ️ Đã có ${existingCount} đơn dữ liệu doanh thu demo. Dùng --reset để tạo lại.`);
      return;
    }
  }

  const rooms = await prisma.room.findMany({
    where: { status: { not: 'MAINTENANCE' } },
    orderBy: { pricePerNight: 'asc' },
    select: {
      id: true,
      name: true,
      pricePerNight: true,
      capacityAdults: true,
      capacityChildren: true,
    },
  });

  if (rooms.length === 0) {
    throw new Error('Không có phòng nào trong DB để seed dữ liệu doanh thu.');
  }

  const users = await prisma.user.findMany({
    where: { role: 'USER' },
    select: { id: true, email: true },
  });
  const fallbackUsers =
    users.length > 0
      ? users
      : await prisma.user.findMany({ select: { id: true, email: true } });

  if (fallbackUsers.length === 0) {
    throw new Error('Không có tài khoản người dùng nào trong DB.');
  }

  // Tạo dữ liệu 30 ngày gần nhất với nhịp tăng trưởng tự nhiên (cuối tuần cao điểm)
  const dailySpecs: SeedSpec[] = [
    // 7 ngày gần nhất (hiển thị đẹp cả 7d và 30d)
    { daysAgo: 0, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 2, hourVn: 9 },
    { daysAgo: 0, nightCount: 1, roomsCount: 1, method: 'WALLET', roomIndex: 4, hourVn: 11 },
    { daysAgo: 1, nightCount: 2, roomsCount: 2, method: 'VIETQR', roomIndex: 3, hourVn: 14 },
    { daysAgo: 1, nightCount: 2, roomsCount: 1, method: 'CASH', roomIndex: 1, hourVn: 16 },
    { daysAgo: 2, nightCount: 3, roomsCount: 1, method: 'VIETQR', roomIndex: 5, hourVn: 10 },
    { daysAgo: 2, nightCount: 2, roomsCount: 1, method: 'WALLET', roomIndex: 2, hourVn: 19 },
    { daysAgo: 3, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 3, hourVn: 15 },
    { daysAgo: 3, nightCount: 1, roomsCount: 1, method: 'CASH', roomIndex: 0, hourVn: 18 },
    { daysAgo: 4, nightCount: 2, roomsCount: 1, method: 'WALLET', roomIndex: 4, hourVn: 11 },
    { daysAgo: 5, nightCount: 1, roomsCount: 1, method: 'VIETQR', roomIndex: 1, hourVn: 13 },
    { daysAgo: 6, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 2, hourVn: 17 },

    // Ngày 8..29 trước
    { daysAgo: 8, nightCount: 3, roomsCount: 1, method: 'WALLET', roomIndex: 5, hourVn: 14 },
    { daysAgo: 9, nightCount: 2, roomsCount: 2, method: 'VIETQR', roomIndex: 2, hourVn: 10 },
    { daysAgo: 10, nightCount: 2, roomsCount: 1, method: 'CASH', roomIndex: 3, hourVn: 15 },
    { daysAgo: 11, nightCount: 1, roomsCount: 1, method: 'VIETQR', roomIndex: 0, hourVn: 12 },
    { daysAgo: 13, nightCount: 2, roomsCount: 1, method: 'WALLET', roomIndex: 4, hourVn: 16 },
    { daysAgo: 15, nightCount: 3, roomsCount: 1, method: 'VIETQR', roomIndex: 5, hourVn: 11 },
    { daysAgo: 16, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 2, hourVn: 14 },
    { daysAgo: 18, nightCount: 2, roomsCount: 1, method: 'CASH', roomIndex: 1, hourVn: 17 },
    { daysAgo: 20, nightCount: 1, roomsCount: 2, method: 'WALLET', roomIndex: 3, hourVn: 13 },
    { daysAgo: 22, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 4, hourVn: 15 },
    { daysAgo: 24, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 2, hourVn: 10 },
    { daysAgo: 26, nightCount: 1, roomsCount: 1, method: 'CASH', roomIndex: 0, hourVn: 18 },
    { daysAgo: 28, nightCount: 2, roomsCount: 1, method: 'WALLET', roomIndex: 3, hourVn: 16 },
  ];

  // Dữ liệu 10 tháng trước đó (monthsAgo 2..11) + thêm tháng trước (1) để biểu đồ 12 tháng có đường xu hướng đẹp
  const monthlySpecs: Array<{
    monthsAgo: number;
    day: number;
    nightCount: number;
    roomsCount: number;
    method: 'VIETQR' | 'WALLET' | 'CASH';
    roomIndex: number;
  }> = [
    { monthsAgo: 1, day: 18, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 4 },
    { monthsAgo: 1, day: 10, nightCount: 2, roomsCount: 1, method: 'WALLET', roomIndex: 2 },
    { monthsAgo: 1, day: 5, nightCount: 2, roomsCount: 1, method: 'CASH', roomIndex: 3 },
    { monthsAgo: 2, day: 20, nightCount: 3, roomsCount: 1, method: 'VIETQR', roomIndex: 5 },
    { monthsAgo: 2, day: 8, nightCount: 2, roomsCount: 1, method: 'WALLET', roomIndex: 2 },
    { monthsAgo: 3, day: 22, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 3 },
    { monthsAgo: 3, day: 12, nightCount: 2, roomsCount: 1, method: 'CASH', roomIndex: 1 },
    { monthsAgo: 4, day: 19, nightCount: 3, roomsCount: 1, method: 'VIETQR', roomIndex: 4 },
    { monthsAgo: 4, day: 7, nightCount: 1, roomsCount: 1, method: 'WALLET', roomIndex: 2 },
    { monthsAgo: 5, day: 25, nightCount: 2, roomsCount: 2, method: 'VIETQR', roomIndex: 3 },
    { monthsAgo: 5, day: 14, nightCount: 2, roomsCount: 1, method: 'CASH', roomIndex: 1 },
    { monthsAgo: 6, day: 21, nightCount: 2, roomsCount: 1, method: 'WALLET', roomIndex: 4 },
    { monthsAgo: 6, day: 9, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 1 },
    { monthsAgo: 7, day: 18, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 2 },
    { monthsAgo: 7, day: 6, nightCount: 1, roomsCount: 1, method: 'CASH', roomIndex: 0 },
    { monthsAgo: 8, day: 22, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 3 },
    { monthsAgo: 8, day: 11, nightCount: 1, roomsCount: 1, method: 'WALLET', roomIndex: 1 },
    { monthsAgo: 9, day: 15, nightCount: 2, roomsCount: 1, method: 'VIETQR', roomIndex: 2 },
    { monthsAgo: 10, day: 14, nightCount: 2, roomsCount: 1, method: 'CASH', roomIndex: 1 },
    { monthsAgo: 11, day: 16, nightCount: 1, roomsCount: 1, method: 'VIETQR', roomIndex: 0 },
  ];

  let createdCount = 0;

  const insertPaidBooking = async (
    paidAt: Date,
    nightCount: number,
    roomsCount: number,
    method: 'VIETQR' | 'WALLET' | 'CASH',
    roomIndex: number,
    userIndex: number
  ) => {
    const room = rooms[roomIndex % rooms.length];
    const user = fallbackUsers[userIndex % fallbackUsers.length];

    // Check-in / Check-out đều trong quá khứ và trạng thái COMPLETED để KHÔNG ảnh hưởng phòng trống hiện tại
    const checkOutDate = new Date(paidAt.getTime() - 24 * 60 * 60 * 1000);
    const checkInDate = new Date(checkOutDate.getTime() - nightCount * 24 * 60 * 60 * 1000);

    const pricePerNight = Number(room.pricePerNight);
    const subtotal = pricePerNight * nightCount * roomsCount;
    const taxRate = 0.1;
    const taxAmount = Math.round(subtotal * taxRate);
    const totalPrice = subtotal + taxAmount;
    const guestsCount = Math.max(1, Math.min(room.capacityAdults + room.capacityChildren, 2 * roomsCount));

    const booking = await prisma.booking.create({
      data: {
        userId: user.id,
        roomId: room.id,
        checkInDate,
        checkOutDate,
        nightCount,
        guestsCount,
        roomsCount,
        specialRequest: DEMO_TAG,
        pricePerNight,
        subtotal,
        taxRate,
        taxAmount,
        totalPrice,
        status: 'COMPLETED',
        paymentStatus: 'PAID',
        paymentMethod: method,
        createdAt: paidAt,
      },
    });

    await prisma.payment.create({
      data: {
        bookingId: booking.id,
        method,
        amount: totalPrice,
        status: 'PAID',
        submittedAt: paidAt,
        paidAt,
        createdAt: paidAt,
      },
    });

    createdCount += 1;
  };

  for (let i = 0; i < dailySpecs.length; i++) {
    const s = dailySpecs[i];
    // Đảm bảo paidAt của ngày 0 luôn <= hiện tại (lùi về 1h trước nếu giờ chỉ định chưa tới)
    let paidAt = makeVnDateAt(s.daysAgo, s.hourVn);
    if (paidAt.getTime() > Date.now()) {
      paidAt = new Date(Date.now() - (i + 1) * 30 * 60 * 1000);
    }
    await insertPaidBooking(paidAt, s.nightCount, s.roomsCount, s.method, s.roomIndex, i);
  }

  for (let i = 0; i < monthlySpecs.length; i++) {
    const m = monthlySpecs[i];
    let paidAt = makeVnMonthDate(m.monthsAgo, m.day, 14);
    if (paidAt.getTime() > Date.now()) {
      paidAt = new Date(Date.now() - 25 * 24 * 60 * 60 * 1000);
    }
    await insertPaidBooking(paidAt, m.nightCount, m.roomsCount, m.method, m.roomIndex, i + dailySpecs.length);
  }

  console.log(`✅ Đã tạo ${createdCount} giao dịch doanh thu demo (${DEMO_TAG}) thành công!`);
}

seedHistoricalRevenue()
  .catch((err) => {
    console.error('❌ Lỗi seed doanh thu demo:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
