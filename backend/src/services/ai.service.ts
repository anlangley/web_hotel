import type { Content, FunctionDeclaration, GoogleGenAI, Part } from '@google/genai' with { 'resolution-mode': 'import' };
import type { Type as GenAiType } from '@google/genai' with { 'resolution-mode': 'import' };
import { env } from '../config/env';
import prisma from '../lib/prisma';
import { isWeekendBooking } from '../utils/date.helper';
import { parseAllowedPaymentMethods, type RoomPaymentMethod } from '../utils/room-payment.helper';
import {
  BOOKING_HOLD_TIME_MS,
  cancelExpiredAwaitingConfirmationBookings,
  cancelNoShowCounterBookings,
} from '../jobs/booking.jobs';

// ══════════════════════════════════════════════
// AI CONCIERGE SERVICE (Gemini Function Calling + Prisma)
// ══════════════════════════════════════════════

const TAX_RATE = 0.10;
const WEEKEND_DISCOUNT_RATE = 0.30;
const MAX_TOOL_ROUNDS = 4;

export interface AiChatHistoryItem {
  role: 'user' | 'model';
  content: string;
}

export interface AiRoomCard {
  id: string;
  name: string;
  type: string;
  location: string;
  pricePerNight: number;
  capacityAdults: number;
  capacityChildren: number;
  avgRating: number;
  reviewCount: number;
  availableRooms: number;
  quantity: number;
  allowedPaymentMethods: RoomPaymentMethod[];
  primaryImageUrl: string | null;
  amenities: string[];
}

export interface AiBookingDraft {
  roomId: string;
  roomName: string;
  roomType: string;
  location: string;
  primaryImageUrl: string | null;
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  guestsCount: number;
  roomsCount: number;
  specialRequest?: string;
  pricePerNight: number;
  rawSubtotal: number;
  discountRate: number;
  discountAmount: number;
  discountLabel: string;
  voucherCode?: string;
  useWeekendDiscount: boolean;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  totalPrice: number;
  allowedPaymentMethods: RoomPaymentMethod[];
  requiresLogin: boolean;
}

export interface AiChatResult {
  reply: string;
  recommendedRooms: AiRoomCard[];
  bookingDraft: AiBookingDraft | null;
  suggestedReplies: string[];
}

export class AiServiceError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'AiServiceError';
    this.statusCode = statusCode;
  }
}

async function generateContentWithRetry(
  client: GoogleGenAI,
  request: {
    model: string;
    contents: Content[];
    config: Record<string, any>;
  }
) {
  const modelsToTry =
    request.model === 'gemini-2.5-flash'
      ? [request.model, request.model, 'gemini-2.0-flash']
      : [request.model, request.model];

  let lastError: any;
  for (let i = 0; i < modelsToTry.length; i++) {
    try {
      return await client.models.generateContent({
        model: modelsToTry[i],
        contents: request.contents,
        config: request.config,
      });
    } catch (err: any) {
      lastError = err;
      const status = Number(err?.status ?? err?.statusCode);
      const isTransient = status === 503 || status === 500 || (typeof err?.message === 'string' && err.message.includes('UNAVAILABLE'));
      if (!isTransient || i === modelsToTry.length - 1) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600));
    }
  }
  throw lastError;
}
let cachedClient: GoogleGenAI | null = null;
let cachedTools: FunctionDeclaration[] | null = null;

async function getGenAiRuntime(): Promise<{ client: GoogleGenAI; tools: FunctionDeclaration[] }> {
  if (!env.GEMINI_API_KEY) {
    throw new AiServiceError('Trợ lý AI chưa được cấu hình khóa API trên máy chủ.', 503);
  }
  if (!cachedClient || !cachedTools) {
    const { GoogleGenAI: GenAIClass, Type } = await import('@google/genai');
    cachedClient = new GenAIClass({
      vertexai: env.GEMINI_USE_VERTEXAI,
      apiKey: env.GEMINI_API_KEY,
    });
    cachedTools = buildAiTools(Type);
  }
  return { client: cachedClient, tools: cachedTools };
}

function getVietnamTodayString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getVietnamWeekdayLabel(): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    weekday: 'long',
  }).format(new Date());
}

