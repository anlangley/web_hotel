# LuxStay — Website đặt phòng khách sạn

| Phần | Thư mục | Công nghệ |
|---|---|---|
| Web (khách + admin) | `frontend/` | React + Vite + React Router |
| API | `backend/` | Node.js + Express + Prisma + SQL Server |

## Yêu cầu

- Node.js 18+
- SQL Server (local hoặc Docker)

## Cài đặt & chạy

### 1. Backend

```bash
cd backend
npm install
cp .env.example .env      # rồi sửa DATABASE_URL, JWT_SECRET, EMAIL_*...
npx prisma generate
npx prisma db push        # tạo bảng theo prisma/schema.prisma
npm run db:seed           # (tuỳ chọn) dữ liệu mẫu
npm run dev               # http://localhost:3000
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev               # http://localhost:5173
```

Vite đã cấu hình proxy `/api` và `/uploads` sang `http://localhost:3000`, nên không cần đặt `VITE_API_URL` khi chạy local.

## Biến môi trường quan trọng (`backend/.env`)

| Biến | Ý nghĩa |
|---|---|
| `DATABASE_URL` | Chuỗi kết nối SQL Server |
| `JWT_SECRET` | Khoá ký JWT (đổi khi deploy) |
| `EMAIL_USER`, `EMAIL_PASS` | Tài khoản gửi mail (Gmail App Password) |
| `FRONTEND_URL` | Địa chỉ web — dùng cho CORS và link đặt lại mật khẩu |
| `API_BASE_URL` | Địa chỉ API — dùng để tạo URL ảnh upload |
| `NODE_ENV` | `production` sẽ ẩn chi tiết lỗi 5xx |

## Build production

```bash
cd backend && npm run build && npm start
cd frontend && npm run build   # output: frontend/dist
```
