import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FaWallet, FaArrowDown, FaArrowUp, FaHistory } from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { PageHeader } from '../../components/layout/PageHeader';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Skeleton } from '../../components/feedback/Skeleton';
import { EmptyState } from '../../components/feedback/EmptyState';
import './Wallet.css';

interface WalletTransactionItem {
  id: string;
  type: 'REFUND' | 'BOOKING_PAYMENT' | string;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  bookingId?: string | null;
  description: string;
  createdAt: string;
}

export const Wallet: React.FC = () => {
  const navigate = useNavigate();
  const [balance, setBalance] = useState<number>(0);
  const [transactions, setTransactions] = useState<WalletTransactionItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    void fetchWallet();
  }, []);

  const fetchWallet = async () => {
    try {
      setIsLoading(true);
      setErrorMsg('');
      const res = await apiClient.get('/wallet');
      if (res.data?.success) {
        setBalance(Number(res.data.data.wallet?.balance || 0));
        setTransactions(res.data.data.transactions || []);
      }
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || 'Không thể tải thông tin Ví LuxStay.');
    } finally {
      setIsLoading(false);
    }
  };

  const formatMoney = (val: number) => `${new Intl.NumberFormat('vi-VN').format(val)} ₫`;

  return (
    <div className="container wallet-page" style={{ maxWidth: '860px' }}>
      <PageHeader
        title="Ví LuxStay"
        subtitle="Số dư hoàn tiền và thanh toán nhanh các đơn đặt phòng mới"
        showBack
        backUrl="/profile"
      />

      {errorMsg && <div className="booking-error-banner">{errorMsg}</div>}

      {isLoading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <Skeleton height="160px" borderRadius="18px" />
          <Skeleton height="260px" borderRadius="16px" />
        </div>
      ) : (
        <>
          <div className="wallet-balance-card">
            <div>
              <div className="wallet-balance-label">
                <FaWallet /> SỐ DƯ KHẢ DỤNG
              </div>
              <div className="wallet-balance-amount">{formatMoney(balance)}</div>
              <div className="wallet-balance-note">
                Tiền hoàn từ đơn VietQR bị hủy sẽ được cộng trực tiếp vào đây để thanh toán tức thì.
              </div>
            </div>

            <div className="wallet-balance-actions">
              <Link to="/rooms">
                <Button variant="accent" size="md">
                  Đặt phòng ngay
                </Button>
              </Link>
              <Link to="/history">
                <Button variant="outline" size="md" style={{ borderColor: 'rgba(255,255,255,0.4)', color: '#fff' }}>
                  Tra cứu đặt phòng
                </Button>
              </Link>
            </div>
          </div>

          <h3 className="wallet-section-title">Lịch sử biến động số dư</h3>

          {transactions.length === 0 ? (
            <EmptyState
              icon={<FaHistory />}
              title="Chưa có giao dịch ví nào"
              description="Khi đơn đặt phòng VietQR được hoàn tiền hoặc bạn thanh toán bằng Ví LuxStay, lịch sử giao dịch sẽ hiển thị tại đây."
              actionText="Khám phá phòng nghỉ"
              onAction={() => navigate('/rooms')}
            />
          ) : (
            <Card padding="none">
              <div className="wallet-tx-list">
                {transactions.map((tx) => {
                  const isPositive = tx.type === 'REFUND';
                  return (
                    <div key={tx.id} className="wallet-tx-item">
                      <div className="wallet-tx-left">
                        <div className={`wallet-tx-icon ${isPositive ? 'refund' : 'payment'}`}>
                          {isPositive ? <FaArrowDown /> : <FaArrowUp />}
                        </div>
                        <div>
                          <div className="wallet-tx-desc">{tx.description}</div>
                          <div className="wallet-tx-meta">
                            {new Date(tx.createdAt).toLocaleString('vi-VN')} •{' '}
                            {isPositive ? 'Hoàn tiền về ví' : 'Thanh toán đặt phòng'}
                          </div>
                        </div>
                      </div>

                      <div className="wallet-tx-right">
                        <div className={`wallet-tx-amount ${isPositive ? 'positive' : 'negative'}`}>
                          {isPositive ? '+' : '-'}{formatMoney(tx.amount)}
                        </div>
                        <div className="wallet-tx-balance-after">
                          Số dư: {formatMoney(tx.balanceAfter)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
};
