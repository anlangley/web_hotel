import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FaHistory } from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { PageHeader } from '../../components/layout/PageHeader';
import {
  BookingCard,
  BOOKING_HOLD_TIME_MS,
  DEFAULT_ADMIN_CONFIRM_TIMEOUT_MS,
} from '../../components/booking/BookingCard';
import type { BookingItem } from '../../components/booking/BookingCard';
import { EmptyState } from '../../components/feedback/EmptyState';
import { ConfirmModal } from '../../components/feedback/ConfirmModal';
import { ReviewModal } from '../../components/reviews/ReviewModal';
import { RefundRequestModal } from '../../components/booking/RefundRequestModal';
import { Skeleton } from '../../components/feedback/Skeleton';
import './Booking.css';

const STATUS_TABS = [
  { id: 'ALL', label: 'Tất cả' },
  { id: 'AWAITING_PAYMENT', label: 'Chờ thanh toán' },
  { id: 'AWAITING_CONFIRMATION', label: 'Chờ xác nhận' },
  { id: 'CONFIRMED', label: 'Đã xác nhận' },
  { id: 'COMPLETED', label: 'Đã hoàn thành' },
  { id: 'CANCELLED', label: 'Đã hủy' },
];

export const History: React.FC = () => {
  const navigate = useNavigate();

  const [bookings, setBookings] = useState<BookingItem[]>([]);
  const [activeTab, setActiveTab] = useState('ALL');
  const [isLoading, setIsLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [adminConfirmTimeoutMs, setAdminConfirmTimeoutMs] = useState(DEFAULT_ADMIN_CONFIRM_TIMEOUT_MS);
  const expiredSyncedKeysRef = useRef<Set<string>>(new Set());

  // Cancel Modal State
  const [cancelBookingId, setCancelBookingId] = useState<string | null>(null);
  const [isCancelling, setIsCancelling] = useState(false);

  // Review Modal State
  const [reviewRoomId, setReviewRoomId] = useState<string | null>(null);

  // Refund Modal State
  const [refundBooking, setRefundBooking] = useState<BookingItem | null>(null);

  useEffect(() => {
    void fetchBookings();
  }, [activeTab]);

  useEffect(() => {
    const hasActiveCountdown = bookings.some((b) => {
      if (b.status === 'AWAITING_PAYMENT' && b.createdAt) {
        return !Number.isNaN(new Date(b.createdAt).getTime());
      }
      if (
        b.status === 'AWAITING_CONFIRMATION' &&
        b.paymentMethod === 'VIETQR' &&
        b.payment?.submittedAt
      ) {
        return !Number.isNaN(new Date(b.payment.submittedAt).getTime());
      }
      return false;
    });

    if (!hasActiveCountdown) return;

    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [bookings]);

  useEffect(() => {
    const newlyExpiredKeys: string[] = [];

    for (const b of bookings) {
      const key = `${b.id}:${b.status}`;
      if (expiredSyncedKeysRef.current.has(key)) continue;

      if (b.status === 'AWAITING_PAYMENT' && b.createdAt) {
        const createdTime = new Date(b.createdAt).getTime();
        if (!Number.isNaN(createdTime) && nowMs - createdTime >= BOOKING_HOLD_TIME_MS) {
          newlyExpiredKeys.push(key);
        }
      } else if (
        b.status === 'AWAITING_CONFIRMATION' &&
        b.paymentMethod === 'VIETQR' &&
        b.payment?.submittedAt
      ) {
        const submittedTime = new Date(b.payment.submittedAt).getTime();
        if (!Number.isNaN(submittedTime) && nowMs - submittedTime >= adminConfirmTimeoutMs) {
          newlyExpiredKeys.push(key);
        }
      }
    }

    if (newlyExpiredKeys.length === 0) return;
    newlyExpiredKeys.forEach((k) => expiredSyncedKeysRef.current.add(k));
    void fetchBookings(true);
  }, [nowMs, bookings, adminConfirmTimeoutMs]);

  const fetchBookings = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const url = activeTab === 'ALL' ? '/bookings/my-bookings' : `/bookings/my-bookings?status=${activeTab}`;
      const res = await apiClient.get(url);
      if (res.data?.success) {
        setBookings(res.data.data.bookings || []);
        const timeoutMinutes = Number(res.data.data.adminConfirmTimeoutMinutes);
        if (timeoutMinutes > 0) {
          setAdminConfirmTimeoutMs(timeoutMinutes * 60 * 1000);
        }
      }
    } catch (err) {
      console.error('Error fetching bookings:', err);
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelBookingId) return;
    setIsCancelling(true);
    try {
      const res = await apiClient.put(`/bookings/${cancelBookingId}/cancel`);
      if (res.data?.success) {
        setCancelBookingId(null);
        void fetchBookings();
      }
    } catch (err) {
      console.error('Error cancelling booking:', err);
    } finally {
      setIsCancelling(false);
    }
  };

  const handlePayNow = (booking: BookingItem) => {
    navigate(`/booking/payment?bookingId=${booking.id}`);
  };

  const handleReviewSubmit = async (rating: number, comment: string) => {
    if (!reviewRoomId) return false;
    try {
      const res = await apiClient.post('/reviews', {
        roomId: reviewRoomId,
        rating,
        comment,
      });
      return res.data?.success;
    } catch (err) {
      console.error('Review submit error:', err);
      return false;
    }
  };

  return (
    <div className="container history-page">
      <PageHeader
        title="Lịch Sử Đặt Phòng"
        subtitle="Quản lý các chuyến đi và theo dõi tình trạng đơn đặt phòng của bạn"
        showBack
        backUrl="/"
      />

      {/* Tabs */}
      <div className="history-tabs-bar">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.id}
            className={`history-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Booking List */}
      {isLoading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {[1, 2, 3].map((n) => (
            <Skeleton key={n} height="180px" borderRadius="16px" />
          ))}
        </div>
      ) : bookings.length === 0 ? (
        <EmptyState
          icon={<FaHistory />}
          title="Chưa có chuyến đi nào"
          description="Bạn chưa có đơn đặt phòng nào trong mục này. Hãy khám phá ngay các phòng nghỉ sang trọng của chúng tôi!"
          actionText="Tìm phòng ngay"
          onAction={() => navigate('/rooms')}
        />
      ) : (
        <div className="history-list">
          {bookings.map((booking) => (
            <BookingCard
              key={booking.id}
              booking={booking}
              nowMs={nowMs}
              adminConfirmTimeoutMs={adminConfirmTimeoutMs}
              onCancel={(id) => setCancelBookingId(id)}
              onPayNow={handlePayNow}
              onOpenReview={(roomId) => setReviewRoomId(roomId)}
              onRequestRefund={(b) => setRefundBooking(b)}
            />
          ))}
        </div>
      )}

      {/* Confirm Cancel Modal */}
      <ConfirmModal
        isOpen={!!cancelBookingId}
        onClose={() => setCancelBookingId(null)}
        onConfirm={handleConfirmCancel}
        title="Xác nhận hủy đặt phòng"
        message="Bạn có chắc chắn muốn hủy đơn đặt phòng này? Thao tác này không thể hoàn tác và phòng sẽ được mở lại cho khách khác."
        confirmText="Hủy đặt phòng"
        isDanger
        isLoading={isCancelling}
      />

      {/* Review Modal */}
      {reviewRoomId && (
        <ReviewModal
          isOpen={!!reviewRoomId}
          onClose={() => setReviewRoomId(null)}
          roomId={reviewRoomId}
          onSubmit={handleReviewSubmit}
        />
      )}

      {/* Refund Request Modal */}
      <RefundRequestModal
        isOpen={!!refundBooking}
        booking={refundBooking}
        onClose={() => setRefundBooking(null)}
        onSuccess={() => void fetchBookings(true)}
      />
    </div>
  );
};
