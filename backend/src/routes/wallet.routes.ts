import { Router } from 'express';
import { getMyWallet } from '../controllers/wallet.controller';
import { authenticate } from '../middlewares/auth.middleware';

const router = Router();

router.use(authenticate);

// Lấy số dư và lịch sử giao dịch Ví LuxStay
router.get('/', getMyWallet);

export default router;