function parseAmenities(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object' && typeof item.label === 'string') return item.label.trim();
        return '';
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function validateStayDates(
  checkInStr: string,
  checkOutStr: string
): { valid: true; checkIn: Date; checkOut: Date; nightCount: number } | { valid: false; errorCode: string; message: string } {
  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!dateRegex.test(checkInStr) || !dateRegex.test(checkOutStr)) {
    return {
      valid: false,
      errorCode: 'INVALID_DATE_FORMAT',
      message: 'Ngày nhận và trả phòng phải có định dạng YYYY-MM-DD.',
    };
  }

  const todayVn = getVietnamTodayString();
  if (checkInStr < todayVn) {
    return {
      valid: false,
      errorCode: 'CHECKIN_IN_PAST',
      message: `Ngày nhận phòng (${checkInStr}) phải từ hôm nay (${todayVn}) trở đi.`,
    };
  }

  const checkIn = new Date(`${checkInStr}T00:00:00Z`);
  const checkOut = new Date(`${checkOutStr}T00:00:00Z`);
  if (Number.isNaN(checkIn.getTime()) || Number.isNaN(checkOut.getTime())) {
    return {
      valid: false,
      errorCode: 'INVALID_DATE',
      message: 'Ngày nhận hoặc ngày trả phòng không hợp lệ.',
    };
  }

  if (checkOut <= checkIn) {
    return {
      valid: false,
      errorCode: 'CHECKOUT_BEFORE_CHECKIN',
      message: 'Ngày trả phòng phải sau ngày nhận phòng ít nhất 1 đêm.',
    };
  }

  const nightCount = Math.ceil((checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60 * 24));
  if (nightCount > 30) {
    return {
      valid: false,
      errorCode: 'MAX_NIGHTS_EXCEEDED',
      message: 'Không thể đặt quá 30 đêm liên tiếp trong một đơn.',
    };
  }

  return { valid: true, checkIn, checkOut, nightCount };
}

function isVoucherInDateRange(startDate: Date, endDate: Date): boolean {
  const now = new Date();
  now.setHours(0, 0, 0, 0);

  const start = new Date(startDate);
  start.setHours(0, 0, 0, 0);

  const end = new Date(endDate);
  end.setHours(23, 59, 59, 999);

  return now >= start && now <= end;
}

/**
 * Đếm số phòng đang được giữ/đặt active trong khoảng ngày [checkIn, checkOut)
 * (tự động giải phóng các đơn giữ phòng hết hạn)
 */
async function getBookedRoomsMap(
  roomIds: string[],
  checkIn?: Date,
  checkOut?: Date
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (roomIds.length === 0) return result;

  if (roomIds.length === 1) {
    await Promise.all([
      cancelExpiredAwaitingConfirmationBookings({ roomId: roomIds[0] }),
      cancelNoShowCounterBookings({ roomId: roomIds[0] }),
    ]);
  } else {
    await Promise.all([
      cancelExpiredAwaitingConfirmationBookings(),
      cancelNoShowCounterBookings(),
    ]);
  }

  const holdThreshold = new Date(Date.now() - BOOKING_HOLD_TIME_MS);
  const dateFilter =
    checkIn && checkOut
      ? {
          checkInDate: { lt: checkOut },
          checkOutDate: { gt: checkIn },
        }
      : {
          checkOutDate: { gt: new Date() },
        };

  const bookedGroups = await prisma.booking.groupBy({
    by: ['roomId'],
    where: {
      roomId: { in: roomIds },
      ...dateFilter,
      OR: [
        { status: { in: ['PENDING', 'CONFIRMED', 'AWAITING_CONFIRMATION'] } },
        { status: 'AWAITING_PAYMENT', createdAt: { gt: holdThreshold } },
      ],
    },
    _sum: { roomsCount: true },
  });

  for (const g of bookedGroups) {
    result.set(g.roomId, g._sum.roomsCount || 0);
  }
  return result;
}

function toAiRoomCard(room: any, bookedCount: number): AiRoomCard {
  const availableRooms = Math.max(0, Number(room.quantity || 0) - bookedCount);
  const primaryImageUrl = room.images?.[0]?.url ?? null;

  return {
    id: room.id,
    name: room.name,
    type: room.type,
    location: room.location,
    pricePerNight: Number(room.pricePerNight),
    capacityAdults: Number(room.capacityAdults),
    capacityChildren: Number(room.capacityChildren),
    avgRating: Number(room.avgRating || 0),
    reviewCount: Number(room.reviewCount || 0),
    availableRooms,
    quantity: Number(room.quantity),
    allowedPaymentMethods: parseAllowedPaymentMethods(room.allowedPaymentMethods),
    primaryImageUrl,
    amenities: parseAmenities(room.amenities),
  };
}

/**
 * Tính báo giá chính xác khớp 100% logic bookings.controller.ts
 */
async function calculateQuoteForRoom(params: {
  room: any;
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  roomsCount: number;
  voucherCode?: string;
  userId?: string;
}): Promise<
  | {
      ok: true;
      pricePerNight: number;
      rawSubtotal: number;
      discountRate: number;
      discountAmount: number;
      discountLabel: string;
      voucherCode?: string;
      useWeekendDiscount: boolean;
      subtotal: number;
      taxRate: number;
      taxAmount: number;
      totalPrice: number;
    }
  | { ok: false; errorCode: string; message: string }
