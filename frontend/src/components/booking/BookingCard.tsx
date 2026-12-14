import React from 'react';
import { Link } from 'react-router-dom';
import { FaCalendarAlt, FaMapMarkerAlt, FaUsers, FaCreditCard, FaClock, FaUndoAlt } from 'react-icons/fa';
import { Card } from '../ui/Card';
import { StatusBadge } from '../ui/StatusBadge';
import { PriceTag } from '../ui/PriceTag';
import { Button } from '../ui/Button';
import { normalizeImageUrl } from '../../utils/image';
import './BookingCard.css';

export const BOOKING_HOLD_TIME_MS = 10 * 60 * 1000;
export const DEFAULT_ADMIN_CONFIRM_TIMEOUT_MS = 30 * 60 * 1000;

export interface RefundRequestSummary {
  id: string;
  status: 'PENDING' | 'REFUNDED' | 'REJECTED' | string;
  amount: number | string;
  reason: string;
  proofImageUrl?: string | null;
  adminNote?: string | null;
  processedAt?: string | null;
}

export interface BookingItem {
  id: string;
  roomId?: string;
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  guestsCount: number;
  roomsCount: number;
  totalPrice: number | string;
  status: string;
  paymentStatus: string;
  paymentMethod?: string | null;
  createdAt?: string;
  payment?: {
    method?: string;
    status?: string;
    submittedAt?: string | null;
    paidAt?: string | null;
  } | null;
  refundRequest?: RefundRequestSummary | null;
  room: {
    id: string;
    name: string;
    type: string;
    location: string;
    images?: Array<{ url: string }> | string[];
  };
}

interface BookingCardProps {
  booking: BookingItem;
  nowMs?: number;
  adminConfirmTimeoutMs?: number;
  onCancel?: (bookingId: string) => void;
  onPayNow?: (booking: BookingItem) => void;
  onOpenReview?: (roomId: string) => void;
  onRequestRefund?: (booking: BookingItem) => void;
  className?: string;
}

function formatHoldCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function getRefundBadgeStatus(refundStatus: string): string {
  if (refundStatus === 'REFUNDED') return 'REFUNDED';
  if (refundStatus === 'REJECTED') return 'REFUND_REJECTED';
  return 'REFUND_PENDING';
}

function formatPaymentMethod(method?: string | null): string {
  if (method === 'CASH') return 'Thanh toán tại lễ tân';
  if (method === 'VIETQR') return 'Chuyển khoản VietQR';
  if (method === 'WALLET') return 'Ví LuxStay';
  return method || '';
}

