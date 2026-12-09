import { Request, Response, NextFunction } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { env } from '../config/env';
import prisma from '../lib/prisma';

const UPLOAD_DIR = path.resolve(__dirname, '../../uploads');

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function isValidImageMagicBytes(filePath: string): boolean {
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, buf, 0, 12, 0);
    if (bytesRead < 4) return false;

    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return true;
    }
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytesRead >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return true;
    }
    // WEBP: "RIFF" .... "WEBP"
    if (
      bytesRead >= 12 &&
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function safeUnlinkFiles(files: Array<{ path?: string }>): void {
  for (const f of files) {
    if (f?.path && fs.existsSync(f.path)) {
      try {
        fs.unlinkSync(f.path);
      } catch {
        // ignore
      }
    }
  }
}

// Cấu hình lưu trữ
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = MIME_TO_EXT[file.mimetype] || '.jpg';
    const uniqueName = `${uuidv4()}${ext}`;
    cb(null, uniqueName);
  },
});

// Kiểm tra định dạng file
const fileFilter = (_req: Request, file: any, cb: any) => {
  if (MIME_TO_EXT[file.mimetype]) {
    cb(null, true);
  } else {
    const err: any = new Error('Chỉ chấp nhận file ảnh (jpg, png, webp)');
    err.status = 400; // Lỗi phía client → errorHandler vẫn trả message ở production
    cb(err, false);
  }
};

export const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 10 * 1024 * 1024 }, // Tăng lên 10MB cho thoải mái
});

/**
 * Upload nhiều ảnh (Admin)
 */
export const uploadImages = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const files = req.files as any[];
    
    if (!files || files.length === 0) {
      res.status(400).json({ success: false, message: 'Không có file nào được tải lên' });
      return;
    }

    const allValid = files.every((file) => isValidImageMagicBytes(file.path));
    if (!allValid) {
      safeUnlinkFiles(files);
      res.status(400).json({
        success: false,
        message: 'Nội dung file không phải hình ảnh hợp lệ (chỉ hỗ trợ JPG, PNG, WEBP)',
      });
      return;
    }

    const imageUrls = files.map(file => `${env.API_BASE_URL}/uploads/${file.filename}`);

    res.status(200).json({
      success: true,
      data: { imageUrls },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Upload ảnh đại diện (User)
 */
export const uploadAvatar = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const file = req.file as any;

    if (!file) {
      res.status(400).json({ success: false, message: 'Vui lòng chọn ảnh đại diện' });
      return;
    }

    if (!isValidImageMagicBytes(file.path)) {
      safeUnlinkFiles([file]);
      res.status(400).json({
        success: false,
        message: 'Nội dung file không phải hình ảnh hợp lệ (chỉ hỗ trợ JPG, PNG, WEBP)',
      });
      return;
    }

    // Luôn dùng API_BASE_URL cấu hình sẵn — KHÔNG tin header Host do client gửi lên
    const avatarUrl = `${env.API_BASE_URL}/uploads/${file.filename}`;

    // Cập nhật avatarUrl trong DB
    const user = await prisma.user.update({
      where: { id: req.user!.userId },
      data: { avatarUrl },
      select: { id: true, name: true, email: true, phone: true, avatarUrl: true, role: true },
    });

    res.status(200).json({
      success: true,
      message: 'Cập nhật ảnh đại diện thành công',
      data: { user, avatarUrl },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * Upload ảnh biên lai chuyển khoản (User)
 */
export const uploadProof = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
  try {
    const file = req.file as any;

    if (!file) {
      res.status(400).json({ success: false, message: 'Vui lòng chọn ảnh biên lai chuyển khoản' });
      return;
    }

    if (!isValidImageMagicBytes(file.path)) {
      safeUnlinkFiles([file]);
      res.status(400).json({
        success: false,
        message: 'Nội dung file không phải hình ảnh hợp lệ (chỉ hỗ trợ JPG, PNG, WEBP)',
      });
      return;
    }

    const proofImageUrl = `${env.API_BASE_URL}/uploads/${file.filename}`;

    res.status(200).json({
      success: true,
      message: 'Tải ảnh biên lai thành công',
      data: { proofImageUrl },
    });
  } catch (error) {
    next(error);
  }
};
