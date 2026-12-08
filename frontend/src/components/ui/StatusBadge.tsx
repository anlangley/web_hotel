import React from 'react';
import { Badge } from './Badge';

interface StatusBadgeProps {
  status: string;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, className = '' }) => {
  const normalized = status.toUpperCase();

  const getStatusConfig = (): { label: string; variant: 'success' | 'warning' | 'danger' | 'info' | 'gray' } => {
    switch (normalized) {
      case 'CONFIRMED':
        return { label: 'Đã xác nhận', variant: 'success' };
      case 'PAID':
        return { label: 'Đã thanh toán', variant: 'success' };
      case 'AWAITING_CONFIRMATION':
        return { label: 'Chờ xác nhận', variant: 'info' };
      case 'AWAITING_PAYMENT':
        return { label: 'Chờ thanh toán', variant: 'warning' };
      case 'PENDING':
        return { label: 'Chờ xử lý', variant: 'warning' };
      case 'UNPAID':
        return { label: 'Chưa thanh toán', variant: 'warning' };
      case 'COMPLETED':
        return { label: 'Đã hoàn thành', variant: 'info' };
      case 'CANCELLED':
        return { label: 'Đã hủy', variant: 'danger' };
      case 'REFUNDED':
        return { label: 'Đã hoàn tiền về ví', variant: 'success' };
      case 'REFUND_REQUIRED':
        return { label: 'Chờ hoàn tiền', variant: 'warning' };
      case 'REFUND_PENDING':
        return { label: 'Đang chờ hoàn tiền', variant: 'warning' };
      case 'REFUND_REJECTED':
        return { label: 'Từ chối hoàn tiền', variant: 'danger' };
      case 'WALLET':
        return { label: 'Ví LuxStay', variant: 'info' };
      case 'AVAILABLE':
        return { label: 'Còn phòng', variant: 'success' };
      case 'MAINTENANCE':
        return { label: 'Bảo trì', variant: 'warning' };
      case 'BOOKED':
        return { label: 'Hết phòng', variant: 'danger' };
      default:
        return { label: status, variant: 'gray' };
    }
  };

  const { label, variant } = getStatusConfig();

  return (
    <Badge variant={variant} size="sm" className={className}>
      {label}
    </Badge>
  );
};
