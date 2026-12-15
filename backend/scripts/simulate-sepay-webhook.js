/**
 * Script giả lập Webhook SePay bắn về localhost:3000 để test / demo nhanh
 * Cách dùng: node scripts/simulate-sepay-webhook.js <MA_NOI_DUNG_LUX...> <SO_TIEN_VND>
 * Ví dụ:     node scripts/simulate-sepay-webhook.js LUX41BCC63560 3850000
 */
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const paymentCode = process.argv[2];
const amount = Number(process.argv[3]);
const apiUrl = process.env.API_BASE_URL || 'http://localhost:3000';
const apiKey = process.env.SEPAY_WEBHOOK_API_KEY;

if (!paymentCode || !Number.isFinite(amount) || amount <= 0) {
  console.error('Cách dùng: node scripts/simulate-sepay-webhook.js <MA_LUX...> <SO_TIEN_VND>');
  process.exit(1);
}

if (!apiKey) {
  console.error('Thiếu SEPAY_WEBHOOK_API_KEY trong backend/.env');
  process.exit(1);
}

(async () => {
  const payload = {
    id: Math.floor(Date.now() / 1000),
    gateway: process.env.SEPAY_BANK_ID || 'MB',
    transactionDate: new Date().toISOString().replace('T', ' ').slice(0, 19),
    accountNumber: process.env.SEPAY_ACCOUNT_NO || '0923847453',
    subAccount: null,
    code: paymentCode.toUpperCase(),
    content: `${paymentCode.toUpperCase()} Thanh toan dat phong LuxStay`,
    transferType: 'in',
    transferAmount: amount,
    accumulated: amount,
    referenceCode: `FT${Date.now()}`,
    description: `Simulated SePay MB Bank transfer for ${paymentCode}`,
  };

  const res = await fetch(`${apiUrl}/api/payments/sepay/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Apikey ${apiKey}`,
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json();
  console.log('HTTP Status:', res.status);
  console.log('Response:', data);
})().catch((err) => {
  console.error('Lỗi gọi webhook giả lập:', err);
  process.exit(1);
});
