import { Router } from 'express';
import {
  applyVoucher,
  assignVoucherToUsers,
  createVoucher,
  deleteVoucher,
  getAllVouchers,
  getMyVouchers,
  previewVoucherAudience,
  updateVoucher,
} from '../controllers/vouchers.controller';
import { authenticate, requireAdmin } from '../middlewares/auth.middleware';

const router = Router();

// ── KHÁCH HÀNG / USER ENDPOINTS ──────────────────
router.get('/my-vouchers', authenticate, getMyVouchers);
router.post('/apply', authenticate, applyVoucher);

// ── QUẢN TRỊ VIÊN / ADMIN ENDPOINTS ──────────────
router.use(authenticate, requireAdmin);

router.post('/preview-audience', previewVoucherAudience);
router.post('/:id/assign', assignVoucherToUsers);
router.post('/', createVoucher);
router.get('/', getAllVouchers);
router.put('/:id', updateVoucher);
router.delete('/:id', deleteVoucher);

export default router;
