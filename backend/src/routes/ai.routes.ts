import { Router } from 'express';
import { chatWithAi } from '../controllers/ai.controller';
import { optionalAuthenticate } from '../middlewares/auth.middleware';

const router = Router();

router.post('/chat', optionalAuthenticate, chatWithAi);

export default router;
