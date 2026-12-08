import { z } from 'zod';

export const createRefundRequestSchema = z.object({
  bookingId: z.string({ message: 'bookingId là bắt buộc' }).uuid('bookingId không hợp lệ'),
  reason: z.string().trim().max(500, 'Lý do tối đa 500 ký tự').optional(),
  proofImageUrl: z.string().trim().max(500, 'URL ảnh biên lai tối đa 500 ký tự').optional(),
});

export const processRefundSchema = z
  .object({
    action: z.enum(['REFUNDED', 'REJECTED'], {
      message: 'Hành động phải là REFUNDED hoặc REJECTED',
    }),
    adminNote: z.string().trim().max(500, 'Ghi chú tối đa 500 ký tự').optional(),
  })
  .refine(
    (data) => data.action !== 'REJECTED' || Boolean(data.adminNote && data.adminNote.length > 0),
    {
      message: 'Vui lòng nhập lý do từ chối hoàn tiền',
      path: ['adminNote'],
    }
  );

export const refundQuerySchema = z.object({
  status: z.enum(['PENDING', 'REFUNDED', 'REJECTED']).optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(50).default(20),
});

export type CreateRefundRequestInput = z.infer<typeof createRefundRequestSchema>;
export type ProcessRefundInput = z.infer<typeof processRefundSchema>;
export type RefundQueryInput = z.infer<typeof refundQuerySchema>;
