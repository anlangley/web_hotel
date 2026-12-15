/**
 * Script giả lập SePay Payment Gateway IPN (ORDER_PAID) bắn về localhost:3000
 * Cách dùng: node scripts/simulate-sepay-ipn.js <MA_LUX...> <SO_TIEN_VND>
 */
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });

const paymentCode = process.argv[2];
const amount = Number(process.argv[3]);
const apiUrl = process.env.API_BASE_URL || 'http://localhost:3000';
const ipnSecret = process.env.SEPAY_PG_IPN_SECRET_KEY || process.env.SEPAY_PG_SECRET_KEY;

if (!paymentCode || !Number.isFinite(amount) || amount <= 0) {
  console.error('Cách dùng: node scripts/simulate-sepay-ipn.js <MA_LUX...> <SO_TIEN_VND>');
  process.exit(1);
}

if (!ipnSecret) {
  console.error('Thiếu SEPAY_PG_IPN_SECRET_KEY trong backend/.env');
  process.exit(1);
}

(async () => {
  const ts = Math.floor(Date.now() / 1000);
  const payload = {
    timestamp: ts,
    notification_type: 'ORDER_PAID',
    order: {
      id: `sim_order_${ts}`,
      order_id: `SEPAYPG${ts}`,
      order_status: 'CAPTURED',
      order_currency: 'VND',
      order_amount: `${amount}.00`,
      order_invoice_number: paymentCode.toUpperCase(),
    },
    transaction: {
      id: `sim_tx_${ts}`,
      transaction_id: `TX${ts}`,
    },
  };

  const res = await fetch(`${apiUrl}/api/payments/sepay/ipn`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Secret-Key': ipnSecret,
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json();
  console.log('HTTP Status:', res.status);
  console.log('Response:', data);
})().catch((err) => {
  console.error('Lỗi gọi IPN giả lập:', err);
  process.exit(1);
});
