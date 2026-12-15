import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import {
  FaCheckCircle,
  FaQrcode,
  FaMoneyBillWave,
  FaCalendarAlt,
  FaShieldAlt,
  FaClock,
  FaCopy,
  FaCheck,
  FaExclamationTriangle,
  FaInfoCircle,
  FaWallet,
  FaKey,
} from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { BOOKING_HOLD_TIME_MS } from '../../components/booking/BookingCard';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { PriceTag } from '../../components/ui/PriceTag';
import { Modal } from '../../components/ui/Modal';
import { Skeleton } from '../../components/feedback/Skeleton';
import './Booking.css';

interface VietQRData {
  qrCodeUrl: string;
  amount: number;
  bankId: string;
  accountNo: string;
  accountName: string;
  description: string;
  bookingId: string;
}

const PAYMENT_METHODS = [
  {
    id: 'vietqr' as const,
    apiCode: 'VIETQR' as const,
    name: 'Chuyển khoản nhanh VietQR — MB Bank (Tự động xác nhận)',
    desc: 'Quét mã QR ngay tại trang bằng App ngân hàng bất kỳ hoặc Ví MoMo. SePay tự động đối soát trong 3–10 giây.',
    badge: 'Khuyên Dùng',
    icon: <FaQrcode size={26} color="#005BAA" />,
  },
  {
    id: 'sepay_pg' as const,
    apiCode: 'VIETQR' as const,
    name: 'Cổng thanh toán SePay Gateway (Chuyển hướng)',
    desc: 'Chuyển sang cổng thanh toán chính thức của SePay (hỗ trợ Sandbox/Chuyển khoản) và tự động xác nhận đơn qua IPN.',
    badge: 'Cổng SePay',
    icon: <FaShieldAlt size={26} color="#0F172A" />,
  },
  {
    id: 'wallet' as const,
    apiCode: 'WALLET' as const,
    name: 'Ví LuxStay',
    desc: 'Thanh toán tức thì bằng số dư hoàn tiền trong Ví LuxStay, đơn được xác nhận ngay không cần chờ duyệt.',
    badge: 'Tức Thì',
    icon: <FaWallet size={26} color="#D97706" />,
  },
  {
    id: 'counter' as const,
    apiCode: 'CASH' as const,
    name: 'Thanh toán khi nhận phòng tại quầy lễ tân',
    desc: 'Admin xác nhận giữ phòng trước; quý khách chưa cần thanh toán ngay và sẽ thanh toán khi đến nhận phòng.',
    badge: 'Linh Hoạt',
    icon: <FaMoneyBillWave size={26} color="#059669" />,
  },
];

function getAllowedMethodCodes(booking: any): string[] {
  const raw = booking?.room?.allowedPaymentMethods;
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.map((item: string) => String(item).toUpperCase());
  }
  return ['VIETQR', 'WALLET'];
}

function calcRemainingSeconds(createdAt?: string, serverOffsetMs = 0): number | null {
  if (!createdAt) return null;
  const createdMs = new Date(createdAt).getTime();
  if (Number.isNaN(createdMs)) return null;
  const approxServerNow = Date.now() + serverOffsetMs;
  return Math.max(0, Math.ceil((createdMs + BOOKING_HOLD_TIME_MS - approxServerNow) / 1000));
}

