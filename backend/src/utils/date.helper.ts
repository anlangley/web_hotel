/**
 * Kiểm tra xem dải ngày lưu trú (check-in -> check-out, dạng YYYY-MM-DD hoặc Date)
 * có bất kỳ đêm nào rơi vào cuối tuần (Thứ 7 hoặc Chủ Nhật) không.
 * Dùng UTC để tránh lệch ngày khi server chạy ở múi giờ âm.
 */
export function isWeekendBooking(checkInDate: Date | string, checkOutDate: Date | string): boolean {
  const start = new Date(checkInDate);
  const end = new Date(checkOutDate);

  start.setUTCHours(0, 0, 0, 0);
  end.setUTCHours(0, 0, 0, 0);

  const current = new Date(start);
  while (current < end) {
    const day = current.getUTCDay(); // 0: Chủ Nhật, 6: Thứ Bảy
    if (day === 0 || day === 6) {
      return true;
    }
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return false;
}
