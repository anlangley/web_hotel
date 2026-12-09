import React, { useEffect, useState } from 'react';
import { FaCheck, FaEye, FaSearch, FaTimes, FaUndoAlt } from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { normalizeImageUrl } from '../../utils/image';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { PriceTag } from '../../components/ui/PriceTag';
import { Modal } from '../../components/ui/Modal';
import { Skeleton } from '../../components/feedback/Skeleton';
import { ActionMenu, type ActionMenuItem } from '../../components/admin/ActionMenu';
import './Admin.css';

interface AdminRefundItem {
  id: string;
  bookingId: string;
  transferCode: string;
  amount: number;
  reason: string;
  proofImageUrl?: string | null;
  status: 'PENDING' | 'REFUNDED' | 'REJECTED' | string;
  adminNote?: string | null;
  processedAt?: string | null;
  createdAt: string;
  user: {
    id: string;
    name: string;
    email: string;
    phone?: string | null;
  };
  booking: {
    id: string;
    checkInDate: string;
    checkOutDate: string;
    totalPrice: number | string;
    status: string;
    paymentStatus: string;
    room: {
      id: string;
      name: string;
    };
  };
}

const REFUND_FILTERS = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'PENDING', label: 'Đang chờ xử lý' },
  { value: 'REFUNDED', label: 'Đã hoàn tiền về ví' },
  { value: 'REJECTED', label: 'Đã từ chối' },
];

function getBadgeStatus(status: string): string {
  if (status === 'REFUNDED') return 'REFUNDED';
  if (status === 'REJECTED') return 'REFUND_REJECTED';
  return 'REFUND_PENDING';
}