export const Payment: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const bookingId = searchParams.get('bookingId');
  const sepayStatus = searchParams.get('sepayStatus');

  const [booking, setBooking] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [sepaySyncMsg, setSepaySyncMsg] = useState('');
  const [selectedMethod, setSelectedMethod] = useState<'vietqr' | 'sepay_pg' | 'wallet' | 'counter'>('vietqr');
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // QR Modal & Wallet OTP Modal
  const [showQRModal, setShowQRModal] = useState(false);
  const [vietQRData, setVietQRData] = useState<VietQRData | null>(null);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [isPaidSuccess, setIsPaidSuccess] = useState(false);
  const [isAutoConfirmed, setIsAutoConfirmed] = useState(false);
  const [copiedField, setCopiedField] = useState('');

  // Countdown timer synced to serverTime (10 minutes)
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const expirySyncedRef = useRef(false);

  const fetchBooking = useCallback(
    async (silent = false) => {
      if (!bookingId) return;
      try {
        if (!silent) {
          setIsLoading(true);
          setLoadError('');
        }
        const res = await apiClient.get(`/bookings/${bookingId}`);
        if (res.data?.success) {
          const fetched = res.data.data.booking;
          let nextOffset = serverOffsetMs;
          const serverTime = res.data.data?.serverTime;
          if (serverTime) {
            const serverMs = new Date(serverTime).getTime();
            if (!Number.isNaN(serverMs)) {
              nextOffset = serverMs - Date.now();
              setServerOffsetMs(nextOffset);
            }
          }
          setBooking(fetched);
          if (fetched?.status === 'AWAITING_PAYMENT') {
            setTimeLeft(calcRemainingSeconds(fetched.createdAt, nextOffset));
          } else {
            setTimeLeft(null);
          }
        }
      } catch (err: any) {
        console.error('Error fetching booking:', err);
        if (!silent) {
          setLoadError(err?.response?.data?.message || 'Không thể tải thông tin đơn đặt phòng.');
        }
      } finally {
        if (!silent) setIsLoading(false);
      }
    },
    [bookingId]
  );

  const fetchWalletBalance = useCallback(async () => {
    try {
      const res = await apiClient.get('/wallet');
      if (res.data?.success) {
        setWalletBalance(Number(res.data.data.wallet?.balance ?? 0));
      }
    } catch {
      // Không chặn trang thanh toán nếu lỗi tải ví
    }
  }, []);

  useEffect(() => {
    if (!bookingId) {
      navigate('/history');
      return;
    }
    expirySyncedRef.current = false;
    void fetchBooking();
    void fetchWalletBalance();
  }, [bookingId, navigate, fetchBooking, fetchWalletBalance]);

  useEffect(() => {
    if (booking?.status !== 'AWAITING_PAYMENT' || !booking?.createdAt) return;

    const handleExpiredSync = () => {
      setShowQRModal(false);
      setShowOtpModal(false);
      if (!expirySyncedRef.current) {
        expirySyncedRef.current = true;
        void fetchBooking(true);
      }
    };

    const initialRemaining = calcRemainingSeconds(booking.createdAt, serverOffsetMs);
    if (initialRemaining === null) return;

    setTimeLeft(initialRemaining);
    if (initialRemaining <= 0) {
      handleExpiredSync();
      return;
    }

    const timer = setInterval(() => {
      const remaining = calcRemainingSeconds(booking.createdAt, serverOffsetMs);
      if (remaining === null) return;
      setTimeLeft(remaining);
      if (remaining <= 0) {
        clearInterval(timer);
        handleExpiredSync();
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [booking?.id, booking?.status, booking?.createdAt, serverOffsetMs, fetchBooking]);

  useEffect(() => {
    if (!booking) return;
    const allowedCodes = getAllowedMethodCodes(booking);
    const available = PAYMENT_METHODS.filter((m) => allowedCodes.includes(m.apiCode));
    if (available.length > 0 && !available.some((m) => m.id === selectedMethod)) {
      setSelectedMethod(available[0].id);
    }
  }, [booking, selectedMethod]);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = setInterval(() => {
      setOtpCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [otpCooldown]);

  // Tự động kiểm tra trạng thái thanh toán VietQR mỗi 2 giây khi đang mở Modal QR (đồng bộ webhook SePay)
  useEffect(() => {
    if (!showQRModal || !bookingId || isPaidSuccess) return;

    let stopped = false;
    const checkPaymentStatus = async () => {
      try {
        const res = await apiClient.get(`/payments/status/${bookingId}?_t=${Date.now()}`);
        if (stopped || !res.data?.success) return;
        const latest = res.data.data?.booking;
        if (latest?.paymentStatus === 'PAID' || latest?.status === 'CONFIRMED') {
          setBooking((prev: any) => (prev ? { ...prev, ...latest } : prev));
          setIsAutoConfirmed(true);
          setShowQRModal(false);
          setIsPaidSuccess(true);
        } else if (latest?.status === 'CANCELLED') {
          setShowQRModal(false);
          void fetchBooking(true);
        }
      } catch {
        // Bỏ qua lỗi mạng thoáng qua khi polling
      }
    };

    void checkPaymentStatus();
    const timer = setInterval(() => {
      void checkPaymentStatus();
    }, 2000);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [showQRModal, bookingId, isPaidSuccess, fetchBooking]);

  // Xử lý callback URL khi khách hàng quay lại từ Cổng thanh toán SePay Gateway
  useEffect(() => {
    if (!sepayStatus || !bookingId) return;

    if (sepayStatus === 'cancel') {
      setErrorMsg('Bạn đã hủy giao dịch trên Cổng SePay. Bạn có thể chọn thanh toán lại trong thời gian giữ phòng.');
      return;
    }
    if (sepayStatus === 'error') {
      setErrorMsg('Giao dịch trên Cổng SePay chưa thành công. Vui lòng thử lại hoặc chọn phương thức khác.');
      return;
    }
    if (sepayStatus !== 'success') return;

    setSelectedMethod('sepay_pg');
    setSepaySyncMsg('Đã hoàn tất thanh toán trên Cổng SePay — đang đồng bộ xác nhận IPN...');

    let stopped = false;
    let attempts = 0;
    const pollIpnStatus = async () => {
      attempts += 1;
      try {
        const res = await apiClient.get(`/payments/status/${bookingId}?_t=${Date.now()}`);
        if (stopped || !res.data?.success) return;
        const latest = res.data.data?.booking;
        if (latest?.paymentStatus === 'PAID' || latest?.status === 'CONFIRMED') {
          setBooking((prev: any) => (prev ? { ...prev, ...latest } : prev));
          setSepaySyncMsg('');
          setIsAutoConfirmed(true);
          setIsPaidSuccess(true);
          return true;
        }
      } catch {
        // Bỏ qua lỗi mạng thoáng qua
      }
      if (!stopped && attempts >= 15) {
        setSepaySyncMsg(
          'Hệ thống đang chờ tín hiệu IPN từ SePay. Vui lòng kiểm tra lại trong Lịch sử đặt phòng sau ít giây.'
        );
      }
      return false;
    };

    void pollIpnStatus();
    const timer = setInterval(() => {
      if (attempts >= 15) {
        clearInterval(timer);
        return;
      }
      void pollIpnStatus().then((done) => {
        if (done) clearInterval(timer);
      });
    }, 2000);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [sepayStatus, bookingId]);

  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const copyToClipboard = (text: string, fieldName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    setTimeout(() => setCopiedField(''), 2500);
  };

  const requestWalletOtp = async (openModalAfter = true) => {
    if (!bookingId) return;
    setErrorMsg('');
    setOtpError('');
    setIsProcessing(true);
    try {
      const res = await apiClient.post('/payments/wallet/request-otp', { bookingId });
      if (res.data?.success) {
        setOtpCooldown(Number(res.data.data?.cooldownSeconds || 60));
        if (openModalAfter) {
          setOtpCode('');
          setShowOtpModal(true);
        }
      } else {
        setErrorMsg(res.data?.message || 'Không thể gửi mã OTP.');
      }
    } catch (err: any) {
      const code = err?.response?.data?.code;
      if (code === 'OTP_COOLDOWN') {
        const retryAfter = Number(err?.response?.data?.data?.retryAfterSeconds || 60);
        setOtpCooldown(retryAfter);
        setShowOtpModal(true);
      } else {
        const msg =
          err?.response?.data?.message || 'Không thể gửi mã OTP xác nhận thanh toán.';
        if (showOtpModal) {
          setOtpError(msg);
        } else {
          setErrorMsg(msg);
        }
        if (code === 'INSUFFICIENT_BALANCE') {
          void fetchWalletBalance();
        }
        if (code === 'BOOKING_EXPIRED' || code === 'INVALID_BOOKING_STATUS') {
          setShowOtpModal(false);
          void fetchBooking(true);
        }
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConfirmWalletOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingId) return;
    const trimmed = otpCode.trim();
    if (!/^\d{6}$/.test(trimmed)) {
      setOtpError('Vui lòng nhập đúng mã OTP 6 chữ số.');
      return;
    }

    setOtpError('');
    setIsVerifyingOtp(true);
    try {
      const res = await apiClient.post('/payments/wallet/pay', {
        bookingId,
        otp: trimmed,
      });
      if (res.data?.success) {
        if (typeof res.data.data?.walletBalance === 'number') {
          setWalletBalance(res.data.data.walletBalance);
        }
        setShowOtpModal(false);
        setIsPaidSuccess(true);
      } else {
        setOtpError(res.data?.message || 'Không thể thanh toán bằng Ví LuxStay.');
      }
    } catch (err: any) {
      const code = err?.response?.data?.code;
      setOtpError(err?.response?.data?.message || 'Xác thực OTP thất bại. Vui lòng thử lại.');
      if (code === 'INSUFFICIENT_BALANCE') {
        void fetchWalletBalance();
      }
      if (code === 'BOOKING_EXPIRED' || code === 'INVALID_BOOKING_STATUS') {
        setShowOtpModal(false);
        void fetchBooking(true);
      }
    } finally {
      setIsVerifyingOtp(false);
    }
  };

  const handlePay = async () => {
    if (!bookingId) return;
    setErrorMsg('');

    if (booking?.status !== 'AWAITING_PAYMENT' || (timeLeft !== null && timeLeft <= 0)) {
      setErrorMsg('Đơn đặt phòng không còn ở trạng thái chờ thanh toán.');
      void fetchBooking(true);
      return;
    }

    if (selectedMethod === 'wallet') {
      await requestWalletOtp(true);
      return;
    }

    setIsProcessing(true);
    try {
      if (selectedMethod === 'counter') {
        const res = await apiClient.post('/payments/confirm', {
          bookingId,
          method: 'CASH',
        });
        if (res.data?.success) {
          setIsPaidSuccess(true);
        } else {
          setErrorMsg(res.data?.message || 'Không thể xác nhận thanh toán tại quầy.');
        }
      } else if (selectedMethod === 'sepay_pg') {
        const res = await apiClient.post('/payments/sepay/checkout', { bookingId });
        if (res.data?.success && res.data?.data?.checkoutUrl && res.data?.data?.fields) {
          const { checkoutUrl, fields } = res.data.data as {
            checkoutUrl: string;
            fields: Record<string, string | number>;
          };
          const form = document.createElement('form');
          form.method = 'POST';
          form.action = checkoutUrl;
          Object.entries(fields).forEach(([key, val]) => {
            const input = document.createElement('input');
            input.type = 'hidden';
            input.name = key;
            input.value = String(val);
            form.appendChild(input);
          });
          document.body.appendChild(form);
          form.submit();
          return;
        } else {
          setErrorMsg(res.data?.message || 'Không thể khởi tạo phiên thanh toán SePay Gateway.');
        }
      } else {
        const res = await apiClient.post('/payments/vietqr/create', { bookingId });
        if (res.data?.success && res.data?.data) {
          setVietQRData(res.data.data);
          setShowQRModal(true);
        } else {
          setErrorMsg(res.data?.message || 'Không thể khởi tạo mã thanh toán VietQR.');
        }
      }
    } catch (err: any) {
      const code = err?.response?.data?.code;
      setErrorMsg(err?.response?.data?.message || 'Không thể xử lý yêu cầu thanh toán. Vui lòng thử lại.');
      if (
        code === 'BOOKING_EXPIRED' ||
        code === 'INVALID_BOOKING_STATUS' ||
        code === 'PAYMENT_METHOD_NOT_ALLOWED'
      ) {
        void fetchBooking(true);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConfirmPaid = async () => {
    if (!bookingId) return;
    setErrorMsg('');
    setIsProcessing(true);
    try {
      const res = await apiClient.post('/payments/confirm', {
        bookingId,
        method: 'VIETQR',
      });
      if (res.data?.success) {
        setShowQRModal(false);
        setIsPaidSuccess(true);
      } else {
        setErrorMsg(res.data?.message || 'Không thể xác nhận chuyển khoản.');
      }
    } catch (err: any) {
      const code = err?.response?.data?.code;
      setErrorMsg(err?.response?.data?.message || 'Không thể xác nhận chuyển khoản. Vui lòng thử lại.');
      if (
        code === 'BOOKING_EXPIRED' ||
        code === 'INVALID_BOOKING_STATUS' ||
        code === 'PAYMENT_METHOD_NOT_ALLOWED'
      ) {
        setShowQRModal(false);
        void fetchBooking(true);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  if (isLoading) {
    return (
      <div className="container" style={{ padding: '60px 0' }}>
        <Skeleton height="350px" borderRadius="18px" />
      </div>
    );
  }

  if (loadError || !booking) {
    return (
      <div className="container payment-page">
        <div className="payment-success-card">
          <div className="success-icon-wrap" style={{ backgroundColor: '#FEE2E2', color: '#DC2626' }}>
            <FaExclamationTriangle />
          </div>
          <h2 className="success-title">Không Thể Tải Đơn Đặt Phòng</h2>
          <p className="success-desc">{loadError || 'Đơn đặt phòng không tồn tại hoặc bạn không có quyền truy cập.'}</p>
          <div className="success-actions-row">
            <Link to="/history">
              <Button variant="accent" size="lg">
                Quay Lại Tra Cứu Đặt Phòng
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (isPaidSuccess) {
    return (
      <div className="container payment-page">
        <div className="booking-stepper">
          <div className="step-item finished">
            <div className="step-circle"><FaCheck /></div>
            <span className="step-title">1. Thông Tin</span>
          </div>
          <div className="step-line active" />
          <div className="step-item finished">
            <div className="step-circle"><FaCheck /></div>
            <span className="step-title">2. Thanh Toán</span>
          </div>
          <div className="step-line active" />
          <div className="step-item active">
            <div className="step-circle">3</div>
            <span className="step-title">3. Hoàn Tất</span>
          </div>
        </div>

        <div className="payment-success-card">
          <div className="success-icon-wrap">
            <FaCheckCircle />
          </div>

          <span className="success-subtitle">
            {selectedMethod === 'wallet'
              ? 'ĐÃ THANH TOÁN & XÁC NHẬN'
              : selectedMethod === 'counter'
              ? 'ĐÃ GHI NHẬN YÊU CẦU GIỮ PHÒNG'
              : isAutoConfirmed
              ? 'ĐÃ THANH TOÁN & XÁC NHẬN TỰ ĐỘNG'
              : 'ĐÃ GHI NHẬN THANH TOÁN'}
          </span>
          <h2 className="success-title">Chào Mừng Quý Khách Đến Với LUXSTAY</h2>

          <p className="success-desc">
            Mã đơn đặt phòng của quý khách là{' '}
            <strong className="booking-code-highlight">#{bookingId?.slice(0, 8).toUpperCase()}</strong>.{' '}
            {selectedMethod === 'wallet'
              ? 'Thanh toán bằng Ví LuxStay thành công! Đơn đặt phòng của quý khách đã được xác nhận ngay lập tức.'
              : selectedMethod === 'counter'
              ? 'Yêu cầu giữ phòng và thanh toán tại quầy lễ tân đã được ghi nhận. Sau khi Quản trị viên xác nhận giữ phòng, quý khách sẽ thanh toán khi đến làm thủ tục nhận phòng.'
              : isAutoConfirmed && selectedMethod === 'sepay_pg'
              ? 'Hệ thống đã tự động nhận xác nhận thanh toán từ Cổng SePay Gateway và xác nhận đơn đặt phòng của quý khách ngay lập tức!'
              : isAutoConfirmed
              ? 'Hệ thống đã tự động nhận chuyển khoản VietQR (MB Bank) qua SePay và xác nhận đơn đặt phòng của quý khách ngay lập tức!'
              : 'Xác nhận chuyển khoản của bạn đã được ghi nhận. Quản trị viên sẽ kiểm tra giao dịch và duyệt đơn trong thời gian sớm nhất.'}
          </p>

          <div className="success-details-box">
            <div className="success-row">
              <span>Hạng phòng:</span>
              <strong>{booking?.room?.name}</strong>
            </div>
            <div className="success-row">
              <span>Thời gian lưu trú:</span>
              <strong>
                {new Date(booking?.checkInDate).toLocaleDateString('vi-VN')} →{' '}
                {new Date(booking?.checkOutDate).toLocaleDateString('vi-VN')} ({booking?.nightCount} đêm)
              </strong>
            </div>
            <div className="success-row">
              <span>Số khách:</span>
              <strong>{booking?.guestsCount} Khách • {booking?.roomsCount} Phòng</strong>
            </div>
            <div className="success-row total-success-row">
              <span>Tổng chi phí:</span>
              <strong className="success-price-val">
                {new Intl.NumberFormat('vi-VN').format(booking?.totalPrice || 0)} ₫
              </strong>
            </div>
          </div>

          <div className="success-actions-row">
            <Link to="/history">
              <Button variant="accent" size="lg">
                Xem Lịch Sử Đặt Phòng &rarr;
              </Button>
            </Link>
            <Link to="/">
              <Button variant="outline" size="lg">
                Quay Lại Trang Chủ
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const isExpiredOrCancelled =
    booking.status === 'CANCELLED' ||
    (booking.status === 'AWAITING_PAYMENT' && timeLeft !== null && timeLeft <= 0);

  if (isExpiredOrCancelled) {
    return (
      <div className="container payment-page">
        <div className="payment-success-card">
          <div className="success-icon-wrap" style={{ backgroundColor: '#FEE2E2', color: '#DC2626' }}>
            <FaExclamationTriangle />
          </div>
          <span className="success-subtitle" style={{ color: '#DC2626' }}>ĐƠN ĐÃ BỊ HỦY</span>
          <h2 className="success-title">Đơn Đặt Phòng Đã Hết Hạn Thanh Toán</h2>
          <p className="success-desc">
            Đơn đặt phòng <strong className="booking-code-highlight">#{bookingId?.slice(0, 8).toUpperCase()}</strong>{' '}
            đã bị hủy hoặc đã quá thời gian giữ phòng 10 phút nên không thể tiếp tục thanh toán.
          </p>
          <div className="success-actions-row">
            <Link to="/history">
              <Button variant="outline" size="lg">
                Xem Lịch Sử Đặt Phòng
              </Button>
            </Link>
            <Link to="/rooms">
              <Button variant="accent" size="lg">
                Đặt Phòng Mới
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (booking.status === 'AWAITING_CONFIRMATION') {
    return (
      <div className="container payment-page">
        <div className="payment-success-card">
          <div className="success-icon-wrap" style={{ backgroundColor: '#DBEAFE', color: '#1D4ED8' }}>
            <FaInfoCircle />
          </div>
          <span className="success-subtitle" style={{ color: '#1D4ED8' }}>CHỜ XÁC NHẬN</span>
          <h2 className="success-title">Đơn Đang Chờ Quản Trị Viên Duyệt</h2>
          <p className="success-desc">
            Bạn đã gửi xác nhận thanh toán cho đơn{' '}
            <strong className="booking-code-highlight">#{bookingId?.slice(0, 8).toUpperCase()}</strong>.
            Vui lòng chờ Quản trị viên kiểm tra và xác nhận.
          </p>
          <div className="success-actions-row">
            <Link to="/history">
              <Button variant="accent" size="lg">
                Quay Lại Tra Cứu Đặt Phòng
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (
    booking.status === 'CONFIRMED' ||
    booking.status === 'COMPLETED' ||
    booking.paymentStatus === 'PAID'
  ) {
    const isUnpaidCounter = booking.paymentStatus !== 'PAID' && booking.paymentMethod === 'CASH';
    return (
      <div className="container payment-page">
        <div className="payment-success-card">
          <div className="success-icon-wrap">
            <FaCheckCircle />
          </div>
          <span className="success-subtitle">
            {isUnpaidCounter ? 'ĐÃ XÁC NHẬN GIỮ PHÒNG' : 'ĐÃ THANH TOÁN'}
          </span>
          <h2 className="success-title">
            {isUnpaidCounter
              ? 'Phòng Đã Được Giữ — Thanh Toán Tại Lễ Tân'
              : 'Đơn Đặt Phòng Đã Được Xác Nhận'}
          </h2>
          <p className="success-desc">
            {isUnpaidCounter ? (
              <>
                Đơn đặt phòng <strong className="booking-code-highlight">#{bookingId?.slice(0, 8).toUpperCase()}</strong>{' '}
                đã được xác nhận giữ phòng. Quý khách chưa cần thanh toán trước và sẽ thanh toán trực tiếp tại quầy lễ tân khi đến nhận phòng.
              </>
            ) : (
              <>
                Đơn đặt phòng <strong className="booking-code-highlight">#{bookingId?.slice(0, 8).toUpperCase()}</strong>{' '}
                đã hoàn tất thanh toán và được xác nhận.
              </>
            )}
          </p>
          <div className="success-actions-row">
            <Link to="/history">
              <Button variant="accent" size="lg">
                Xem Lịch Sử Đặt Phòng
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const allowedMethodCodes = getAllowedMethodCodes(booking);
  const availablePaymentMethods = PAYMENT_METHODS.filter((m) =>
    allowedMethodCodes.includes(m.apiCode)
  );

  return (
    <div className="container payment-page">
      {/* ── STEPPER HEADER ── */}
      <div className="booking-stepper">
        <div className="step-item finished">
          <div className="step-circle"><FaCheck /></div>
          <span className="step-title">1. Thông Tin Đặt Phòng</span>
        </div>
        <div className="step-line active" />
        <div className="step-item active">
          <div className="step-circle">2</div>
          <span className="step-title">2. Thanh Toán & Xác Nhận</span>
        </div>
        <div className="step-line" />
        <div className="step-item">
          <div className="step-circle">3</div>
          <span className="step-title">3. Hoàn Tất</span>
        </div>
      </div>

      {sepaySyncMsg && (
        <div
          style={{
            marginBottom: '16px',
            padding: '12px 16px',
            borderRadius: '12px',
            background: '#EFF6FF',
            border: '1px solid #BFDBFE',
            color: '#1E40AF',
            fontSize: '0.92rem',
            fontWeight: 600,
          }}
        >
          {sepaySyncMsg}
        </div>
      )}

      {errorMsg && <div className="booking-error-banner">{errorMsg}</div>}

      <div className="payment-layout-grid">
        {/* Left Column: Payment Methods */}
        <div className="payment-methods-col">
          <Card padding="lg">
            {timeLeft !== null && (
              <div className="payment-timer-banner">
                <FaClock className="timer-icon" />
                <span>
                  Phòng đang được giữ tạm thời trong <strong>{formatTimer(timeLeft)}</strong>. Quý khách vui lòng hoàn tất thanh toán trước khi hết hạn.
                </span>
              </div>
            )}

            <h3 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.4rem', fontWeight: 800, margin: '20px 0 16px', color: 'var(--primary)' }}>
              Phương Thức Thanh Toán An Toàn
            </h3>

            <div className="payment-methods-list">
              {availablePaymentMethods.map((method) => {
                const totalAmount = Number(booking?.totalPrice || 0);
                const isWallet = method.id === 'wallet';
                const walletInsufficient =
                  isWallet && walletBalance !== null && walletBalance < totalAmount;

                return (
                  <div
                    key={method.id}
                    className={`payment-method-item ${selectedMethod === method.id ? 'active' : ''}`}
                    onClick={() => setSelectedMethod(method.id)}
                  >
                    <div className="method-radio">
                      <input
                        type="radio"
                        name="paymentMethod"
                        checked={selectedMethod === method.id}
                        onChange={() => setSelectedMethod(method.id)}
                      />
                    </div>
                    <div className="method-icon">{method.icon}</div>
                    <div className="method-details">
                      <div className="method-name-row">
                        <h4 className="method-name">{method.name}</h4>
                        <span className="method-badge-pill">{method.badge}</span>
                      </div>
                      <p className="method-desc">{method.desc}</p>
                      {isWallet && walletBalance !== null && (
                        <div
                          style={{
                            marginTop: '6px',
                            fontSize: '0.84rem',
                            fontWeight: 700,
                            color: walletInsufficient ? '#DC2626' : '#059669',
                          }}
                        >
                          Số dư khả dụng: {new Intl.NumberFormat('vi-VN').format(walletBalance)} ₫
                          {walletInsufficient &&
                            ` (Còn thiếu ${new Intl.NumberFormat('vi-VN').format(totalAmount - walletBalance)} ₫)`}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div style={{ marginTop: '28px' }}>
              <Button
                variant="accent"
                size="lg"
                fullWidth
                onClick={handlePay}
                isLoading={isProcessing}
                disabled={
                  selectedMethod === 'wallet' &&
                  walletBalance !== null &&
                  walletBalance < Number(booking?.totalPrice || 0)
                }
              >
                {selectedMethod === 'wallet'
                  ? 'Nhận Mã OTP & Thanh Toán Bằng Ví LuxStay'
                  : selectedMethod === 'counter'
                  ? 'Xác Nhận Giữ Phòng & Thanh Toán Tại Quầy'
                  : selectedMethod === 'sepay_pg'
                  ? 'Chuyển Sang Cổng Thanh Toán SePay'
                  : 'Tiến Hành Quét Mã VietQR'}
              </Button>
            </div>
          </Card>
        </div>

        {/* Right Column: Order Summary */}
        <div className="payment-summary-col">
          <Card padding="lg">
            <h3 style={{ fontFamily: 'var(--font-serif)', fontSize: '1.25rem', fontWeight: 800, marginBottom: '20px', color: 'var(--primary)' }}>
              Tóm Tắt Đơn Đặt Phòng
            </h3>

            <div className="summary-item">
              <span className="summary-label">Phòng nghỉ:</span>
              <strong className="summary-val">{booking?.room?.name}</strong>
            </div>

            <div className="summary-item">
              <span className="summary-label">Thời gian lưu trú:</span>
              <span className="summary-val">
                <FaCalendarAlt /> {new Date(booking?.checkInDate).toLocaleDateString('vi-VN')} →{' '}
                {new Date(booking?.checkOutDate).toLocaleDateString('vi-VN')} ({booking?.nightCount} đêm)
              </span>
            </div>

            <div className="summary-item">
              <span className="summary-label">Số khách:</span>
              <span className="summary-val">
                {booking?.guestsCount} Khách • {booking?.roomsCount} Phòng
              </span>
            </div>

            <div className="payment-total-divider" />

            <div className="payment-total-row">
              <span className="total-label">Tổng Chi Phí:</span>
              <PriceTag price={booking?.totalPrice || 0} period="" size="lg" />
            </div>

            <div className="payment-guarantee-note">
              <FaShieldAlt color="var(--success)" />
              <span>Giao dịch bảo mật 100% qua cổng thanh toán số hóa</span>
            </div>
          </Card>
        </div>
      </div>

      {/* QR Code Payment Modal */}
      <Modal
        isOpen={showQRModal}
        onClose={() => setShowQRModal(false)}
        title="Thanh Toán Qua VietQR Chuyển Khoản"
        maxWidth="520px"
      >
        <div style={{ textAlign: 'center' }}>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.92rem', marginBottom: '18px' }}>
            Mở App Ngân hàng bất kỳ hoặc Ví MoMo để quét mã VietQR (MB Bank) dưới đây. Hệ thống sẽ tự động xác nhận ngay khi nhận được tiền.
          </p>

          {errorMsg && (
            <div className="booking-error-banner" style={{ textAlign: 'left', marginBottom: '16px' }}>
              {errorMsg}
            </div>
          )}

          {vietQRData && (
            <>
              <div className="qr-code-box">
                <img
                  src={vietQRData.qrCodeUrl}
                  alt="VietQR Code"
                  style={{ width: '260px', height: 'auto', maxHeight: '320px', margin: '0 auto', display: 'block', objectFit: 'contain' }}
                />
              </div>

              <div className="qr-info-box">
                <div className="qr-info-row">
                  <span className="qr-info-label">Ngân hàng thụ hưởng:</span>
                  <strong>{/^mb(bank)?$/i.test(vietQRData.bankId) ? 'MB BANK (Quân Đội)' : vietQRData.bankId}</strong>
                </div>

                <div className="qr-info-row">
                  <span className="qr-info-label">Số tài khoản:</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <strong style={{ letterSpacing: '1px' }}>{vietQRData.accountNo}</strong>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(vietQRData.accountNo, 'stk')}
                      className="copy-btn"
                      title="Sao chép số tài khoản"
                    >
                      {copiedField === 'stk' ? <FaCheck color="var(--success)" /> : <FaCopy />}
                    </button>
                  </div>
                </div>

                <div className="qr-info-row">
                  <span className="qr-info-label">Chủ tài khoản:</span>
                  <strong>{vietQRData.accountName}</strong>
                </div>

                <div className="qr-info-row">
                  <span className="qr-info-label">Số tiền:</span>
                  <strong style={{ color: 'var(--primary)', fontSize: '1.15rem' }}>
                    {new Intl.NumberFormat('vi-VN').format(vietQRData.amount)} ₫
                  </strong>
                </div>

                <div className="qr-info-row">
                  <span className="qr-info-label">Nội dung chuyển:</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <strong style={{ color: 'var(--accent-dark)' }}>
                      {vietQRData.description}
                    </strong>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(vietQRData.description, 'nd')}
                      className="copy-btn"
                      title="Sao chép nội dung"
                    >
                      {copiedField === 'nd' ? <FaCheck color="var(--success)" /> : <FaCopy />}
                    </button>
                  </div>
                </div>
              </div>

              <div
                style={{
                  marginTop: '14px',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  background: '#ECFDF5',
                  border: '1px solid #A7F3D0',
                  color: '#065F46',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                }}
              >
                <span
                  style={{
                    width: '8px',
                    height: '8px',
                    borderRadius: '50%',
                    background: '#10B981',
                    display: 'inline-block',
                  }}
                />
                <span>Đang tự động kiểm tra giao dịch qua SePay (cập nhật mỗi 2 giây)...</span>
              </div>
            </>
          )}

          <div style={{ display: 'flex', gap: '12px', marginTop: '20px', flexWrap: 'wrap' }}>
            <Button
              variant="outline"
              style={{ flex: '0 0 auto' }}
              onClick={() => setShowQRModal(false)}
            >
              Quay Lại
            </Button>
            <Button
              variant="accent"
              style={{ flex: 1, paddingLeft: '16px', paddingRight: '16px' }}
              onClick={handleConfirmPaid}
              isLoading={isProcessing}
            >
              Đã chuyển nhưng chưa cập nhật (Báo Admin)
            </Button>
          </div>
        </div>
      </Modal>

      {/* Wallet OTP Verification Modal */}
      <Modal
        isOpen={showOtpModal}
        onClose={() => setShowOtpModal(false)}
        title="Xác Thực OTP Thanh Toán Ví LuxStay"
        maxWidth="460px"
      >
        <form onSubmit={handleConfirmWalletOtp}>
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
              Mã OTP 6 chữ số đã được gửi về email đăng ký của bạn (hiệu lực <strong>5 phút</strong>).
            </div>
            <div style={{ marginTop: '6px' }}>
              Số tiền thanh toán:{' '}
              <strong style={{ color: 'var(--primary)' }}>
                {new Intl.NumberFormat('vi-VN').format(Number(booking?.totalPrice || 0))} ₫
              </strong>
            </div>
          </div>

          {otpError && (
            <div className="booking-error-banner" style={{ marginBottom: '14px' }}>
              {otpError}
            </div>
          )}

          <div style={{ marginBottom: '18px' }}>
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '0.88rem',
                fontWeight: 600,
                color: 'var(--primary)',
                marginBottom: '8px',
              }}
            >
              <FaKey /> Nhập mã OTP 6 chữ số
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="••••••"
              autoFocus
              style={{
                width: '100%',
                padding: '12px 16px',
                borderRadius: 'var(--radius-md)',
                border: '1.5px solid var(--border)',
                fontSize: '1.4rem',
                fontWeight: 800,
                letterSpacing: '8px',
                textAlign: 'center',
              }}
            />
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px', fontSize: '0.85rem' }}>
            <span style={{ color: 'var(--text-secondary)' }}>Chưa nhận được mã?</span>
            <button
              type="button"
              disabled={otpCooldown > 0 || isProcessing}
              onClick={() => void requestWalletOtp(false)}
              style={{
                color: otpCooldown > 0 ? 'var(--text-light)' : 'var(--accent-dark)',
                fontWeight: 700,
                cursor: otpCooldown > 0 ? 'not-allowed' : 'pointer',
              }}
            >
              {otpCooldown > 0 ? `Gửi lại sau ${otpCooldown}s` : 'Gửi lại mã OTP'}
            </button>
          </div>

          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            <Button
              type="button"
              variant="outline"
              style={{ flex: '0 0 auto' }}
              onClick={() => setShowOtpModal(false)}
            >
              Hủy
            </Button>
            <Button
              type="submit"
              variant="accent"
              style={{ flex: 1 }}
              isLoading={isVerifyingOtp}
              disabled={otpCode.trim().length !== 6}
            >
              Xác Nhận Thanh Toán
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
