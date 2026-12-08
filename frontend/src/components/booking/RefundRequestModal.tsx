import React, { useEffect, useState } from 'react';
import { FaCloudUploadAlt, FaUndoAlt } from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { normalizeImageUrl } from '../../utils/image';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import type { BookingItem } from './BookingCard';

interface RefundRequestModalProps {
  isOpen: boolean;
  booking: BookingItem | null;
  onClose: () => void;
  onSuccess: () => void;
}

export const RefundRequestModal: React.FC<RefundRequestModalProps> = ({
  isOpen,
  booking,
  onClose,
  onSuccess,
}) => {
  const [reason, setReason] = useState('');
  const [proofImageUrl, setProofImageUrl] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!isOpen || !booking) return;
    setReason(
      booking.refundRequest?.reason ||
        'Đã chuyển khoản VietQR nhưng đơn bị hủy, yêu cầu hoàn tiền về Ví LuxStay'
    );
    setProofImageUrl(booking.refundRequest?.proofImageUrl || '');
    setErrorMsg('');
  }, [isOpen, booking]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setErrorMsg('');
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append('proof', file);
      const res = await apiClient.post('/upload/proof', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      if (res.data?.success && res.data?.data?.proofImageUrl) {
        setProofImageUrl(res.data.data.proofImageUrl);
      } else {
        setErrorMsg(res.data?.message || 'Không thể tải ảnh biên lai.');
      }
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || 'Lỗi khi tải ảnh biên lai (chỉ nhận jpg, png, webp <= 10MB).');
    } finally {
      setIsUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!booking) return;

    setErrorMsg('');
    setIsSubmitting(true);
    try {
      const res = await apiClient.post('/refunds', {
        bookingId: booking.id,
        reason: reason.trim() || undefined,
        proofImageUrl: proofImageUrl || undefined,
      });
      if (res.data?.success) {
        onSuccess();
        onClose();
      } else {
        setErrorMsg(res.data?.message || 'Không thể gửi yêu cầu hoàn tiền.');
      }
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || 'Không thể gửi yêu cầu hoàn tiền.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!booking) return null;

  const shortCode = booking.id.slice(0, 8).toUpperCase();
  const transferCode = `LUX${booking.id.slice(-6).toUpperCase()}`;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Yêu Cầu Hoàn Tiền Về Ví LuxStay"
      maxWidth="520px"
    >
      <form onSubmit={handleSubmit}>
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
            Đơn: <strong>#{shortCode}</strong> • Nội dung CK: <strong>{transferCode}</strong>
          </div>
          <div style={{ marginTop: '4px' }}>
            Số tiền dự kiến hoàn:{' '}
            <strong style={{ color: 'var(--primary)' }}>
              {new Intl.NumberFormat('vi-VN').format(Number(booking.totalPrice || 0))} ₫
            </strong>
          </div>
        </div>

        {errorMsg && (
          <div className="booking-error-banner" style={{ marginBottom: '14px' }}>
            {errorMsg}
          </div>
        )}

        <div style={{ marginBottom: '16px' }}>
          <label
            style={{
              display: 'block',
              fontSize: '0.88rem',
              fontWeight: 600,
              color: 'var(--primary)',
              marginBottom: '6px',
            }}
          >
            Ghi chú / Lý do hoàn tiền
          </label>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={500}
            placeholder="Nhập thông tin hoặc thời gian bạn đã chuyển khoản..."
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border)',
              fontFamily: 'inherit',
              fontSize: '0.9rem',
              resize: 'vertical',
            }}
          />
        </div>

        <div style={{ marginBottom: '20px' }}>
          <label
            style={{
              display: 'block',
              fontSize: '0.88rem',
              fontWeight: 600,
              color: 'var(--primary)',
              marginBottom: '6px',
            }}
          >
            Ảnh biên lai chuyển khoản (khuyến khích để Admin duyệt nhanh)
          </label>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '9px 14px',
              borderRadius: 'var(--radius-md)',
              border: '1px dashed var(--accent)',
              background: 'rgba(212, 175, 55, 0.08)',
              color: 'var(--primary)',
              fontSize: '0.88rem',
              fontWeight: 600,
              cursor: isUploading ? 'not-allowed' : 'pointer',
            }}
          >
            <FaCloudUploadAlt />
            <span>{isUploading ? 'Đang tải ảnh lên...' : 'Chọn ảnh chụp giao dịch'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              disabled={isUploading}
              style={{ display: 'none' }}
            />
          </label>

          {proofImageUrl && (
            <div style={{ marginTop: '12px' }}>
              <img
                src={normalizeImageUrl(proofImageUrl)}
                alt="Biên lai chuyển khoản"
                style={{
                  maxHeight: '180px',
                  borderRadius: 'var(--radius-md)',
                  border: '1px solid var(--border)',
                  objectFit: 'contain',
                }}
              />
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
          <Button type="button" variant="outline" onClick={onClose}>
            Đóng
          </Button>
          <Button
            type="submit"
            variant="accent"
            isLoading={isSubmitting}
            disabled={isUploading}
          >
            <FaUndoAlt style={{ marginRight: '6px' }} />
            {booking.refundRequest?.status === 'PENDING' ? 'Cập nhật yêu cầu' : 'Gửi yêu cầu hoàn tiền'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