> {
  const { room, checkInDate, checkOutDate, nightCount, roomsCount, voucherCode, userId } = params;
  const pricePerNight = Number(room.pricePerNight);
  const rawSubtotal = pricePerNight * nightCount * roomsCount;

  let discountRate = 0;
  let finalVoucherCode: string | undefined;
  let discountLabel = 'Không áp dụng';
  const trimmedVoucher = typeof voucherCode === 'string' ? voucherCode.trim().toUpperCase() : '';
  const isWeekend = isWeekendBooking(checkInDate, checkOutDate);
  const useWeekendDiscount = isWeekend && !trimmedVoucher;

  if (useWeekendDiscount) {
    discountRate = WEEKEND_DISCOUNT_RATE;
    discountLabel = 'Ưu đãi cuối tuần (30%)';
  } else if (trimmedVoucher) {
    const voucher = await prisma.voucher.findUnique({ where: { code: trimmedVoucher } });
    if (!voucher || !voucher.isActive) {
      return {
        ok: false,
        errorCode: 'INVALID_VOUCHER',
        message: `Mã giảm giá "${trimmedVoucher}" không tồn tại hoặc đã ngừng áp dụng.`,
      };
    }
    if (!isVoucherInDateRange(voucher.startDate, voucher.endDate)) {
      return {
        ok: false,
        errorCode: 'VOUCHER_EXPIRED',
        message: `Mã giảm giá "${trimmedVoucher}" đã hết hạn hoặc chưa đến thời gian sử dụng.`,
      };
    }

    if (voucher.scope === 'TARGETED') {
      if (!userId) {
        return {
          ok: false,
          errorCode: 'VOUCHER_LOGIN_REQUIRED',
          message: `Mã "${trimmedVoucher}" là ưu đãi dành riêng cho hội viên. Vui lòng đăng nhập để kiểm tra quyền sử dụng.`,
        };
      }
      const assignment = await prisma.userVoucher.findUnique({
        where: { userId_voucherId: { userId, voucherId: voucher.id } },
      });
      if (!assignment) {
        return {
          ok: false,
          errorCode: 'VOUCHER_NOT_ASSIGNED',
          message: `Mã giảm giá "${trimmedVoucher}" không áp dụng cho tài khoản của bạn.`,
        };
      }
      if (assignment.status === 'USED') {
        return {
          ok: false,
          errorCode: 'VOUCHER_ALREADY_USED',
          message: `Bạn đã sử dụng mã giảm giá "${trimmedVoucher}" trước đó rồi.`,
        };
      }
    } else if (userId) {
      const usedPublicCount = await prisma.booking.count({
        where: { userId, voucherCode: voucher.code },
      });
      if (usedPublicCount >= voucher.maxUsesPerUser) {
        return {
          ok: false,
          errorCode: 'VOUCHER_ALREADY_USED',
          message: `Bạn đã dùng hết lượt áp dụng cho mã giảm giá "${trimmedVoucher}".`,
        };
      }
    }

    discountRate = Number(voucher.discount);
    if (!Number.isFinite(discountRate) || discountRate < 0) discountRate = 0;
    if (discountRate > 1) discountRate = 1;
    finalVoucherCode = voucher.code;
    discountLabel = `Voucher ${voucher.code} (${Math.round(discountRate * 100)}%)`;
  }

  const discountAmount = discountRate ? rawSubtotal * discountRate : 0;
  const subtotal = rawSubtotal - discountAmount;
  const taxAmount = subtotal * TAX_RATE;
  const totalPrice = subtotal + taxAmount;

  return {
    ok: true,
    pricePerNight,
    rawSubtotal,
    discountRate,
    discountAmount,
    discountLabel,
    voucherCode: finalVoucherCode,
    useWeekendDiscount,
    subtotal,
    taxRate: TAX_RATE,
    taxAmount,
    totalPrice,
  };
}

// ── Function Declarations cho Gemini ───────────────────────

