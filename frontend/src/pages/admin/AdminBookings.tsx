import React, { useEffect, useState } from 'react';
import {
  FaCalendarCheck,
  FaCheckCircle,
  FaFlagCheckered,
  FaMoneyBillWave,
  FaSearch,
  FaTimesCircle,
} from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { PriceTag } from '../../components/ui/PriceTag';
import { Skeleton } from '../../components/feedback/Skeleton';
import { ActionMenu, type ActionMenuItem } from '../../components/admin/ActionMenu';
import './Admin.css';

const STATUS_FILTERS = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'AWAITING_PAYMENT', label: 'Chờ thanh toán' },
  { value: 'AWAITING_CONFIRMATION', label: 'Chờ xác nhận' },
  { value: 'CONFIRMED', label: 'Đã xác nhận' },
  { value: 'COMPLETED', label: 'Đã hoàn thành' },
  { value: 'CANCELLED', label: 'Đã hủy' },
];

export const AdminBookings: React.FC = () => {
  const [bookings, setBookings] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [cancelConfirmBooking, setCancelConfirmBooking] = useState<any | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  useEffect(() => {
    fetchBookings();
  }, [statusFilter]);

  const fetchBookings = async () => {
    setIsLoading(true);
    try {
      const url = statusFilter ? `/bookings?status=${statusFilter}` : '/bookings';
      const res = await apiClient.get(url);
      if (res.data?.success) {
        setBookings(res.data.data.bookings || []);
      }
    } catch (err) {
      console.error('Error fetching bookings:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const submitStatusUpdate = async (
    bookingId: string,
    newStatus: string,
    reason?: string
  ) => {
    setUpdatingId(bookingId);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiClient.put(`/bookings/${bookingId}/status`, {
        status: newStatus,
        ...(reason ? { reason } : {}),
      });
      if (res.data?.success) {
        const updatedBooking = res.data.data?.booking;
        if (res.data.data?.autoRefunded) {
          setSuccessMsg(
            res.data.message ||
              'Đã hủy đơn và tự động hoàn 100% tiền về Ví LuxStay của khách hàng.'
          );
        }
        setBookings((prev) => {
          const merged = prev.map((b) =>
            b.id === bookingId
              ? {
                  ...b,
                  ...(updatedBooking || {}),
                  status: updatedBooking?.status || newStatus,
                  paymentStatus: updatedBooking?.paymentStatus ?? b.paymentStatus,
                }
              : b
          );
          return statusFilter
            ? merged.filter((b) => b.status === statusFilter)
            : merged;
        });
        setCancelConfirmBooking(null);
        setCancelReason('');
      }
    } catch (err: any) {
      console.error('Error updating status:', err);
      setErrorMsg(
        err?.response?.data?.message || 'Không thể cập nhật trạng thái đơn đặt phòng.'
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const handleUpdateStatus = async (bookingId: string, newStatus: string) => {
    const target = bookings.find((b) => b.id === bookingId);
    if (
      newStatus === 'CANCELLED' &&
      target?.status === 'CONFIRMED' &&
      target?.paymentStatus === 'PAID'
    ) {
      setCancelConfirmBooking(target);
      setCancelReason('');
      setErrorMsg('');
      return;
    }

    await submitStatusUpdate(bookingId, newStatus);
  };

  const handleMarkAsPaid = async (bookingId: string) => {
    setUpdatingId(bookingId);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const res = await apiClient.put(`/bookings/${bookingId}/mark-paid`);
      if (res.data?.success) {
        const updatedBooking = res.data.data?.booking;
        setSuccessMsg(res.data.message || 'Đã xác nhận thu tiền tại lễ tân thành công.');
        setBookings((prev) =>
          prev.map((b) =>
            b.id === bookingId
              ? {
                  ...b,
                  ...(updatedBooking || {}),
                  paymentStatus: updatedBooking?.paymentStatus || 'PAID',
                  payment: updatedBooking?.payment || { ...b.payment, status: 'PAID' },
                }
              : b
          )
        );
      }
    } catch (err: any) {
      console.error('Error marking booking as paid:', err);
      setErrorMsg(
        err?.response?.data?.message || 'Không thể xác nhận thu tiền tại lễ tân.'
      );
    } finally {
      setUpdatingId(null);
    }
  };

  const filtered = bookings.filter((b) => {
    const code = b.id.toLowerCase();
    const guest = (b.user?.name || '').toLowerCase();
    const email = (b.user?.email || '').toLowerCase();
    const room = (b.room?.name || '').toLowerCase();
    const q = searchTerm.toLowerCase();
    return code.includes(q) || guest.includes(q) || email.includes(q) || room.includes(q);
  });

  return (
    <div className="admin-page">
      <div className="admin-header-row">
        <div>
          <h1 className="admin-page-title">Quản Lý Đặt Phòng</h1>
          <p className="admin-page-subtitle">Theo dõi và cập nhật trạng thái đơn đặt phòng của khách hàng</p>
        </div>
      </div>

      {errorMsg && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: 'var(--radius-md)',
            marginBottom: '18px',
            fontWeight: 600,
            backgroundColor: '#FEF2F2',
            color: '#991B1B',
            border: '1px solid #FECACA',
          }}
        >
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: 'var(--radius-md)',
            marginBottom: '18px',
            fontWeight: 600,
            backgroundColor: '#ECFDF5',
            color: '#065F46',
            border: '1px solid #A7F3D0',
          }}
        >
          {successMsg}
        </div>
      )}

      <div className="admin-toolbar">
        <div className="admin-search-wrap">
          <FaSearch className="admin-search-icon" />
          <input
            type="text"
            placeholder="Tìm theo mã đơn, tên khách, email, tên phòng..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="admin-search-input"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="admin-select"
        >
          {STATUS_FILTERS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      <Card padding="none" className="admin-table-card">
        <div className="admin-table-responsive">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Mã đơn</th>
                <th>Khách hàng</th>
                <th>Phòng</th>
                <th>Thời gian</th>
                <th>Tổng tiền</th>
                <th>Thanh toán</th>
                <th>Trạng thái</th>
                <th className="admin-actions-col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                [1, 2, 3, 4].map((n) => (
                  <tr key={n}>
                    <td colSpan={8}>
                      <Skeleton height="36px" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
                    <FaCalendarCheck size={32} style={{ color: 'var(--text-light)', marginBottom: '8px' }} />
                    <p>Không có đơn đặt phòng nào</p>
                  </td>
                </tr>
              ) : (
                filtered.map((b) => {
                  const rowActions: ActionMenuItem[] = [];

                  if (['AWAITING_PAYMENT', 'PENDING', 'AWAITING_CONFIRMATION'].includes(b.status)) {
                    rowActions.push({
                      key: 'confirm',
                      label: b.paymentMethod === 'CASH' ? 'Xác nhận giữ phòng' : 'Xác nhận đơn',
                      icon: <FaCheckCircle />,
                      variant: 'success',
                      onClick: () => void handleUpdateStatus(b.id, 'CONFIRMED'),
                    });
                  }

                  if (
                    (b.status === 'CONFIRMED' || b.status === 'COMPLETED') &&
                    b.paymentMethod === 'CASH' &&
                    b.paymentStatus !== 'PAID' &&
                    b.paymentStatus !== 'REFUNDED'
                  ) {
                    rowActions.push({
                      key: 'mark-paid',
                      label: 'Đã thu tiền tại lễ tân',
                      icon: <FaMoneyBillWave />,
                      variant: 'accent',
                      onClick: () => void handleMarkAsPaid(b.id),
                    });
                  }

                  if (b.status === 'CONFIRMED') {
                    rowActions.push({
                      key: 'complete',
                      label: 'Đánh dấu hoàn thành',
                      icon: <FaFlagCheckered />,
                      onClick: () => void handleUpdateStatus(b.id, 'COMPLETED'),
                    });
                  }

                  if (
                    b.status !== 'COMPLETED' &&
                    b.status !== 'CANCELLED' &&
                    b.paymentStatus !== 'REFUNDED'
                  ) {
                    rowActions.push({
                      key: 'cancel',
                      label: 'Hủy đơn',
                      icon: <FaTimesCircle />,
                      variant: 'danger',
                      dividerBefore: rowActions.length > 0,
                      onClick: () => void handleUpdateStatus(b.id, 'CANCELLED'),
                    });
                  }

                  return (
                    <tr key={b.id}>
                      <td style={{ fontWeight: 700, fontFamily: 'monospace' }}>
                        #{b.id.slice(0, 8).toUpperCase()}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{b.user?.name || 'Khách'}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                          {b.user?.email} {b.user?.phone ? `• ${b.user.phone}` : ''}
                        </div>
                      </td>
                      <td style={{ fontWeight: 500 }}>{b.room?.name}</td>
                      <td>
                        <div style={{ fontSize: '0.85rem' }}>
                          {new Date(b.checkInDate).toLocaleDateString('vi-VN')} →{' '}
                          {new Date(b.checkOutDate).toLocaleDateString('vi-VN')}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                          {b.nightCount} đêm • {b.guestsCount} khách
                        </div>
                      </td>
                      <td>
                        <PriceTag price={b.totalPrice} period="" size="sm" />
                      </td>
                      <td>
                        <StatusBadge status={b.paymentStatus || 'UNPAID'} />
                        {b.paymentMethod === 'VIETQR' && (
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '4px', fontFamily: 'monospace' }}>
                            CK: LUX{b.id.slice(-6).toUpperCase()}
                          </div>
                        )}
                        {b.paymentMethod === 'CASH' && (
                          <div style={{ fontSize: '0.72rem', color: '#047857', marginTop: '4px', fontWeight: 600 }}>
                            Tại lễ tân
                          </div>
                        )}
                        {b.paymentMethod === 'WALLET' && (
                          <div style={{ fontSize: '0.72rem', color: '#B45309', marginTop: '4px', fontWeight: 600 }}>
                            Ví LuxStay
                          </div>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={b.status} />
                      </td>
                      <td className="admin-actions-col">
                        <ActionMenu
                          items={rowActions}
                          isLoading={updatingId === b.id}
                          disabled={updatingId === b.id}
                          ariaLabel={`Thao tác đơn #${b.id.slice(0, 8).toUpperCase()}`}
                        />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Modal xác nhận hủy đơn đã thanh toán → tự hoàn 100% về Ví LuxStay */}
      <Modal
        isOpen={!!cancelConfirmBooking}
        onClose={() => setCancelConfirmBooking(null)}
        title="Xác Nhận Hủy Đơn & Hoàn Tiền Về Ví"
        maxWidth="480px"
      >
        {cancelConfirmBooking && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitStatusUpdate(
                cancelConfirmBooking.id,
                'CANCELLED',
                cancelReason.trim() || undefined
              );
            }}
          >
            <div
              style={{
                background: '#FFFBEB',
                border: '1px solid #FDE68A',
                color: '#92400E',
                borderRadius: 'var(--radius-md)',
                padding: '12px 16px',
                marginBottom: '16px',
                fontSize: '0.9rem',
                lineHeight: 1.5,
              }}
            >
              Đơn <strong>#{cancelConfirmBooking.id.slice(0, 8).toUpperCase()}</strong> của{' '}
              <strong>{cancelConfirmBooking.user?.name || 'Khách hàng'}</strong> đã được thanh toán.
              Khi hủy đơn này, hệ thống sẽ <strong>tự động hoàn 100% số tiền (
              {new Intl.NumberFormat('vi-VN').format(Number(cancelConfirmBooking.totalPrice || 0))} ₫)</strong>{' '}
              vào <strong>Ví LuxStay</strong> của khách hàng ngay lập tức.
            </div>

            <div style={{ marginBottom: '18px' }}>
              <label
                style={{
                  display: 'block',
                  fontSize: '0.88rem',
                  fontWeight: 600,
                  marginBottom: '6px',
                  color: 'var(--primary)',
                }}
              >
                Lý do hủy đơn (gửi kèm thông báo & email cho khách)
              </label>
              <textarea
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                maxLength={500}
                placeholder="Ví dụ: Phòng bảo trì đột xuất, khách đề nghị hủy..."
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border)',
                  fontFamily: 'inherit',
                  fontSize: '0.9rem',
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCancelConfirmBooking(null)}
              >
                Quay lại
              </Button>
              <Button
                type="submit"
                variant="danger"
                isLoading={updatingId === cancelConfirmBooking.id}
              >
                Xác nhận hủy & Hoàn 100% về Ví
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
