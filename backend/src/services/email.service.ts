import nodemailer from 'nodemailer';
import { env } from '../config/env';

// ══════════════════════════════════════════════
// EMAIL SERVICE — Nodemailer
// ══════════════════════════════════════════════

function escapeHtml(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const transporter = nodemailer.createTransport({
  host: env.EMAIL_HOST,
  port: env.EMAIL_PORT,
  secure: env.EMAIL_SECURE,
  auth: {
    user: env.EMAIL_USER,
    pass: env.EMAIL_PASS,
  },
});

// Verify connection on startup (non-blocking)
transporter.verify((error) => {
  if (error) {
    console.error('❌ Email service error:', error.message);
  } else {
    console.log('✅ Email service ready');
  }
});

// ─── HTML Email Templates ──────────────────────

const baseTemplate = (content: string) => `
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>LuxStay Hotel</title>
  <style>
    body { font-family: 'Segoe UI', Arial, sans-serif; background: #f4f6fb; margin: 0; padding: 0; }
    .wrapper { max-width: 600px; margin: 40px auto; background: #fff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.08); }
    .header { background: linear-gradient(135deg, #1B1F3B 0%, #2D3561 100%); padding: 32px 40px; text-align: center; }
    .logo { font-size: 28px; font-weight: 800; color: #F59E0B; letter-spacing: 2px; }
    .logo-sub { font-size: 12px; color: rgba(255,255,255,0.6); letter-spacing: 1px; margin-top: 4px; }
    .body { padding: 40px; }
    .title { font-size: 22px; font-weight: 700; color: #1B1F3B; margin-bottom: 12px; }
    .text { font-size: 15px; color: #6B7280; line-height: 1.6; margin-bottom: 20px; }
    .btn { display: inline-block; background: linear-gradient(135deg, #F59E0B, #D97706); color: #fff; padding: 14px 32px; border-radius: 8px; font-weight: 700; font-size: 15px; text-decoration: none; margin: 20px 0; }
    .code-box { background: #F3F4F6; border-radius: 8px; padding: 20px; text-align: center; margin: 20px 0; }
    .code { font-size: 32px; font-weight: 800; letter-spacing: 8px; color: #1B1F3B; }
    .footer { background: #F9FAFB; padding: 24px 40px; text-align: center; font-size: 13px; color: #9CA3AF; border-top: 1px solid #E5E7EB; }
    .highlight { color: #1B1F3B; font-weight: 600; }
    .warning { font-size: 13px; color: #9CA3AF; }
  </style>
</head>
<body>
  <div class="wrapper">
    <div class="header">
      <div class="logo">✦ LuxStay</div>
      <div class="logo-sub">KHÁCH SẠN SANG TRỌNG</div>
    </div>
    <div class="body">${content}</div>
    <div class="footer">
      <p>© 2026 LuxStay Hotel. Mọi quyền được bảo lưu.</p>
      <p>Bạn nhận được email này vì đã đăng ký tài khoản tại LuxStay.</p>
    </div>
  </div>
</body>
</html>
`;

// ─── Send Functions ────────────────────────────

/**
 * Gửi email xác thực tài khoản
 */
export async function sendVerificationEmail(
  to: string,
  name: string,
  verifyUrl: string
): Promise<void> {
  const safeName = escapeHtml(name);
  const html = baseTemplate(`
    <p class="title">Xác thực tài khoản của bạn 📧</p>
    <p class="text">Xin chào <span class="highlight">${safeName}</span>,</p>
    <p class="text">Chào mừng bạn đến với <strong>LuxStay Hotel</strong>! Vui lòng nhấn vào nút bên dưới để xác thực địa chỉ email và kích hoạt tài khoản của bạn.</p>
    <div style="text-align: center;">
      <a href="${escapeHtml(verifyUrl)}" class="btn">✓ Xác Thực Email Ngay</a>
    </div>
    <p class="warning">⏰ Link xác thực sẽ hết hạn sau <strong>24 giờ</strong>.</p>
    <p class="warning">Nếu bạn không đăng ký tài khoản này, vui lòng bỏ qua email này.</p>
  `);

  await transporter.sendMail({
    from: env.EMAIL_FROM,
    to,
    subject: '✦ LuxStay — Xác thực tài khoản của bạn',
    html,
  });
}

/**
 * Gửi email đặt lại mật khẩu
 */
export async function sendPasswordResetEmail(
  to: string,
  name: string,
  token: string
): Promise<void> {
  const html = baseTemplate(`
    <p class="title">Đặt lại mật khẩu 🔐</p>
    <p class="text">Xin chào <span class="highlight">${escapeHtml(name)}</span>,</p>
    <p class="text">Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn. Vui lòng sử dụng mã xác thực bên dưới để hoàn tất quá trình:</p>
    <div class="code-box">
      <div style="font-size: 13px; color: #6B7280; margin-bottom: 8px;">MÃ XÁC THỰC</div>
      <div class="code">${escapeHtml(token)}</div>
    </div>
    <p class="text">Nhập mã này vào ứng dụng để đặt lại mật khẩu của bạn.</p>
    <p class="warning">⏰ Mã xác thực sẽ hết hạn sau <strong>15 phút</strong>.</p>
    <p class="warning">Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn sẽ không thay đổi.</p>
  `);

  await transporter.sendMail({
    from: env.EMAIL_FROM,
    to,
    subject: '✦ LuxStay — Yêu cầu đặt lại mật khẩu',
    html,
  });
}

/**
 * Gửi email xác nhận đặt phòng thành công
 */
export async function sendBookingConfirmationEmail(
  to: string,
  name: string,
  booking: {
    id: string;
    roomName: string;
    checkIn: string;
    checkOut: string;
    totalPrice: string;
    guests: number;
  }
): Promise<void> {
  const shortCode = escapeHtml(booking.id.slice(0, 8).toUpperCase());
  const html = baseTemplate(`
    <p class="title">Đặt phòng thành công! 🎉</p>
    <p class="text">Xin chào <span class="highlight">${escapeHtml(name)}</span>,</p>
    <p class="text">Đặt phòng của bạn đã được xác nhận. Dưới đây là thông tin chi tiết:</p>
    <div class="code-box">
      <div style="font-size: 13px; color: #6B7280; margin-bottom: 8px;">MÃ ĐẶT PHÒNG</div>
      <div class="code">#${shortCode}</div>
    </div>
    <table style="width:100%; border-collapse:collapse; margin-top: 16px;">
      <tr><td style="padding: 10px 0; color: #6B7280; width: 50%;">Phòng</td><td style="font-weight:600; color: #1B1F3B;">${escapeHtml(booking.roomName)}</td></tr>
      <tr><td style="padding: 10px 0; color: #6B7280; border-top:1px solid #F3F4F6;">Nhận phòng</td><td style="font-weight:600; color: #1B1F3B; border-top:1px solid #F3F4F6;">${escapeHtml(booking.checkIn)} (14:00)</td></tr>
      <tr><td style="padding: 10px 0; color: #6B7280; border-top:1px solid #F3F4F6;">Trả phòng</td><td style="font-weight:600; color: #1B1F3B; border-top:1px solid #F3F4F6;">${escapeHtml(booking.checkOut)} (12:00)</td></tr>
      <tr><td style="padding: 10px 0; color: #6B7280; border-top:1px solid #F3F4F6;">Số khách</td><td style="font-weight:600; color: #1B1F3B; border-top:1px solid #F3F4F6;">${escapeHtml(booking.guests)} người</td></tr>
      <tr><td style="padding: 10px 0; color: #6B7280; border-top:1px solid #F3F4F6; font-weight:700;">Tổng thanh toán</td><td style="color: #F59E0B; font-weight:800; font-size: 18px; border-top:1px solid #F3F4F6;">${escapeHtml(booking.totalPrice)}đ</td></tr>
    </table>
    <p class="text" style="margin-top: 24px;">Cảm ơn bạn đã tin tưởng lựa chọn LuxStay! Chúc bạn có kỳ nghỉ tuyệt vời 🏨</p>
  `);

  await transporter.sendMail({
    from: env.EMAIL_FROM,
    to,
    subject: `✦ LuxStay — Xác nhận đặt phòng #${shortCode}`,
    html,
  });
}

/**
 * Gửi email thông báo đơn VietQR tự hủy do quá hạn Admin duyệt & đã tạo yêu cầu hoàn tiền
 */
export async function sendAdminTimeoutRefundEmail(
  to: string,
  name: string,
  info: {
    bookingId: string;
    roomName: string;
    amount: string;
    timeoutMinutes: number;
  }
): Promise<void> {
  const shortCode = escapeHtml(info.bookingId.slice(0, 8).toUpperCase());
  const html = baseTemplate(`
    <p class="title">Đơn đặt phòng đã hủy & chuyển sang hoàn tiền</p>
    <p class="text">Xin chào <span class="highlight">${escapeHtml(name)}</span>,</p>
    <p class="text">
      Đơn đặt phòng <strong>#${shortCode}</strong> (${escapeHtml(info.roomName)}) thanh toán qua VietQR đã quá thời gian chờ xác nhận (${escapeHtml(info.timeoutMinutes)} phút) nên hệ thống đã tự động hủy đơn để giải phóng phòng.
    </p>
    <div class="code-box">
      <div style="font-size: 13px; color: #6B7280; margin-bottom: 6px;">SỐ TIỀN YÊU CẦU HOÀN VỀ VÍ LUXSTAY</div>
      <div class="code" style="font-size: 26px; letter-spacing: 1px;">${escapeHtml(info.amount)}đ</div>
    </div>
    <p class="text">
      Yêu cầu hoàn tiền đã được gửi tự động tới Quản trị viên. Bạn có thể vào mục <strong>Tra cứu đặt phòng</strong> trên website để theo dõi trạng thái hoặc tải lên ảnh biên lai chuyển khoản để Admin đối soát nhanh hơn.
    </p>
  `);

  await transporter.sendMail({
    from: env.EMAIL_FROM,
    to,
    subject: `✦ LuxStay — Thông báo hủy đơn & hoàn tiền #${shortCode}`,
    html,
  });
}

/**
 * Gửi email thông báo kết quả xử lý hoàn tiền về Ví LuxStay
 */
export async function sendRefundResultEmail(
  to: string,
  name: string,
  info: {
    bookingId: string;
    roomName: string;
    amount: string;
    status: 'REFUNDED' | 'REJECTED';
    adminNote?: string | null;
    newBalance?: string;
  }
): Promise<void> {
  const shortCode = escapeHtml(info.bookingId.slice(0, 8).toUpperCase());
  const isRefunded = info.status === 'REFUNDED';
  const safeName = escapeHtml(name);
  const safeRoomName = escapeHtml(info.roomName);
  const safeAmount = escapeHtml(info.amount);
  const safeAdminNote = info.adminNote ? escapeHtml(info.adminNote) : '';
  const safeNewBalance = info.newBalance ? escapeHtml(info.newBalance) : '';

  const html = baseTemplate(
    isRefunded
      ? `
    <p class="title">Hoàn tiền về Ví LuxStay thành công! 💰</p>
    <p class="text">Xin chào <span class="highlight">${safeName}</span>,</p>
    <p class="text">
      Quản trị viên đã xác nhận giao dịch và hoàn tiền cho đơn đặt phòng <strong>#${shortCode}</strong> (${safeRoomName}) vào <strong>Ví LuxStay</strong> của bạn.
    </p>
    <div class="code-box">
      <div style="font-size: 13px; color: #6B7280; margin-bottom: 6px;">SỐ TIỀN ĐÃ HOÀN</div>
      <div class="code" style="font-size: 26px; letter-spacing: 1px; color: #059669;">+${safeAmount}đ</div>
      ${safeNewBalance ? `<div style="font-size: 14px; color: #4B5563; margin-top: 8px;">Số dư ví hiện tại: <strong>${safeNewBalance}đ</strong></div>` : ''}
    </div>
    ${safeAdminNote ? `<p class="text">Ghi chú từ Quản trị viên: <em>${safeAdminNote}</em></p>` : ''}
    <p class="text">Bạn có thể dùng số dư Ví LuxStay để thanh toán ngay cho lần đặt phòng tiếp theo.</p>
  `
      : `
    <p class="title">Yêu cầu hoàn tiền chưa được duyệt</p>
    <p class="text">Xin chào <span class="highlight">${safeName}</span>,</p>
    <p class="text">
      Yêu cầu hoàn tiền cho đơn đặt phòng <strong>#${shortCode}</strong> (${safeRoomName}) đã bị từ chối sau khi đối soát.
    </p>
    ${safeAdminNote ? `<div class="code-box" style="text-align:left;"><div style="font-size:12px;color:#6B7280;margin-bottom:4px;">LÝ DO TỪ QUẢN TRỊ VIÊN</div><div style="font-size:15px;color:#DC2626;font-weight:600;">${safeAdminNote}</div></div>` : ''}
    <p class="text">Nếu có nhầm lẫn, bạn có thể vào mục <strong>Tra cứu đặt phòng</strong> để bổ sung ảnh biên lai chuyển khoản và gửi lại yêu cầu.</p>
  `
  );

  await transporter.sendMail({
    from: env.EMAIL_FROM,
    to,
    subject: isRefunded
      ? `✦ LuxStay — Hoàn tiền thành công đơn #${shortCode}`
      : `✦ LuxStay — Kết quả yêu cầu hoàn tiền #${shortCode}`,
    html,
  });
}

/**
 * Gửi email OTP xác nhận thanh toán bằng Ví LuxStay
 */
export async function sendWalletPaymentOtpEmail(
  to: string,
  name: string,
  info: {
    bookingId: string;
    roomName: string;
    amount: string;
    otp: string;
    expiresMinutes: number;
  }
): Promise<void> {
  const shortCode = escapeHtml(info.bookingId.slice(0, 8).toUpperCase());
  const html = baseTemplate(`
    <p class="title">Mã OTP xác nhận thanh toán Ví LuxStay 🔐</p>
    <p class="text">Xin chào <span class="highlight">${escapeHtml(name)}</span>,</p>
    <p class="text">
      Bạn vừa yêu cầu thanh toán đơn đặt phòng <strong>#${shortCode}</strong> (${escapeHtml(info.roomName)}) với số tiền <strong>${escapeHtml(info.amount)}đ</strong> bằng số dư <strong>Ví LuxStay</strong>.
    </p>
    <div class="code-box">
      <div style="font-size: 13px; color: #6B7280; margin-bottom: 8px;">MÃ XÁC NHẬN THANH TOÁN (OTP)</div>
      <div class="code">${escapeHtml(info.otp)}</div>
    </div>
    <p class="warning">⏰ Mã OTP có hiệu lực trong <strong>${info.expiresMinutes} phút</strong> và chỉ sử dụng 1 lần.</p>
    <p class="warning">Tuyệt đối không chia sẻ mã này cho bất kỳ ai. Nếu bạn không thực hiện giao dịch này, vui lòng bỏ qua email và đổi mật khẩu ngay.</p>
  `);

  await transporter.sendMail({
    from: env.EMAIL_FROM,
    to,
    subject: `✦ LuxStay — Mã OTP thanh toán đơn #${shortCode}`,
    html,
  });
}