function buildAiTools(Type: typeof GenAiType): FunctionDeclaration[] {
  return [
    {
      name: 'searchRooms',
      description:
        'Tìm kiếm danh sách phòng khách sạn đang hoạt động theo địa điểm, loại phòng (SINGLE/DOUBLE/SUITE/VIP), khoảng giá VND/đêm, số lượng khách, ngày nhận/trả phòng và phương thức thanh toán hỗ trợ (VIETQR, WALLET, CASH).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          location: { type: Type.STRING, description: 'Từ khóa địa điểm, ví dụ: Đà Nẵng, Hà Nội, Phú Quốc, TP.HCM' },
          type: { type: Type.STRING, description: 'Loại phòng: SINGLE, DOUBLE, SUITE hoặc VIP' },
          minPrice: { type: Type.NUMBER, description: 'Giá tối thiểu mỗi đêm (VND)' },
          maxPrice: { type: Type.NUMBER, description: 'Giá tối đa mỗi đêm (VND)' },
          guests: { type: Type.INTEGER, description: 'Tổng số khách dự kiến ở' },
          checkIn: { type: Type.STRING, description: 'Ngày nhận phòng định dạng YYYY-MM-DD (nếu khách có nêu)' },
          checkOut: { type: Type.STRING, description: 'Ngày trả phòng định dạng YYYY-MM-DD (nếu khách có nêu)' },
          paymentMethod: {
            type: Type.STRING,
            description: 'Lọc theo phương thức thanh toán phòng hỗ trợ: VIETQR, WALLET hoặc CASH (trả tại lễ tân)',
          },
        },
      },
    },
    {
      name: 'getRoomDetail',
      description:
        'Lấy thông tin chi tiết của một phòng cụ thể theo roomId (mô tả, tiện nghi, sức chứa, phương thức thanh toán cho phép, số phòng trống hiện tại và các đánh giá gần đây).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          roomId: { type: Type.STRING, description: 'UUID của phòng cần xem chi tiết' },
        },
        required: ['roomId'],
      },
    },
    {
      name: 'estimateBookingPrice',
      description:
        'Tính báo giá dự kiến chính xác (gồm số đêm, ưu đãi cuối tuần 30% hoặc mã voucher, thuế 10%, tổng tiền) cho một phòng và khoảng ngày cụ thể.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          roomId: { type: Type.STRING, description: 'UUID của phòng' },
          checkInDate: { type: Type.STRING, description: 'Ngày nhận phòng YYYY-MM-DD' },
          checkOutDate: { type: Type.STRING, description: 'Ngày trả phòng YYYY-MM-DD' },
          roomsCount: { type: Type.INTEGER, description: 'Số lượng phòng (mặc định 1, tối đa 5)' },
          voucherCode: { type: Type.STRING, description: 'Mã voucher nếu khách muốn áp dụng' },
        },
        required: ['roomId', 'checkInDate', 'checkOutDate'],
      },
    },
    {
      name: 'getMyVouchers',
      description:
        'Kiểm tra danh sách mã giảm giá (voucher) còn hạn mà tài khoản khách hàng đang đăng nhập có thể sử dụng.',
      parameters: {
        type: Type.OBJECT,
        properties: {},
      },
    },
    {
      name: 'prepareBookingDraft',
      description:
        'Kiểm tra tính khả dụng theo ngày, sức chứa khách và tạo Thẻ Xác Nhận Đặt Phòng để khách bấm đặt và chuyển sang trang thanh toán ngay trong chatbox. Chỉ gọi khi đã có đủ: roomId, checkInDate, checkOutDate và guestsCount.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          roomId: { type: Type.STRING, description: 'UUID phòng khách đã chọn' },
          checkInDate: { type: Type.STRING, description: 'Ngày nhận phòng YYYY-MM-DD' },
          checkOutDate: { type: Type.STRING, description: 'Ngày trả phòng YYYY-MM-DD' },
          guestsCount: { type: Type.INTEGER, description: 'Số lượng khách (1..20)' },
          roomsCount: { type: Type.INTEGER, description: 'Số lượng phòng (mặc định 1, tối đa 5)' },
          voucherCode: { type: Type.STRING, description: 'Mã giảm giá nếu khách muốn dùng' },
          specialRequest: { type: Type.STRING, description: 'Ghi chú / yêu cầu đặc biệt của khách (tối đa 500 ký tự)' },
        },
        required: ['roomId', 'checkInDate', 'checkOutDate', 'guestsCount'],
      },
    },
  ];
}

// ── Main Chat Orchestrator ─────────────────────────────────

