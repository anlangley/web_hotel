import { z } from 'zod';

// ══════════════════════════════════════════════
// AI CHAT VALIDATOR (Zod)
// ══════════════════════════════════════════════

export const aiChatSchema = z.object({
  message: z
    .string({ message: 'Vui lòng nhập nội dung tin nhắn' })
    .trim()
    .min(1, 'Vui lòng nhập nội dung tin nhắn')
    .max(1000, 'Tin nhắn tối đa 1000 ký tự'),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'model']),
        content: z.string().trim().min(1).max(2000),
      })
    )
    .max(16, 'Lịch sử hội thoại tối đa 16 tin nhắn gần nhất')
    .optional()
    .default([]),
  context: z
    .object({
      currentRoomId: z.string().uuid('ID phòng không hợp lệ').optional(),
    })
    .optional(),
});

export type AiChatInput = z.infer<typeof aiChatSchema>;
