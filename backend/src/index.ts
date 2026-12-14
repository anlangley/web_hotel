import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'path';
import './config/env'; // Load và validate ENV trước tất cả
import { env } from './config/env';
import prisma from './lib/prisma';
import { errorHandler } from './middlewares/validation.middleware';

// ── Import Routes ──────────────────────────────
import adminRoutes from './routes/admin.routes';
import authRoutes from './routes/auth.routes';
import bookingRoutes from './routes/bookings.routes';
import paymentRoutes from './routes/payment.routes';
import reviewRoutes from './routes/reviews.routes';
import roomsRoutes from './routes/rooms.routes';
import uploadRoutes from './routes/upload.routes';
import favoritesRoutes from './routes/favorites.routes';
import notificationRoutes from './routes/notifications.routes';
import vouchersRoutes from './routes/vouchers.routes';
import walletRoutes from './routes/wallet.routes';
import refundsRoutes from './routes/refunds.routes';
import aiRoutes from './routes/ai.routes';
import { initJobs } from './jobs/booking.jobs';

// ══════════════════════════════════════════════
// EXPRESS APP SETUP
// ══════════════════════════════════════════════

const app = express();

// ─── Security Headers ─────────────────────────
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);

// ─── CORS ─────────────────────────────────────
app.use(
  cors({
    origin: [
      env.FRONTEND_URL,
      'http://localhost:5173', // Vite dev
      'http://localhost:5174', // Vite dev (cổng dự phòng)
      'http://localhost:4173', // Vite preview
    ],
    credentials: true,
  })
);

// ─── Rate Limiting ────────────────────────────
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 phút
  max: env.NODE_ENV === 'development' ? 5000 : 100,
  message: { success: false, message: 'Quá nhiều request, vui lòng thử lại sau.' },
});
app.use('/api/', limiter);

// Giới hạn cho auth endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'development' ? 1000 : 10,
  message: { success: false, message: 'Quá nhiều lần thử, vui lòng đợi 15 phút.' },
});
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);
app.use('/api/auth/resend-verification', authLimiter);
app.use('/api/payments/wallet/request-otp', authLimiter);
app.use('/api/payments/wallet/pay', authLimiter);

// Giới hạn cho AI chat endpoint
const aiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: env.NODE_ENV === 'development' ? 300 : 30,
  message: { success: false, message: 'Bạn đã gửi quá nhiều tin nhắn AI, vui lòng đợi ít phút.' },
});

// ─── Body Parsers ─────────────────────────────
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── Static Files (Uploads) ───────────────────
app.use(
  '/uploads',
  (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    next();
  },
  express.static(path.join(__dirname, '../uploads'))
);

// ─── Logger ───────────────────────────────────
if (env.NODE_ENV !== 'test') {
  app.use(morgan(env.NODE_ENV === 'development' ? 'dev' : 'combined'));
}

// ── Health Check ──────────────────────────────
app.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'LuxStay Hotel API',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
  });
});

// ── API Routes ────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/rooms', roomsRoutes);
app.use('/api/bookings', bookingRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/favorites', favoritesRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/vouchers', vouchersRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/refunds', refundsRoutes);
app.use('/api/ai', aiLimiter, aiRoutes);

// ── 404 Handler ───────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Không tìm thấy endpoint này' });
});

// ── Global Error Handler ──────────────────────
app.use(errorHandler);

// ══════════════════════════════════════════════
// START SERVER
// ══════════════════════════════════════════════

async function startServer() {
  try {
    // Test DB connection
    await prisma.$connect();
    console.log('✅ Database connected successfully');

    // Run scheduled jobs
    initJobs();

    app.listen(env.PORT, '0.0.0.0', () => {
      console.log('');
      console.log('  ✦ LuxStay Hotel API');
      console.log(`  ➜ Local:        http://localhost:${env.PORT}`);
      console.log(`  ➜ Network:      ${env.API_BASE_URL}`);
      console.log(`  ➜ Environment:  ${env.NODE_ENV}`);
      console.log(`  ➜ Health check: ${env.API_BASE_URL}/health`);
      console.log('');
    });
  } catch (error) {
    console.error('❌ Failed to start server:', error);
    await prisma.$disconnect();
    process.exit(1);
  }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received. Shutting down...');
  await prisma.$disconnect();
  process.exit(0);
});

startServer();

export default app;