export async function chatWithAiAssistant(params: {
  message: string;
  history: AiChatHistoryItem[];
  currentRoomId?: string;
  user?: { userId: string; email: string; role: string };
}): Promise<AiChatResult> {
  const { client, tools } = await getGenAiRuntime();

  let userName: string | null = null;
  if (params.user?.userId) {
    const dbUser = await prisma.user.findUnique({
      where: { id: params.user.userId },
      select: { name: true },
    });
    userName = dbUser?.name ?? null;
  }

  const todayVn = getVietnamTodayString();
  const weekdayVn = getVietnamWeekdayLabel();

  const systemInstruction = [
    'Bạn là Trợ lý Lễ tân 5 sao AI của hệ thống đặt phòng khách sạn cao cấp LuxStay.',
    `Hôm nay là ${weekdayVn}, ngày ${todayVn} (múi giờ Việt Nam UTC+7).`,
    userName
      ? `Khách hàng đang đăng nhập tên là "${userName}" (có thể kiểm tra voucher cá nhân và bấm đặt phòng ngay).`
      : 'Khách hàng hiện CHƯA đăng nhập (vẫn có thể tư vấn phòng, tính giá và chuẩn bị thẻ đặt phòng; hệ thống sẽ nhắc đăng nhập khi bấm thanh toán).',
    params.currentRoomId
      ? `Ngữ cảnh hiện tại: Khách hàng đang mở trang chi tiết của phòng có roomId="${params.currentRoomId}". Nếu khách hỏi về "phòng này" hoặc muốn đặt "phòng này", hãy gọi getRoomDetail hoặc dùng trực tiếp roomId="${params.currentRoomId}".`
      : '',
    '',
    'NGUYÊN TẮC BẮT BUỘC:',
    '1. Trả lời bằng tiếng Việt tự nhiên, lịch sự, súc tích và rõ ràng.',
    '2. KHÔNG BAO GIỜ bịa tên phòng, roomId, giá phòng, số phòng trống hay mã voucher. Luôn gọi các công cụ (tools) để lấy dữ liệu thật từ hệ thống.',
    '3. Khi người dùng chọn một phòng và muốn đặt phòng:',
    '   - Kiểm tra xem đã có đủ 4 thông tin bắt buộc chưa: (a) roomId, (b) checkInDate (YYYY-MM-DD), (c) checkOutDate (YYYY-MM-DD), (d) guestsCount (số khách). Số phòng (roomsCount) mặc định là 1 nếu khách không nhắc đến.',
    '   - Nếu còn thiếu bất kỳ thông tin nào (ví dụ thiếu ngày nhận/trả hoặc số khách), hãy hỏi lại NGẮN GỌN chỉ đúng phần còn thiếu.',
    '   - Ngay khi có đủ 4 thông tin, HÃY GỌI NGAY `prepareBookingDraft` để kiểm tra phòng trống thật, chốt giá và hiển thị Thẻ Đặt Phòng ngay trong khung chat.',
    '4. Không tự nhận là đơn đã được đặt hoặc đã thanh toán. Sau khi `prepareBookingDraft` thành công, nhắc khách kiểm tra thông tin trên thẻ bên dưới và bấm nút "Đặt phòng & Thanh toán ngay" để tạo đơn và chuyển sang trang thanh toán.',
    '5. Chính sách LuxStay cần nhớ chính xác: giữ phòng tối đa 10 phút khi chờ thanh toán; tự động giảm 30% cho kỳ lưu trú có đêm Thứ 7 hoặc Chủ Nhật (nếu không áp dụng voucher); thuế & phí dịch vụ 10%; phương thức thanh toán (VietQR, Ví LuxStay xác thực OTP, hoặc Trả tại lễ tân) tùy thuộc từng phòng có hỗ trợ hay không.',
    '6. Nếu khách đổi ý về ngày, số khách hoặc mã voucher, hãy gọi lại `prepareBookingDraft` hoặc `estimateBookingPrice` với thông tin mới.',
  ]
    .filter(Boolean)
    .join('\n');

  const recommendedRoomsMap = new Map<string, AiRoomCard>();
  let latestBookingDraft: AiBookingDraft | null = null;

  const executeToolCall = async (name: string, args: Record<string, any>): Promise<Record<string, any>> => {
    switch (name) {
      case 'searchRooms': {
        const where: any = { status: { not: 'MAINTENANCE' } };
        if (typeof args.type === 'string' && ['SINGLE', 'DOUBLE', 'SUITE', 'VIP'].includes(args.type.toUpperCase())) {
          where.type = args.type.toUpperCase();
        }
        if (typeof args.location === 'string' && args.location.trim()) {
          where.location = { contains: args.location.trim() };
        }
        const minPrice = Number(args.minPrice);
        const maxPrice = Number(args.maxPrice);
        if ((Number.isFinite(minPrice) && minPrice > 0) || (Number.isFinite(maxPrice) && maxPrice > 0)) {
          where.pricePerNight = {
            ...(Number.isFinite(minPrice) && minPrice > 0 ? { gte: minPrice } : {}),
            ...(Number.isFinite(maxPrice) && maxPrice > 0 ? { lte: maxPrice } : {}),
          };
        }

        let checkInDate: Date | undefined;
        let checkOutDate: Date | undefined;
        if (typeof args.checkIn === 'string' && typeof args.checkOut === 'string') {
          const check = validateStayDates(args.checkIn, args.checkOut);
          if (!check.valid) {
            return { ok: false, errorCode: check.errorCode, message: check.message };
          }
          checkInDate = check.checkIn;
          checkOutDate = check.checkOut;
        }

        const rawRooms = await prisma.room.findMany({
          where,
          orderBy: [{ avgRating: 'desc' }, { pricePerNight: 'asc' }],
          take: 25,
          include: {
            images: {
              orderBy: [{ isPrimary: 'desc' }, { order: 'asc' }],
              take: 1,
              select: { url: true },
            },
          },
        });

        const guestsNeeded = Number(args.guests);
        const desiredMethod =
          typeof args.paymentMethod === 'string' && args.paymentMethod.trim()
            ? args.paymentMethod.trim().toUpperCase()
            : null;

        const filtered = rawRooms.filter((r) => {
          if (Number.isFinite(guestsNeeded) && guestsNeeded > 0) {
            if (r.capacityAdults + r.capacityChildren < guestsNeeded) return false;
          }
          if (desiredMethod && ['VIETQR', 'WALLET', 'CASH'].includes(desiredMethod)) {
            if (!parseAllowedPaymentMethods(r.allowedPaymentMethods).includes(desiredMethod as RoomPaymentMethod)) {
              return false;
            }
          }
          return true;
        });

        const bookedMap = await getBookedRoomsMap(
          filtered.map((r) => r.id),
          checkInDate,
          checkOutDate
        );

        let cards = filtered.map((r) => toAiRoomCard(r, bookedMap.get(r.id) || 0));
        if (checkInDate && checkOutDate) {
          cards = cards.filter((c) => c.availableRooms > 0);
        }

        const topCards = cards.slice(0, 6);
        for (const c of topCards) {
          recommendedRoomsMap.set(c.id, c);
        }

        return {
          ok: true,
          totalFound: topCards.length,
          rooms: topCards,
        };
      }

      case 'getRoomDetail': {
        const roomId = typeof args.roomId === 'string' ? args.roomId.trim() : '';
        if (!roomId) {
          return { ok: false, message: 'Thiếu roomId.' };
        }
        const room = await prisma.room.findUnique({
          where: { id: roomId },
          include: {
            images: { orderBy: [{ isPrimary: 'desc' }, { order: 'asc' }], take: 3 },
            reviews: {
              orderBy: { createdAt: 'desc' },
              take: 3,
              include: { user: { select: { name: true } } },
            },
          },
        });
        if (!room) {
          return { ok: false, message: 'Không tìm thấy phòng này trong hệ thống.' };
        }

        const bookedMap = await getBookedRoomsMap([room.id]);
        const card = toAiRoomCard(room, bookedMap.get(room.id) || 0);
        if (room.status !== 'MAINTENANCE') {
          recommendedRoomsMap.set(card.id, card);
        }

        return {
          ok: true,
          room: {
            ...card,
            status: room.status,
            description: room.description,
            recentReviews: room.reviews.map((rv) => ({
              author: rv.user.name,
              rating: rv.rating,
              comment: rv.comment,
            })),
          },
        };
      }

      case 'estimateBookingPrice': {
        const roomId = typeof args.roomId === 'string' ? args.roomId.trim() : '';
        const checkInStr = typeof args.checkInDate === 'string' ? args.checkInDate.trim() : '';
        const checkOutStr = typeof args.checkOutDate === 'string' ? args.checkOutDate.trim() : '';
        const roomsCount = Math.min(5, Math.max(1, Number(args.roomsCount) || 1));

        const dateCheck = validateStayDates(checkInStr, checkOutStr);
        if (!dateCheck.valid) {
          return { ok: false, errorCode: dateCheck.errorCode, message: dateCheck.message };
        }

        const room = await prisma.room.findUnique({ where: { id: roomId } });
        if (!room || room.status === 'MAINTENANCE') {
          return { ok: false, message: 'Phòng không tồn tại hoặc đang bảo trì.' };
        }

        const quote = await calculateQuoteForRoom({
          room,
          checkInDate: checkInStr,
          checkOutDate: checkOutStr,
          nightCount: dateCheck.nightCount,
          roomsCount,
          voucherCode: typeof args.voucherCode === 'string' ? args.voucherCode : undefined,
          userId: params.user?.userId,
        });
        if (!quote.ok) return quote;

        return {
          ...quote,
          roomName: room.name,
          checkInDate: checkInStr,
          checkOutDate: checkOutStr,
          nightCount: dateCheck.nightCount,
          roomsCount,
        };
      }

      case 'getMyVouchers': {
        if (!params.user?.userId) {
          return {
            ok: false,
            loggedIn: false,
            message: 'Khách hàng chưa đăng nhập nên không xem được danh sách voucher cá nhân.',
          };
        }

        const userId = params.user.userId;
        const [assignedRows, publicVouchers, usedPublicGroups] = await Promise.all([
          prisma.userVoucher.findMany({
            where: { userId, status: 'ASSIGNED', voucher: { isActive: true } },
            include: { voucher: true },
            orderBy: { assignedAt: 'desc' },
          }),
          prisma.voucher.findMany({
            where: { scope: 'PUBLIC', isActive: true },
            orderBy: { createdAt: 'desc' },
          }),
          prisma.booking.groupBy({
            by: ['voucherCode'],
            where: { userId, voucherCode: { not: null } },
            _count: { id: true },
          }),
        ]);

        const usedMap = new Map(usedPublicGroups.map((g) => [g.voucherCode as string, g._count.id]));

        const targeted = assignedRows
          .filter((r) => isVoucherInDateRange(r.voucher.startDate, r.voucher.endDate))
          .map((r) => ({
            code: r.voucher.code,
            description: r.voucher.description,
            discountPercent: Math.round(Number(r.voucher.discount) * 100),
            scope: r.voucher.scope,
            endDate: r.voucher.endDate.toISOString().slice(0, 10),
          }));

        const targetedCodes = new Set(targeted.map((v) => v.code));
        const pub = publicVouchers
          .filter((v) => {
            if (targetedCodes.has(v.code)) return false;
            if (!isVoucherInDateRange(v.startDate, v.endDate)) return false;
            return (usedMap.get(v.code) || 0) < v.maxUsesPerUser;
          })
          .map((v) => ({
            code: v.code,
            description: v.description,
            discountPercent: Math.round(Number(v.discount) * 100),
            scope: v.scope,
            endDate: v.endDate.toISOString().slice(0, 10),
          }));

        const all = [...targeted, ...pub];
        return {
          ok: true,
          loggedIn: true,
          total: all.length,
          vouchers: all,
        };
      }

      case 'prepareBookingDraft': {
        const roomId = typeof args.roomId === 'string' ? args.roomId.trim() : '';
        const checkInStr = typeof args.checkInDate === 'string' ? args.checkInDate.trim() : '';
        const checkOutStr = typeof args.checkOutDate === 'string' ? args.checkOutDate.trim() : '';
        const guestsCount = Number(args.guestsCount);
        const roomsCount = args.roomsCount === undefined ? 1 : Number(args.roomsCount);
        const specialRequest =
          typeof args.specialRequest === 'string' && args.specialRequest.trim()
            ? args.specialRequest.trim().slice(0, 500)
            : undefined;

        if (!roomId) {
          return { ok: false, errorCode: 'MISSING_ROOM', message: 'Thiếu thông tin phòng cần đặt.' };
        }

        const dateCheck = validateStayDates(checkInStr, checkOutStr);
        if (!dateCheck.valid) {
          return { ok: false, errorCode: dateCheck.errorCode, message: dateCheck.message };
        }

        if (!Number.isInteger(guestsCount) || guestsCount < 1 || guestsCount > 20) {
          return {
            ok: false,
            errorCode: 'INVALID_GUESTS',
            message: 'Số lượng khách phải là số nguyên từ 1 đến 20.',
          };
        }

        if (!Number.isInteger(roomsCount) || roomsCount < 1 || roomsCount > 5) {
          return {
            ok: false,
            errorCode: 'INVALID_ROOMS_COUNT',
            message: 'Số lượng phòng phải là số nguyên từ 1 đến 5.',
          };
        }

        const room = await prisma.room.findUnique({
          where: { id: roomId },
          include: {
            images: {
              orderBy: [{ isPrimary: 'desc' }, { order: 'asc' }],
              take: 1,
              select: { url: true },
            },
          },
        });

        if (!room) {
          return { ok: false, errorCode: 'ROOM_NOT_FOUND', message: 'Không tìm thấy phòng đã chọn.' };
        }
        if (room.status === 'MAINTENANCE') {
          return {
            ok: false,
            errorCode: 'ROOM_MAINTENANCE',
            message: `Phòng "${room.name}" hiện đang bảo trì, vui lòng chọn phòng khác.`,
          };
        }

        const maxGuests = (room.capacityAdults + room.capacityChildren) * roomsCount;
        if (maxGuests > 0 && guestsCount > maxGuests) {
          return {
            ok: false,
            errorCode: 'EXCEEDS_CAPACITY',
            message: `Sức chứa tối đa của ${roomsCount} phòng "${room.name}" là ${maxGuests} khách (${room.capacityAdults} người lớn + ${room.capacityChildren} trẻ em/phòng), không đủ cho ${guestsCount} khách.`,
          };
        }

        const bookedMap = await getBookedRoomsMap([room.id], dateCheck.checkIn, dateCheck.checkOut);
        const booked = bookedMap.get(room.id) || 0;
        const availableRooms = Math.max(0, room.quantity - booked);

        if (roomsCount > availableRooms) {
          return {
            ok: false,
            errorCode: availableRooms <= 0 ? 'ROOM_SOLD_OUT' : 'INSUFFICIENT_ROOMS',
            message:
              availableRooms <= 0
                ? `Phòng "${room.name}" đã hết chỗ trong khoảng ${checkInStr} đến ${checkOutStr}.`
                : `Phòng "${room.name}" chỉ còn ${availableRooms} phòng trống từ ${checkInStr} đến ${checkOutStr} (bạn yêu cầu ${roomsCount} phòng).`,
          };
        }

        const quote = await calculateQuoteForRoom({
          room,
          checkInDate: checkInStr,
          checkOutDate: checkOutStr,
          nightCount: dateCheck.nightCount,
          roomsCount,
          voucherCode: typeof args.voucherCode === 'string' ? args.voucherCode : undefined,
          userId: params.user?.userId,
        });
        if (!quote.ok) return quote;

        const draft: AiBookingDraft = {
          roomId: room.id,
          roomName: room.name,
          roomType: room.type,
          location: room.location,
          primaryImageUrl: room.images[0]?.url ?? null,
          checkInDate: checkInStr,
          checkOutDate: checkOutStr,
          nightCount: dateCheck.nightCount,
          guestsCount,
          roomsCount,
          specialRequest,
          pricePerNight: quote.pricePerNight,
          rawSubtotal: quote.rawSubtotal,
          discountRate: quote.discountRate,
          discountAmount: quote.discountAmount,
          discountLabel: quote.discountLabel,
          voucherCode: quote.voucherCode,
          useWeekendDiscount: quote.useWeekendDiscount,
          subtotal: quote.subtotal,
          taxRate: quote.taxRate,
          taxAmount: quote.taxAmount,
          totalPrice: quote.totalPrice,
          allowedPaymentMethods: parseAllowedPaymentMethods(room.allowedPaymentMethods),
          requiresLogin: !params.user?.userId,
        };

        latestBookingDraft = draft;
        recommendedRoomsMap.set(room.id, toAiRoomCard(room, booked));

        return { ok: true, bookingDraft: draft };
      }

      default:
        return { ok: false, message: `Công cụ "${name}" không được hỗ trợ.` };
    }
  };

  // Xây dựng mảng contents từ lịch sử + tin nhắn mới
  const contents: Content[] = [
    ...params.history.map((item) => ({
      role: item.role,
      parts: [{ text: item.content }],
    })),
    {
      role: 'user',
      parts: [{ text: params.message }],
    },
  ];

  let finalReply = '';

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const response = await generateContentWithRetry(client, {
      model: env.GEMINI_MODEL,
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: tools }],
        temperature: 0.4,
      },
    });

    const functionCalls = response.functionCalls;
    if (!functionCalls || functionCalls.length === 0) {
      finalReply = (response.text || '').trim();
      break;
    }

    // Lưu lại model turn gốc (giữ nguyên thoughtSignature nếu có)
    const candidateContent = response.candidates?.[0]?.content;
    if (candidateContent) {
      contents.push(candidateContent);
    } else {
      contents.push({
        role: 'model',
        parts: functionCalls.map((fc) => ({ functionCall: fc })),
      });
    }

    // Thực thi tất cả function call trong lượt này
    const functionResponseParts: Part[] = [];
    for (const fc of functionCalls) {
      const fnName = fc.name || '';
      const fnArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, any>;
      let fnResult: Record<string, any>;
      try {
        fnResult = await executeToolCall(fnName, fnArgs);
      } catch (err) {
        console.error(`[AI Tool Error] ${fnName}:`, err);
        fnResult = { ok: false, message: 'Không thể truy vấn dữ liệu lúc này.' };
      }

      functionResponseParts.push({
        functionResponse: {
          id: fc.id,
          name: fnName,
          response: fnResult,
        },
      });
    }

    contents.push({
      role: 'user',
      parts: functionResponseParts,
    });
  }

  const draftSnapshot = latestBookingDraft as AiBookingDraft | null;

  // Fallback nếu model dừng sau vòng tool call cuối mà chưa kịp sinh text
  if (!finalReply) {
    if (draftSnapshot) {
      finalReply = `Mình đã kiểm tra phòng "${draftSnapshot.roomName}" từ ${draftSnapshot.checkInDate} đến ${draftSnapshot.checkOutDate} cho ${draftSnapshot.guestsCount} khách. Bạn kiểm tra thông tin và bấm "Đặt phòng & Thanh toán ngay" bên dưới nhé.`;
    } else if (recommendedRoomsMap.size > 0) {
      finalReply = 'Dưới đây là các phòng phù hợp từ hệ thống LuxStay. Bạn có thể bấm "Chọn phòng này" trên thẻ để mình hỗ trợ đặt ngay nhé.';
    } else {
      finalReply = 'Xin lỗi, mình chưa thể xử lý yêu cầu này ngay lúc này. Bạn vui lòng mô tả lại nhu cầu phòng hoặc khoảng ngày lưu trú giúp mình nhé.';
    }
  }

  // Nếu đã chốt thẻ bookingDraft, tránh làm rối khung chat bằng danh sách nhiều thẻ phòng cũ
  const recommendedRooms = draftSnapshot
    ? []
    : Array.from(recommendedRoomsMap.values()).slice(0, 4);

  const suggestedReplies = draftSnapshot
    ? ['Áp dụng mã giảm giá', 'Đổi ngày nhận/trả phòng', 'Tìm phòng khác']
    : recommendedRooms.length > 0
    ? ['Phòng nào cho trả tại lễ tân?', 'Kiểm tra phòng trống cuối tuần này', 'Xem voucher của tôi']
    : ['Phòng dưới 2 triệu', 'Phòng cho trả tại lễ tân', 'Tư vấn phòng 2 người cuối tuần này'];

  return {
    reply: finalReply,
    recommendedRooms,
    bookingDraft: draftSnapshot,
    suggestedReplies,
  };
}
