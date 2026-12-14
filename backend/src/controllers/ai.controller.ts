import { NextFunction, Request, Response } from 'express';
import { aiChatSchema } from '../validators/ai.validator';
import { AiServiceError, chatWithAiAssistant } from '../services/ai.service';

// ══════════════════════════════════════════════
// AI CONTROLLER
// ══════════════════════════════════════════════

/**
 * POST /api/ai/chat
 * Trợ lý AI LuxStay tư vấn chọn phòng và chuẩn bị thẻ đặt phòng (Public + Optional Auth)
 */
export async function chatWithAi(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const parsed = aiChatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message || 'Dữ liệu trò chuyện không hợp lệ',
      });
      return;
    }

    const { message, history, context } = parsed.data;

    const result = await chatWithAiAssistant({
      message,
      history,
      currentRoomId: context?.currentRoomId,
      user: req.user,
    });

    res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error: any) {
    if (error instanceof AiServiceError) {
      res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
      return;
    }

    const upstreamStatus = Number(error?.status ?? error?.statusCode);
    const errMsg = typeof error?.message === 'string' ? error.message : '';

    // Ẩn tuyệt đối khóa API hoặc chi tiết upstream nhạy cảm
    console.error('[AI Controller Error]:', upstreamStatus || 500, errMsg);

    if (upstreamStatus === 429 || errMsg.includes('RESOURCE_EXHAUSTED')) {
      res.status(429).json({
        success: false,
        message: 'Trợ lý AI đang nhận nhiều yêu cầu, vui lòng thử lại sau ít giây.',
      });
      return;
    }

    if (upstreamStatus === 401 || upstreamStatus === 403 || upstreamStatus >= 500) {
      res.status(503).json({
        success: false,
        message: 'Dịch vụ Trợ lý AI tạm thời gián đoạn, vui lòng thử lại sau.',
      });
      return;
    }

    next(error);
  }
}
