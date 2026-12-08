import { NextFunction, Request, Response } from 'express';
import type { Prisma } from '@prisma/client';
import prisma from '../lib/prisma';

/**
 * Đảm bảo user có ví trong transaction và khóa dòng (UPDLOCK, HOLDLOCK)
 * để tránh race condition khi cộng/trừ số dư đồng thời.
 */
export async function getOrCreateLockedWalletInTx(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<{ id: string; balance: number }> {
  const existing = await tx.wallet.findUnique({
    where: { userId },
    select: { id: true },
  });

  if (!existing) {
    try {
      await tx.wallet.create({
        data: { userId, balance: 0 },
      });
    } catch {
      // Nếu có request song song vừa tạo ví trước đó thì bỏ qua và khóa dòng bên dưới
    }
  }

  const rows = await tx.$queryRaw<Array<{ id: string; balance: unknown }>>`
    SELECT id, balance
    FROM Wallets WITH (UPDLOCK, HOLDLOCK)
    WHERE userId = ${userId}
  `;

  if (!rows[0]) {
    throw new Error('Không thể khởi tạo hoặc khóa Ví LuxStay');
  }

  return {
    id: rows[0].id,
    balance: Number(rows[0].balance),
  };
}

/**
 * GET /api/wallet
 * Lấy số dư Ví LuxStay và lịch sử giao dịch của người dùng hiện tại
 */
export async function getMyWallet(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const userId = req.user!.userId;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const wallet = await prisma.wallet.upsert({
      where: { userId },
      create: { userId, balance: 0 },
      update: {},
    });

    const [transactions, total] = await Promise.all([
      prisma.walletTransaction.findMany({
        where: { walletId: wallet.id },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      prisma.walletTransaction.count({
        where: { walletId: wallet.id },
      }),
    ]);

    res.status(200).json({
      success: true,
      data: {
        wallet: {
          id: wallet.id,
          balance: Number(wallet.balance),
          updatedAt: wallet.updatedAt,
        },
        transactions: transactions.map((t) => ({
          ...t,
          amount: Number(t.amount),
          balanceBefore: Number(t.balanceBefore),
          balanceAfter: Number(t.balanceAfter),
        })),
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      },
    });
  } catch (error) {
    next(error);
  }
}
