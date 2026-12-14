import React, { useEffect, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { FaCalendarAlt, FaUsers, FaTicketAlt, FaShieldAlt, FaMapMarkerAlt, FaCheck } from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { Card } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { PriceBreakdown } from '../../components/booking/PriceBreakdown';
import { Skeleton } from '../../components/feedback/Skeleton';
import { normalizeImageUrl } from '../../utils/image';
import {
  WEEKEND_DISCOUNT_RATE,
  calculateNightsSafe,
  formatLocalDate,
  isWeekendRange,
} from '../../utils/pricing';
import './Booking.css';

export const Booking: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();

  const roomId = searchParams.get('roomId');
  const checkInParam = searchParams.get('checkIn');
  const checkOutParam = searchParams.get('checkOut');
  const guestsParam = searchParams.get('guests');
  const roomsCountParam = searchParams.get('roomsCount');
  const voucherCodeParam = searchParams.get('voucherCode');
  const specialRequestParam = searchParams.get('specialRequest');

  const [room, setRoom] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Booking fields
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const dayAfter = new Date(today);
  dayAfter.setDate(dayAfter.getDate() + 2);

  const initialRoomsCount = Math.min(5, Math.max(1, Number(roomsCountParam) || 1));

  const [startDate, setStartDate] = useState(checkInParam || formatLocalDate(tomorrow));
  const [endDate, setEndDate] = useState(checkOutParam || formatLocalDate(dayAfter));
  const [guests, setGuests] = useState(Number(guestsParam) || 2);
  const [roomsCount, setRoomsCount] = useState(initialRoomsCount);
  const [specialRequest, setSpecialRequest] = useState(specialRequestParam || '');

  // Voucher
  const [voucherCodeInput, setVoucherCodeInput] = useState(
    voucherCodeParam ? voucherCodeParam.trim().toUpperCase() : ''
  );
  const [appliedVoucher, setAppliedVoucher] = useState<{ code: string; discount: number } | null>(null);
  const [myVouchers, setMyVouchers] = useState<
    Array<{
      id: string;
      code: string;
      description?: string | null;
      discount: number;
      scope: string;
      endDate: string;
    }>
  >([]);
  const [voucherError, setVoucherError] = useState('');
  const [isCheckingVoucher, setIsCheckingVoucher] = useState(false);

  useEffect(() => {
    if (!roomId) {
      navigate('/rooms');
      return;
    }
    fetchRoom();
    fetchMyVouchers();
    if (voucherCodeParam && user) {
      void handleApplyVoucher(voucherCodeParam.trim().toUpperCase());
    }
  }, [roomId]);

  const fetchMyVouchers = async () => {
    try {
      const res = await apiClient.get('/vouchers/my-vouchers');
      if (res.data?.success) {
        setMyVouchers(res.data.data?.vouchers || []);
      }
    } catch {
      // ignore
    }
  };

  const fetchRoom = async () => {
    try {
      setIsLoading(true);
      const res = await apiClient.get(`/rooms/${roomId}`);
      if (res.data?.success) {
        setRoom(res.data.data.room);
      }
    } catch (err) {
      console.error('Error fetching room:', err);
      setErrorMsg('Không thể tải thông tin phòng.');
    } finally {
      setIsLoading(false);
    }
  };

  const nights = calculateNightsSafe(startDate, endDate);
  const pricePerNight = Number(room?.pricePerNight) || 0;
  const subtotal = pricePerNight * nights * roomsCount;
  const isWeekendStay = isWeekendRange(startDate, endDate);
  const effectiveDiscountRate = appliedVoucher
    ? appliedVoucher.discount
    : isWeekendStay
    ? WEEKEND_DISCOUNT_RATE
    : 0;
  const discountAmount = subtotal * effectiveDiscountRate;

  const handleApplyVoucher = async (overrideCode?: string) => {
    const codeToApply = (overrideCode ?? voucherCodeInput).trim().toUpperCase();
    if (!codeToApply) return;
    if (overrideCode) setVoucherCodeInput(codeToApply);
    setIsCheckingVoucher(true);
    setVoucherError('');
    try {
      const res = await apiClient.post('/vouchers/apply', {
        code: codeToApply,
        checkInDate: startDate,
        checkOutDate: endDate,
      });
      if (res.data?.success) {
        setAppliedVoucher({
          code: res.data.data.code,
          discount: Number(res.data.data.discount),
        });
      } else {
        setVoucherError(res.data?.message || 'Mã giảm giá không hợp lệ.');
      }
    } catch (err: any) {
      setVoucherError(err?.response?.data?.message || 'Không thể kiểm tra mã giảm giá.');
    } finally {
      setIsCheckingVoucher(false);
    }
  };

  const handleSubmitBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!startDate || !endDate || new Date(`${endDate}T00:00:00Z`) <= new Date(`${startDate}T00:00:00Z`)) {
      setErrorMsg('Ngày trả phòng phải sau ngày nhận phòng.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const payload = {
        roomId,
        checkInDate: startDate,
        checkOutDate: endDate,
        nightCount: nights,
        guestsCount: guests,
        roomsCount,
        specialRequest,
        voucherCode: appliedVoucher?.code || undefined,
        useWeekendDiscount: !appliedVoucher && isWeekendStay,
      };

      const res = await apiClient.post('/bookings', payload);
      if (res.data?.success) {
        const createdBooking = res.data.data.booking;
        navigate(`/booking/payment?bookingId=${createdBooking.id}`);
      } else {
        setErrorMsg(res.data.message || 'Đặt phòng không thành công.');
      }
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || 'Có lỗi xảy ra khi tạo đơn đặt phòng.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="container" style={{ padding: '60px 0' }}>
        <Skeleton height="50px" width="350px" />
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '32px', marginTop: '30px' }}>
          <Skeleton height="400px" borderRadius="18px" />
          <Skeleton height="350px" borderRadius="18px" />
        </div>
      </div>
    );
  }

  const rawThumbnail =
    room?.images && room?.images.length > 0
      ? typeof room.images[0] === 'string'
        ? room.images[0]
        : room.images[0].url
      : '';
  const thumbnail = normalizeImageUrl(rawThumbnail) || '/images/room1.jpg';

  return (
    <div className="container booking-page">
      {/* ── STEPPER HEADER ── */}
      <div className="booking-stepper">
        <div className="step-item active">
          <div className="step-circle">1</div>
          <span className="step-title">1. Thông Tin Đặt Phòng</span>
        </div>
        <div className="step-line" />
        <div className="step-item">
          <div className="step-circle">2</div>
          <span className="step-title">2. Thanh Toán</span>
        </div>
        <div className="step-line" />
        <div className="step-item">
          <div className="step-circle">3</div>
          <span className="step-title">3. Hoàn Tất</span>
        </div>
      </div>

      {errorMsg && <div className="booking-error-banner">{errorMsg}</div>}

      <form onSubmit={handleSubmitBooking} className="booking-layout-grid">
        {/* Left Column: Form Fields */}
        <div className="booking-form-col">
          {/* Room Summary Header Card */}
          <Card padding="md" className="booking-room-summary-card">
            <div className="summary-card-inner">
              <img src={thumbnail} alt={room?.name} className="summary-thumb" />
              <div>
                <span className="summary-type">{room?.type}</span>
                <h3 className="summary-room-name">{room?.name}</h3>
                <div className="summary-location">
                  <FaMapMarkerAlt className="loc-icon" /> {room?.location}
                </div>
              </div>
            </div>
          </Card>

          {/* Dates & Guests */}
          <Card padding="lg" className="booking-section-card">
            <h3 className="card-section-title">
              <FaCalendarAlt className="title-icon" /> Thời Gian & Số Lượng Khách
            </h3>

            <div className="booking-dates-grid">
              <Input
                label="Ngày nhận phòng"
                type="date"
                value={startDate}
                min={formatLocalDate(today)}
                onChange={(e) => setStartDate(e.target.value)}
              />

              <Input
                label="Ngày trả phòng"
                type="date"
                value={endDate}
                min={startDate}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>

            <div className="booking-counts-grid">
              <div className="input-group">
                <label className="input-label">Số lượng khách</label>
                <select
                  value={guests}
                  onChange={(e) => setGuests(Number(e.target.value))}
                  className="input-field"
                >
                  <option value={1}>1 Người lớn</option>
                  <option value={2}>2 Người lớn</option>
                  <option value={3}>3 Người lớn</option>
                  <option value={4}>4 Người lớn</option>
                  <option value={5}>5+ Khách</option>
                </select>
              </div>

              <div className="input-group">
                <label className="input-label">Số lượng phòng</label>
                <select
                  value={roomsCount}
                  onChange={(e) => setRoomsCount(Number(e.target.value))}
                  className="input-field"
                >
                  <option value={1}>1 Phòng</option>
                  <option value={2}>2 Phòng</option>
                  <option value={3}>3 Phòng</option>
                </select>
              </div>
            </div>
          </Card>

          {/* Guest Contact Information (fixed from account profile) */}
          <Card padding="lg" className="booking-section-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h3 className="card-section-title" style={{ marginBottom: 0 }}>
                <FaUsers className="title-icon" /> Thông Tin Người Đặt Phòng
              </h3>
              <Link to="/profile/edit" style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--accent-dark)' }}>
                Cập nhật hồ sơ
              </Link>
            </div>

            <div className="booking-inputs-flex">
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: '12px',
                  padding: '12px 14px',
                  borderRadius: '10px',
                  backgroundColor: 'var(--surface-warm)',
                  border: '1px solid var(--border)',
                  fontSize: '0.9rem',
                }}
              >
                <div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Khách hàng</div>
                  <strong>{user?.name || 'Chưa cập nhật'}</strong>
                </div>
                <div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Email nhận xác nhận</div>
                  <strong>{user?.email || 'Chưa cập nhật'}</strong>
                </div>
                <div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>Số điện thoại</div>
                  <strong>{user?.phone || 'Chưa cập nhật'}</strong>
                </div>
              </div>

              <div className="input-group">
                <label className="input-label">Yêu cầu đặc biệt (Không bắt buộc)</label>
                <textarea
                  rows={3}
                  placeholder="Ví dụ: Giường đôi lớn, nhận phòng muộn sau 18:00, tầng cao yên tĩnh..."
                  value={specialRequest}
                  onChange={(e) => setSpecialRequest(e.target.value)}
                  className="input-field"
                  style={{ resize: 'vertical' }}
                />
              </div>
            </div>
          </Card>

          {/* Voucher */}
          <Card padding="md" className="booking-section-card">
            <h4 style={{ fontSize: '1rem', fontWeight: 700, marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FaTicketAlt color="var(--accent-dark)" /> Mã Giảm Giá / Ưu Đãi Độc Quyền
            </h4>

            <div style={{ display: 'flex', gap: '10px' }}>
              <Input
                placeholder="Nhập mã voucher (VD: LUXSTAY10)"
                value={voucherCodeInput}
                onChange={(e) => setVoucherCodeInput(e.target.value.toUpperCase())}
                style={{ flex: 1 }}
              />
              <Button
                type="button"
                variant="outline"
                size="md"
                onClick={() => void handleApplyVoucher()}
                isLoading={isCheckingVoucher}
              >
                Áp Dụng
              </Button>
            </div>

            {myVouchers.length > 0 && (
              <div style={{ marginTop: '12px' }}>
                <div style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '8px' }}>
                  Voucher khả dụng của bạn (bấm để chọn nhanh):
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {myVouchers.map((v) => {
                    const isSelected = appliedVoucher?.code === v.code;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => void handleApplyVoucher(v.code)}
                        style={{
                          padding: '6px 10px',
                          borderRadius: '8px',
                          border: isSelected ? '1.5px solid var(--accent-dark)' : '1px solid var(--border)',
                          background: isSelected ? 'rgba(212, 175, 55, 0.14)' : 'var(--surface-warm)',
                          fontSize: '0.8rem',
                          textAlign: 'left',
                          cursor: 'pointer',
                        }}
                      >
                        <strong style={{ color: 'var(--primary)' }}>{v.code}</strong>{' '}
                        <span style={{ color: 'var(--accent-dark)', fontWeight: 700 }}>
                          -{Math.round(Number(v.discount) * 100)}%
                        </span>{' '}
                        <span style={{ color: 'var(--text-secondary)', fontSize: '0.72rem' }}>
                          ({v.scope === 'TARGETED' ? 'Dành riêng cho bạn' : 'Công khai'})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {voucherError && (
              <p style={{ color: 'var(--danger)', fontSize: '0.85rem', marginTop: '6px' }}>
                {voucherError}
              </p>
            )}

            {appliedVoucher && (
              <div className="applied-voucher-banner">
                <span>
                  <FaCheck /> Đã áp dụng mã ưu đãi <strong>{appliedVoucher.code}</strong> (-{Math.round(appliedVoucher.discount * 100)}%)
                </span>
                <button
                  type="button"
                  onClick={() => setAppliedVoucher(null)}
                  style={{ color: 'var(--danger)', fontWeight: 600, fontSize: '0.82rem', cursor: 'pointer' }}
                >
                  Xóa
                </button>
              </div>
            )}

            {!appliedVoucher && isWeekendStay && (
              <div className="applied-voucher-banner" style={{ marginTop: '10px' }}>
                <span>
                  <FaCheck /> Đang tự động áp dụng <strong>Ưu đãi cuối tuần (-30%)</strong>. Nhập mã voucher nếu muốn dùng mã khác.
                </span>
              </div>
            )}
          </Card>
        </div>

        {/* Right Column: Pricing & Checkout Button */}
        <div className="booking-sidebar-col">
          <PriceBreakdown
            pricePerNight={pricePerNight}
            nightCount={nights}
            roomsCount={roomsCount}
            discountAmount={discountAmount}
            voucherCode={appliedVoucher?.code || (isWeekendStay ? 'ƯU ĐÃI CUỐI TUẦN 30%' : undefined)}
          />

          <div style={{ marginTop: '24px' }}>
            <Button
              type="submit"
              variant="accent"
              size="lg"
              fullWidth
              isLoading={isSubmitting}
            >
              Tiếp Tục Thanh Toán &rarr;
            </Button>

            <div className="booking-security-note">
              <FaShieldAlt color="var(--success)" />
              <span>Giao dịch an toàn & mã hóa bảo mật 256-bit</span>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
};