export const AdminRefunds: React.FC = () => {
  const [refunds, setRefunds] = useState<AdminRefundItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [bannerMsg, setBannerMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Process modal
  const [selectedRefund, setSelectedRefund] = useState<AdminRefundItem | null>(null);
  const [processAction, setProcessAction] = useState<'REFUNDED' | 'REJECTED'>('REFUNDED');
  const [adminNote, setAdminNote] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [modalError, setModalError] = useState('');

  // Image preview modal
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    void fetchRefunds();
  }, [statusFilter]);

  const fetchRefunds = async () => {
    setIsLoading(true);
    try {
      const url = statusFilter ? `/refunds?status=${statusFilter}` : '/refunds';
      const res = await apiClient.get(url);
      if (res.data?.success) {
        setRefunds(res.data.data.refundRequests || []);
      }
    } catch (err) {
      console.error('Error fetching refunds:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const openProcessModal = (item: AdminRefundItem, action: 'REFUNDED' | 'REJECTED') => {
    setSelectedRefund(item);
    setProcessAction(action);
    setAdminNote('');
    setModalError('');
  };

  const handleProcessSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRefund) return;

    if (processAction === 'REJECTED' && !adminNote.trim()) {
      setModalError('Vui lòng nhập lý do từ chối hoàn tiền.');
      return;
    }

    setIsProcessing(true);
    setModalError('');
    try {
      const res = await apiClient.put(`/refunds/${selectedRefund.id}/process`, {
        action: processAction,
        adminNote: adminNote.trim() || undefined,
      });

      if (res.data?.success) {
        setBannerMsg({
          type: 'success',
          text:
            processAction === 'REFUNDED'
              ? `Đã hoàn ${new Intl.NumberFormat('vi-VN').format(selectedRefund.amount)} ₫ vào Ví LuxStay của ${selectedRefund.user.name}.`
              : `Đã từ chối yêu cầu hoàn tiền cho đơn #${selectedRefund.bookingId.slice(0, 8).toUpperCase()}.`,
        });
        setSelectedRefund(null);
        void fetchRefunds();
      } else {
        setModalError(res.data?.message || 'Không thể xử lý yêu cầu hoàn tiền.');
      }
    } catch (err: any) {
      setModalError(err?.response?.data?.message || 'Có lỗi xảy ra khi xử lý yêu cầu hoàn tiền.');
    } finally {
      setIsProcessing(false);
    }
  };

  const filtered = refunds.filter((r) => {
    const q = searchTerm.toLowerCase().trim();
    if (!q) return true;
    return (
      r.bookingId.toLowerCase().includes(q) ||
      r.transferCode.toLowerCase().includes(q) ||
      (r.user?.name || '').toLowerCase().includes(q) ||
      (r.user?.email || '').toLowerCase().includes(q) ||
      (r.booking?.room?.name || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="admin-page">
      <div className="admin-header-row">
        <div>
          <h1 className="admin-page-title">Quản Lý Hoàn Tiền Ví LuxStay</h1>
          <p className="admin-page-subtitle">
            Đối soát giao dịch VietQR của các đơn bị hủy/quá hạn duyệt và cộng tiền hoàn về Ví LuxStay
          </p>
        </div>
      </div>

      {bannerMsg && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: 'var(--radius-md)',
            marginBottom: '18px',
            fontWeight: 600,
            backgroundColor: bannerMsg.type === 'success' ? '#ECFDF5' : '#FEF2F2',
            color: bannerMsg.type === 'success' ? '#065F46' : '#991B1B',
            border: `1px solid ${bannerMsg.type === 'success' ? '#A7F3D0' : '#FECACA'}`,
          }}
        >
          {bannerMsg.text}
        </div>
      )}

      <div className="admin-toolbar">
        <div className="admin-search-wrap">
          <FaSearch className="admin-search-icon" />
          <input
            type="text"
            placeholder="Tìm theo mã đơn, mã CK LUX..., tên hoặc email khách..."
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
          {REFUND_FILTERS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      </div>

      <Card padding="none" className="admin-table-card">
        <div className="admin-table-responsive">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Đơn & Mã CK</th>
                <th>Khách hàng</th>
                <th>Phòng</th>
                <th>Số tiền hoàn</th>
                <th>Lý do & Biên lai</th>
                <th>Trạng thái</th>
                <th className="admin-actions-col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                [1, 2, 3].map((n) => (
                  <tr key={n}>
                    <td colSpan={7}>
                      <Skeleton height="38px" />
                    </td>
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
                    <FaUndoAlt size={30} style={{ color: 'var(--text-light)', marginBottom: '8px' }} />
                    <p>Chưa có yêu cầu hoàn tiền nào</p>
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const rowActions: ActionMenuItem[] = [];

                  if (r.proofImageUrl) {
                    rowActions.push({
                      key: 'preview',
                      label: 'Xem ảnh biên lai',
                      icon: <FaEye />,
                      onClick: () => setPreviewUrl(normalizeImageUrl(r.proofImageUrl)),
                    });
                  }

                  if (r.status === 'PENDING') {
                    rowActions.push({
                      key: 'approve',
                      label: 'Hoàn tiền về Ví LuxStay',
                      icon: <FaCheck />,
                      variant: 'success',
                      onClick: () => openProcessModal(r, 'REFUNDED'),
                    });
                    rowActions.push({
                      key: 'reject',
                      label: 'Từ chối hoàn tiền',
                      icon: <FaTimes />,
                      variant: 'danger',
                      dividerBefore: true,
                      onClick: () => openProcessModal(r, 'REJECTED'),
                    });
                  }

                  return (
                    <tr key={r.id}>
                      <td>
                        <div style={{ fontWeight: 700, fontFamily: 'monospace' }}>
                          #{r.bookingId.slice(0, 8).toUpperCase()}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--accent-dark)', fontWeight: 700, fontFamily: 'monospace' }}>
                          CK: {r.transferCode}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.user?.name}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                          {r.user?.email} {r.user?.phone ? `• ${r.user.phone}` : ''}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 500 }}>{r.booking?.room?.name}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                          {new Date(r.createdAt).toLocaleString('vi-VN')}
                        </div>
                      </td>
                      <td>
                        <PriceTag price={r.amount} period="" size="sm" />
                      </td>
                      <td style={{ maxWidth: '260px' }}>
                        <div style={{ fontSize: '0.83rem', color: 'var(--text-primary)' }}>{r.reason}</div>
                        {r.proofImageUrl && (
                          <div
                            style={{
                              marginTop: '4px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '0.74rem',
                              fontWeight: 600,
                              color: '#1D4ED8',
                            }}
                          >
                            <FaEye /> Đã đính kèm biên lai
                          </div>
                        )}
                        {r.adminNote && (
                          <div style={{ marginTop: '4px', fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                            Ghi chú: {r.adminNote}
                          </div>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={getBadgeStatus(r.status)} />
                        {r.status !== 'PENDING' && (
                          <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
                            {r.processedAt ? new Date(r.processedAt).toLocaleString('vi-VN') : 'Đã xử lý'}
                          </div>
                        )}
                      </td>
                      <td className="admin-actions-col">
                        <ActionMenu
                          items={rowActions}
                          ariaLabel={`Thao tác hoàn tiền #${r.bookingId.slice(0, 8).toUpperCase()}`}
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

      {/* Process Modal */}
      <Modal
        isOpen={!!selectedRefund}
        onClose={() => setSelectedRefund(null)}
        title={
          processAction === 'REFUNDED'
            ? 'Xác Nhận Hoàn Tiền Về Ví LuxStay'
            : 'Từ Chối Yêu Cầu Hoàn Tiền'
        }
        maxWidth="480px"
      >
        {selectedRefund && (
          <form onSubmit={handleProcessSubmit}>
            <div
              style={{
                background: 'var(--surface-warm)',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-md)',
                padding: '12px 16px',
                marginBottom: '16px',
                fontSize: '0.9rem',
              }}
            >
              <div>
                Khách hàng: <strong>{selectedRefund.user.name}</strong> ({selectedRefund.user.email})
              </div>
              <div style={{ marginTop: '4px' }}>
                Mã đơn: <strong>#{selectedRefund.bookingId.slice(0, 8).toUpperCase()}</strong> • Nội dung CK:{' '}
                <strong>{selectedRefund.transferCode}</strong>
              </div>
              <div style={{ marginTop: '4px' }}>
                Số tiền hoàn về ví:{' '}
                <strong style={{ color: '#059669' }}>
                  {new Intl.NumberFormat('vi-VN').format(selectedRefund.amount)} ₫
                </strong>
              </div>
            </div>

            {modalError && (
              <div className="booking-error-banner" style={{ marginBottom: '14px' }}>
                {modalError}
              </div>
            )}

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
                {processAction === 'REJECTED'
                  ? 'Lý do từ chối (bắt buộc) *'
                  : 'Ghi chú đối soát (tùy chọn)'}
              </label>
              <textarea
                rows={3}
                value={adminNote}
                onChange={(e) => setAdminNote(e.target.value)}
                maxLength={500}
                placeholder={
                  processAction === 'REJECTED'
                    ? 'Ví dụ: Không tìm thấy giao dịch tương ứng trên sao kê MB Bank...'
                    : 'Ví dụ: Đã đối soát giao dịch MB Bank...'
                }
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
              <Button type="button" variant="outline" onClick={() => setSelectedRefund(null)}>
                Hủy
              </Button>
              <Button
                type="submit"
                variant={processAction === 'REFUNDED' ? 'accent' : 'danger'}
                isLoading={isProcessing}
              >
                {processAction === 'REFUNDED' ? 'Xác nhận hoàn về Ví' : 'Xác nhận từ chối'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Proof Image Preview Modal */}
      <Modal
        isOpen={!!previewUrl}
        onClose={() => setPreviewUrl(null)}
        title="Ảnh Biên Lai Chuyển Khoản"
        maxWidth="620px"
      >
        {previewUrl && (
          <div style={{ textAlign: 'center' }}>
            <img
              src={previewUrl}
              alt="Biên lai chuyển khoản"
              style={{
                maxWidth: '100%',
                maxHeight: '70vh',
                borderRadius: 'var(--radius-md)',
                objectFit: 'contain',
              }}
            />
          </div>
        )}
      </Modal>
    </div>
  );
};
