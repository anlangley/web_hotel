import { Router } from 'express';
import {
  createVietQRPaymentRequest,
  confirmPayment,
  getPaymentStatus,
  requestWalletPaymentOtp,
  payWithWallet,
} from '../controllers/payment.controller';
import { authenticate } from '../middlewares/auth.middleware';

const router = Router();

// ── VietQR Payment ──────────────────────────────
// Tạo lệnh thanh toán (cần auth)
router.post('/vietqr/create', authenticate, createVietQRPaymentRequest);

// Xác nhận đã thanh toán (cần auth)
router.post('/confirm', authenticate, confirmPayment);

// Gửi OTP qua email trước khi thanh toán bằng Ví LuxStay
router.post('/wallet/request-otp', authenticate, requestWalletPaymentOtp);

// Xác thực OTP và thanh toán ngay bằng Ví LuxStay (cần auth)
router.post('/wallet/pay', authenticate, payWithWallet);

// Kiểm tra trạng thái thanh toán
router.get('/status/:bookingId', authenticate, getPaymentStatus);

export default router;
