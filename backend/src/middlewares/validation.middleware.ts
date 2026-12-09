import { Request, Response, NextFunction } from 'express';
import { ZodError, ZodObject } from 'zod';
import { env } from '../config/env';

/**
 * Validate request body, query, params với Zod schema
 * Trả về 400 nếu data không hợp lệ với danh sách lỗi chi tiết
 */
export function validate(schema: ZodObject<any, any>) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const parsed = await schema.parseAsync({
        body: req.body,
        query: req.query,
        params: req.params,
      });
      if (parsed.body !== undefined) req.body = parsed.body;
      if (parsed.query !== undefined) Object.assign(req.query, parsed.query);
      if (parsed.params !== undefined) Object.assign(req.params, parsed.params);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        const errors = error.issues.map((e) => ({
          field: e.path.slice(1).join('.'), // Bỏ prefix 'body.', 'query.' etc.
          message: e.message,
        }));

        console.log('❌ Validation Error:', errors);
        res.status(400).json({
          success: false,
          message: errors[0].message || 'Dữ liệu không hợp lệ',
          errors,
        });
        return;
      }
      next(error);
    }
  };
}

// ══════════════════════════════════════════════
// GLOBAL ERROR HANDLER
// ══════════════════════════════════════════════

export function errorHandler(
  err: any,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  console.error(`[${new Date().toISOString()}] Error:`, err);

  // Prisma unique constraint violation
  if (err.code === 'P2002') {
    const field = err.meta?.target?.[0] ?? 'field';
    res.status(409).json({
      success: false,
      message: `${field} đã tồn tại trong hệ thống`,
    });
    return;
  }

  // Prisma record not found
  if (err.code === 'P2025') {
    res.status(404).json({
      success: false,
      message: 'Không tìm thấy dữ liệu',
    });
    return;
  }

  // Lỗi upload từ multer (vượt dung lượng, sai field...) → lỗi phía client
  if (err?.name === 'MulterError') {
    res.status(400).json({
      success: false,
      message: err.code === 'LIMIT_FILE_SIZE' ? 'File vượt quá dung lượng cho phép' : 'Tải file lên không hợp lệ',
    });
    return;
  }

  // Default
  const rawStatus = Number(err?.status ?? err?.statusCode);
  const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;

  // Lỗi 4xx là lỗi chủ động (dữ liệu sai, JSON hỏng...) → được trả message.
  // Lỗi 5xx ở production → ẩn chi tiết để tránh lộ thông tin nội bộ (Prisma, SQL, stack...).
  const isServerError = status >= 500;
  const hideDetails = isServerError && env.NODE_ENV === 'production';

  res.status(status).json({
    success: false,
    message: hideDetails
      ? 'Lỗi hệ thống, vui lòng thử lại sau'
      : err?.message || 'Lỗi hệ thống, vui lòng thử lại sau',
  });
}