export const BookingCard: React.FC<BookingCardProps> = ({
  booking,
  nowMs = Date.now(),
  adminConfirmTimeoutMs = DEFAULT_ADMIN_CONFIRM_TIMEOUT_MS,
  onCancel,
  onPayNow,
  onOpenReview,
  onRequestRefund,
  className = '',
}) => {
  const checkIn = new Date(booking.checkInDate).toLocaleDateString('vi-VN');
  const checkOut = new Date(booking.checkOutDate).toLocaleDateString('vi-VN');

  const getThumbnail = (): string => {
    if (booking.room.images && booking.room.images.length > 0) {
      const first = booking.room.images[0];
      const rawUrl = typeof first === 'string' ? first : first.url;
      return normalizeImageUrl(rawUrl) || '/images/room1.jpg';
    }
    return '/images/room1.jpg';
  };

  // Đếm ngược 10 phút giữ phòng cho AWAITING_PAYMENT
  const createdTime = booking.createdAt ? new Date(booking.createdAt).getTime() : null;
  const hasValidCreatedAt = createdTime !== null && !Number.isNaN(createdTime);
  const remainingMs =
    booking.status === 'AWAITING_PAYMENT' && hasValidCreatedAt
      ? Math.max(0, createdTime + BOOKING_HOLD_TIME_MS - nowMs)
      : 0;
  const isPaymentExpired =
    booking.status === 'AWAITING_PAYMENT' && hasValidCreatedAt && remainingMs <= 0;

  // Đếm ngược chờ Admin duyệt VietQR cho AWAITING_CONFIRMATION
  const submittedTime = booking.payment?.submittedAt
    ? new Date(booking.payment.submittedAt).getTime()
    : null;
  const hasValidSubmittedAt = submittedTime !== null && !Number.isNaN(submittedTime);
  const confirmRemainingMs =
    booking.status === 'AWAITING_CONFIRMATION' &&
    booking.paymentMethod === 'VIETQR' &&
    hasValidSubmittedAt
      ? Math.max(0, submittedTime + adminConfirmTimeoutMs - nowMs)
      : 0;
  const isConfirmExpired =
    booking.status === 'AWAITING_CONFIRMATION' &&
    booking.paymentMethod === 'VIETQR' &&
    hasValidSubmittedAt &&
    confirmRemainingMs <= 0;

  const effectiveStatus = isPaymentExpired || isConfirmExpired ? 'CANCELLED' : booking.status;
  const canPay = effectiveStatus === 'AWAITING_PAYMENT' && booking.paymentStatus !== 'PAID';
  const isCancellable = ['PENDING', 'AWAITING_PAYMENT', 'AWAITING_CONFIRMATION'].includes(effectiveStatus);
  const isCompleted = effectiveStatus === 'COMPLETED';

  const isVietQRCancelled =
    effectiveStatus === 'CANCELLED' && booking.paymentMethod === 'VIETQR';
  const refundReq = booking.refundRequest;
  const canShowRefundAction =
    isVietQRCancelled &&
    booking.paymentStatus !== 'REFUNDED' &&
    (!refundReq || refundReq.status === 'PENDING' || refundReq.status === 'REJECTED');

  const getRefundButtonLabel = () => {
    if (!refundReq) return 'Yêu cầu hoàn tiền về ví';
    if (refundReq.status === 'REJECTED') return 'Gửi lại yêu cầu hoàn tiền';
    return 'Bổ sung biên lai';
  };

  return (
    <Card className={`booking-card ${className}`} padding="none">
      <div className="booking-card-inner">
        {/* Room Image */}
        <div className="booking-room-img-wrap">
          <img
            src={getThumbnail()}
            alt={booking.room.name}
            className="booking-room-img"
            onError={(e) => {
              (e.target as HTMLImageElement).src = '/images/room1.jpg';
            }}
          />
        </div>

        {/* Details */}
        <div className="booking-card-info">
          <div className="booking-card-header">
            <div>
              <div className="booking-code">Mã đơn: #{booking.id.slice(0, 8).toUpperCase()}</div>
              <h3 className="booking-room-name">
                <Link to={`/rooms/${booking.room?.id || booking.roomId}`}>{booking.room?.name || 'Phòng nghỉ'}</Link>
              </h3>
              <div className="booking-room-location">
                <FaMapMarkerAlt /> {booking.room.location} • {booking.room.type}
              </div>
            </div>

            <div className="booking-statuses">
              <StatusBadge status={effectiveStatus} />
              {effectiveStatus !== 'CANCELLED' && effectiveStatus !== 'AWAITING_PAYMENT' && (
                <StatusBadge status={booking.paymentStatus} />
              )}
              {effectiveStatus === 'CANCELLED' && refundReq && (
                <StatusBadge status={getRefundBadgeStatus(refundReq.status)} />
              )}
              {isVietQRCancelled && !refundReq && isConfirmExpired && (
                <StatusBadge status="REFUND_PENDING" />
              )}
              {canPay && remainingMs > 0 && (
                <span className="booking-hold-countdown" title="Đơn sẽ tự động hủy nếu quá 10 phút chưa thanh toán">
                  <FaClock /> Còn {formatHoldCountdown(remainingMs)}
                </span>
              )}
              {effectiveStatus === 'AWAITING_CONFIRMATION' &&
                booking.paymentMethod === 'VIETQR' &&
                confirmRemainingMs > 0 && (
                  <span
                    className="booking-confirm-countdown"
                    title="Nếu Admin không duyệt trong thời gian này, đơn sẽ tự hủy và chuyển sang hoàn tiền về Ví LuxStay"
                  >
                    <FaClock /> Chờ duyệt: còn {formatHoldCountdown(confirmRemainingMs)}
                  </span>
                )}
            </div>
          </div>

          <div className="booking-meta-grid">
            <div className="booking-meta-item">
              <FaCalendarAlt className="booking-meta-icon" />
              <div>
                <div className="meta-label">Nhận phòng - Trả phòng</div>
                <div className="meta-val">{checkIn} → {checkOut} ({booking.nightCount} đêm)</div>
              </div>
            </div>

            <div className="booking-meta-item">
              <FaUsers className="booking-meta-icon" />
              <div>
                <div className="meta-label">Số khách & Phòng</div>
                <div className="meta-val">{booking.guestsCount} khách • {booking.roomsCount} phòng</div>
              </div>
            </div>

            {booking.paymentMethod && (
              <div className="booking-meta-item">
                <FaCreditCard className="booking-meta-icon" />
                <div>
                  <div className="meta-label">Phương thức</div>
                  <div className="meta-val">{formatPaymentMethod(booking.paymentMethod)}</div>
                </div>
              </div>
            )}
          </div>

          {effectiveStatus === 'CONFIRMED' &&
            booking.paymentMethod === 'CASH' &&
            booking.paymentStatus === 'UNPAID' && (
              <div
                style={{
                  backgroundColor: '#ECFDF5',
                  border: '1px solid #A7F3D0',
                  color: '#065F46',
                  borderRadius: '10px',
                  padding: '10px 14px',
                  fontSize: '0.86rem',
                  marginBottom: '14px',
                }}
              >
                Phòng đã được xác nhận giữ chỗ. Quý khách thanh toán trực tiếp tại quầy lễ tân khi đến nhận phòng.
              </div>
            )}

          {effectiveStatus === 'CANCELLED' && refundReq && (
            <div className={`booking-refund-notice ${refundReq.status.toLowerCase()}`}>
              {refundReq.status === 'REFUNDED' && (
                <div>
                  Đã hoàn <strong>{new Intl.NumberFormat('vi-VN').format(Number(refundReq.amount))} ₫</strong> vào Ví LuxStay.{' '}
                  <Link to="/profile/wallet" className="refund-wallet-link">
                    Xem Ví LuxStay &rarr;
                  </Link>
                  {refundReq.adminNote && (
                    <div className="refund-note-text">Ghi chú: {refundReq.adminNote}</div>
                  )}
                </div>
              )}
              {refundReq.status === 'PENDING' && (
                <div>
                  Yêu cầu hoàn tiền đang chờ Quản trị viên đối soát giao dịch VietQR.
                  {refundReq.proofImageUrl ? ' (Đã đính kèm ảnh biên lai)' : ' Bạn có thể bổ sung ảnh biên lai để duyệt nhanh hơn.'}
                </div>
              )}
              {refundReq.status === 'REJECTED' && (
                <div>
                  Yêu cầu hoàn tiền bị từ chối.
                  {refundReq.adminNote && <div className="refund-note-text">Lý do: {refundReq.adminNote}</div>}
                </div>
              )}
            </div>
          )}

          <div className="booking-card-footer">
            <div className="booking-total-wrap">
              <span className="total-label">Tổng thanh toán:</span>
              <PriceTag price={booking.totalPrice} period="" size="md" />
            </div>

            <div className="booking-actions">
              {canPay && onPayNow && (
                <Button variant="accent" size="sm" onClick={() => onPayNow(booking)}>
                  Thanh toán ngay
                </Button>
              )}

              {canShowRefundAction && onRequestRefund && (
                <Button variant="outline" size="sm" onClick={() => onRequestRefund(booking)}>
                  <FaUndoAlt style={{ marginRight: '6px' }} />
                  {getRefundButtonLabel()}
                </Button>
              )}

              {isCompleted && onOpenReview && (
                <Button variant="outline" size="sm" onClick={() => onOpenReview(booking.room.id)}>
                  Đánh giá phòng
                </Button>
              )}

              {isCancellable && onCancel && (
                <Button variant="danger" size="sm" onClick={() => onCancel(booking.id)}>
                  Hủy đặt phòng
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
};
