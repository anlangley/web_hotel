import { Router } from 'express';
import { z } from 'zod';
import {
  createOrUpdateRefundRequest,
  getAllRefundRequests,
  getMyRefundRequests,
  processRefundRequest,
} from '../controllers/refunds.controller';
import { authenticate, requireAdmin } from '../middlewares/auth.middleware';
import { validate } from '../middlewares/validation.middleware';
import {
  createRefundRequestSchema,
  processRefundSchema,
  refundQuerySchema,
} from '../validators/refunds.validator';

const router = Router();

router.use(authenticate);

// Khách hàng gửi / bổ sung ảnh biên lai hoàn tiền
router.post(
  '/',
  validate(z.object({ body: createRefundRequestSchema })),
  createOrUpdateRefundRequest
);

// Khách hàng xem danh sách yêu cầu hoàn tiền của mình
router.get('/my-refunds', getMyRefundRequests);

// Admin xem danh sách yêu cầu hoàn tiền
router.get(
  '/',
  requireAdmin,
  validate(z.object({ query: refundQuerySchema })),
  getAllRefundRequests
);

// Admin duyệt hoàn tiền về ví hoặc từ chối
router.put(
  '/:id/process',
  requireAdmin,
  validate(z.object({ body: processRefundSchema })),
  processRefundRequest
);

export default router;
