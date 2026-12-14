import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  FaBed,
  FaCalendarAlt,
  FaCheckCircle,
  FaComments,
  FaCreditCard,
  FaEdit,
  FaGem,
  FaLock,
  FaMapMarkerAlt,
  FaPaperPlane,
  FaRedo,
  FaStar,
  FaTag,
  FaTimes,
  FaUsers,
} from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { useAuth } from '../../hooks/useAuth';
import { normalizeImageUrl } from '../../utils/image';
import './AiChatWidget.css';

interface AiRoomCard {
  id: string;
  name: string;
  type: string;
  location: string;
  pricePerNight: number;
  capacityAdults: number;
  capacityChildren: number;
  avgRating: number;
  reviewCount: number;
  availableRooms: number;
  quantity: number;
  allowedPaymentMethods: string[];
  primaryImageUrl: string | null;
  amenities: string[];
}

interface AiBookingDraft {
  roomId: string;
  roomName: string;
  roomType: string;
  location: string;
  primaryImageUrl: string | null;
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  guestsCount: number;
  roomsCount: number;
  specialRequest?: string;
  pricePerNight: number;
  rawSubtotal: number;
  discountRate: number;
  discountAmount: number;
  discountLabel: string;
  voucherCode?: string;
  useWeekendDiscount: boolean;
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  totalPrice: number;
  allowedPaymentMethods: string[];
  requiresLogin: boolean;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  content: string;
  isError?: boolean;
  recommendedRooms?: AiRoomCard[];
  bookingDraft?: AiBookingDraft | null;
}

const STORAGE_KEY = 'luxstay_ai_chat_v1';
const UUID_ROOM_PATH_REGEX = /^\/rooms\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

const PAYMENT_LABEL_MAP: Record<string, string> = {
  VIETQR: 'VietQR',
  WALLET: 'Ví LuxStay',
  CASH: 'Tại lễ tân',
};

const DEFAULT_STARTER_PROMPTS = [
  'Phòng dưới 2 triệu',
  'Phòng cho trả tại lễ tân',
  'Tư vấn phòng 2 người cuối tuần này',
  'Xem voucher của tôi',
];

function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat('vi-VN').format(Math.round(amount))} ₫`;
}

function createWelcomeMessage(): ChatMessage {
  return {
    id: 'welcome',
    role: 'model',
    content:
      'Xin chào! Mình là Trợ lý Lễ tân AI của LuxStay. Mình có thể gợi ý phòng phù hợp, kiểm tra phòng trống theo ngày, áp dụng ưu đãi và hỗ trợ bạn đặt phòng chuyển thẳng sang thanh toán ngay tại đây.',
  };
}

function buildBookingQueryString(draft: AiBookingDraft): string {
  const params = new URLSearchParams({
    roomId: draft.roomId,
    checkIn: draft.checkInDate,
    checkOut: draft.checkOutDate,
    guests: String(draft.guestsCount),
    roomsCount: String(draft.roomsCount),
  });
  if (draft.voucherCode) params.set('voucherCode', draft.voucherCode);
  if (draft.specialRequest) params.set('specialRequest', draft.specialRequest);
  return params.toString();
}

export const AiChatWidget: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  const currentRoomId = useMemo(() => {
    const match = location.pathname.match(UUID_ROOM_PATH_REGEX);
    return match ? match[1] : undefined;
  }, [location.pathname]);

  const [isOpen, setIsOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => {
    try {
      const saved = sessionStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.slice(-30);
        }
      }
    } catch {
      // ignore storage errors
    }
    return [createWelcomeMessage()];
  });
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [suggestedReplies, setSuggestedReplies] = useState<string[]>(DEFAULT_STARTER_PROMPTS);
  const [bookingMsgId, setBookingMsgId] = useState<string | null>(null);
  const [bookedMsgIds, setBookedMsgIds] = useState<Record<string, boolean>>({});
  const [draftErrors, setDraftErrors] = useState<Record<string, string>>({});

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-30)));
    } catch {
      // ignore storage errors
    }
  }, [messages]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isSending, isOpen]);

  const handleResetChat = () => {
    const welcome = createWelcomeMessage();
    setMessages([welcome]);
    setSuggestedReplies(DEFAULT_STARTER_PROMPTS);
    setBookedMsgIds({});
    setDraftErrors({});
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const trimmed = (textOverride ?? input).trim();
    if (!trimmed || isSending) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };

    const historyPayload = messages
      .filter((m) => m.id !== 'welcome' && !m.isError)
      .slice(-16)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));

    setMessages((prev) => [...prev, userMsg]);
    if (!textOverride) setInput('');
    setIsSending(true);

    try {
      const res = await apiClient.post(
        '/ai/chat',
        {
          message: trimmed,
          history: historyPayload,
          context: currentRoomId ? { currentRoomId } : undefined,
        },
        { timeout: 35000 }
      );

      if (res.data?.success && res.data?.data) {
        const data = res.data.data;
        const aiMsg: ChatMessage = {
          id: `model-${Date.now()}`,
          role: 'model',
          content: data.reply || 'Mình đã kiểm tra thông tin cho bạn.',
          recommendedRooms: Array.isArray(data.recommendedRooms) ? data.recommendedRooms : [],
          bookingDraft: data.bookingDraft || null,
        };
        setMessages((prev) => [...prev, aiMsg]);
        if (Array.isArray(data.suggestedReplies) && data.suggestedReplies.length > 0) {
          setSuggestedReplies(data.suggestedReplies);
        }
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'model',
            isError: true,
            content: res.data?.message || 'Không thể kết nối trợ lý AI lúc này.',
          },
        ]);
      }
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        (err?.code === 'ECONNABORTED'
          ? 'Trợ lý AI phản hồi hơi lâu, bạn vui lòng thử lại nhé.'
          : 'Kết nối trợ lý AI bị gián đoạn. Bạn vui lòng thử lại.');
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'model',
          isError: true,
          content: msg,
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleBookDraftNow = async (msgId: string, draft: AiBookingDraft) => {
    if (bookingMsgId || bookedMsgIds[msgId]) return;

    const queryString = buildBookingQueryString(draft);

    if (!user) {
      setIsOpen(false);
      navigate('/login', {
        state: {
          from: {
            pathname: '/booking',
            search: `?${queryString}`,
          },
        },
      });
      return;
    }

    setBookingMsgId(msgId);
    setDraftErrors((prev) => {
      const next = { ...prev };
      delete next[msgId];
      return next;
    });

    try {
      const payload = {
        roomId: draft.roomId,
        checkInDate: draft.checkInDate,
        checkOutDate: draft.checkOutDate,
        guestsCount: draft.guestsCount,
        roomsCount: draft.roomsCount,
        specialRequest: draft.specialRequest || undefined,
        voucherCode: draft.voucherCode || undefined,
        useWeekendDiscount: draft.useWeekendDiscount,
      };

      const res = await apiClient.post('/bookings', payload);
      if (res.data?.success && res.data?.data?.booking?.id) {
        const createdId = res.data.data.booking.id;
        setBookedMsgIds((prev) => ({ ...prev, [msgId]: true }));
        setIsOpen(false);
        navigate(`/booking/payment?bookingId=${createdId}`);
      } else {
        setDraftErrors((prev) => ({
          ...prev,
          [msgId]: res.data?.message || 'Không thể tạo đơn đặt phòng.',
        }));
      }
    } catch (err: any) {
      setDraftErrors((prev) => ({
        ...prev,
        [msgId]: err?.response?.data?.message || 'Có lỗi xảy ra khi đặt phòng. Vui lòng thử lại.',
      }));
    } finally {
      setBookingMsgId(null);
    }
  };

  const handleEditDraft = (draft: AiBookingDraft) => {
    const queryString = buildBookingQueryString(draft);
    setIsOpen(false);
    navigate(`/booking?${queryString}`);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  };

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          className="ai-chat-launcher"
          onClick={() => setIsOpen(true)}
          aria-label="Mở Trợ lý AI LuxStay"
        >
          <span className="ai-chat-launcher-icon">
            <FaGem size={14} />
          </span>
          <span>Trợ lý AI LuxStay</span>
        </button>
      )}

      {isOpen && (
        <section className="ai-chat-window" aria-label="Trợ lý AI LuxStay">
          <header className="ai-chat-header">
            <div className="ai-chat-brand">
              <div className="ai-chat-avatar">
                <FaComments />
              </div>
              <div>
                <div className="ai-chat-title">Trợ Lý Lễ Tân AI</div>
                <div className="ai-chat-status">
                  <span className="ai-chat-status-dot" />
                  <span>Tư vấn & đặt phòng trực tiếp</span>
                </div>
              </div>
            </div>

            <div className="ai-chat-header-actions">
              <button
                type="button"
                className="ai-chat-icon-btn"
                onClick={handleResetChat}
                title="Cuộc trò chuyện mới"
                aria-label="Cuộc trò chuyện mới"
              >
                <FaRedo size={12} />
              </button>
              <button
                type="button"
                className="ai-chat-icon-btn"
                onClick={() => setIsOpen(false)}
                title="Thu gọn"
                aria-label="Thu gọn"
              >
                <FaTimes size={14} />
              </button>
            </div>
          </header>

          {currentRoomId && (
            <div className="ai-chat-context-bar">
              <FaGem size={11} />
              <span>Đang xem phòng này — bạn có thể nhắn &ldquo;Đặt phòng này&rdquo; hoặc hỏi chi tiết</span>
            </div>
          )}

          <div className="ai-chat-messages">
            {messages.map((msg) => (
              <div key={msg.id} className={`ai-msg-group ${msg.role}`}>
                <div className={`ai-msg-bubble ${msg.isError ? 'error' : ''}`}>{msg.content}</div>

                {msg.recommendedRooms && msg.recommendedRooms.length > 0 && (
                  <div className="ai-room-list">
                    {msg.recommendedRooms.map((room) => {
                      const thumb = normalizeImageUrl(room.primaryImageUrl) || '/images/room1.jpg';
                      return (
                        <div key={room.id} className="ai-room-card">
                          <div className="ai-room-card-top">
                            <img src={thumb} alt={room.name} className="ai-room-thumb" />
                            <div className="ai-room-info">
                              <div className="ai-room-name">{room.name}</div>
                              <div className="ai-room-meta">
                                <span>
                                  <FaMapMarkerAlt size={10} /> {room.location}
                                </span>
                                <span className="ai-room-rating">
                                  <FaStar size={10} /> {room.avgRating.toFixed(1)}
                                </span>
                              </div>
                              <div className="ai-room-price-row">
                                <span className="ai-room-price">{formatVnd(room.pricePerNight)}/đêm</span>
                                <span className="ai-room-avail">
                                  Còn {room.availableRooms} phòng
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="ai-room-tags">
                            <span className="ai-room-tag">
                              Tối đa {room.capacityAdults + room.capacityChildren} khách
                            </span>
                            {room.allowedPaymentMethods.map((method) => (
                              <span key={method} className="ai-room-tag">
                                {PAYMENT_LABEL_MAP[method] || method}
                              </span>
                            ))}
                          </div>

                          <div className="ai-room-actions">
                            <button
                              type="button"
                              className="ai-btn-select"
                              disabled={isSending}
                              onClick={() =>
                                void sendMessage(
                                  `Tôi muốn chọn phòng "${room.name}" (mã: ${room.id})`
                                )
                              }
                            >
                              Chọn phòng này
                            </button>
                            <button
                              type="button"
                              className="ai-btn-detail"
                              onClick={() => navigate(`/rooms/${room.id}`)}
                            >
                              Xem chi tiết
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {msg.bookingDraft && (
                  <div className="ai-draft-card">
                    <div className="ai-draft-header">
                      <span>
                        <FaCheckCircle style={{ marginRight: 6, color: 'var(--success)' }} />
                        Xác Nhận Thông Tin Đặt Phòng
                      </span>
                      <span>{msg.bookingDraft.nightCount} đêm</span>
                    </div>

                    <div className="ai-draft-body">
                      <div className="ai-draft-room-row">
                        <img
                          src={normalizeImageUrl(msg.bookingDraft.primaryImageUrl) || '/images/room1.jpg'}
                          alt={msg.bookingDraft.roomName}
                          className="ai-draft-thumb"
                        />
                        <div>
                          <div className="ai-draft-room-name">{msg.bookingDraft.roomName}</div>
                          <div className="ai-draft-room-loc">
                            <FaMapMarkerAlt size={10} /> {msg.bookingDraft.location}
                          </div>
                        </div>
                      </div>

                      <div className="ai-draft-grid">
                        <div className="ai-draft-meta-item">
                          <FaCalendarAlt size={11} color="#B38628" />
                          <span>Nhận: {msg.bookingDraft.checkInDate}</span>
                        </div>
                        <div className="ai-draft-meta-item">
                          <FaCalendarAlt size={11} color="#B38628" />
                          <span>Trả: {msg.bookingDraft.checkOutDate}</span>
                        </div>
                        <div className="ai-draft-meta-item">
                          <FaUsers size={11} color="#B38628" />
                          <span>{msg.bookingDraft.guestsCount} khách</span>
                        </div>
                        <div className="ai-draft-meta-item">
                          <FaBed size={11} color="#B38628" />
                          <span>{msg.bookingDraft.roomsCount} phòng</span>
                        </div>
                      </div>

                      <div className="ai-draft-prices">
                        <div className="ai-draft-price-line">
                          <span>
                            {formatVnd(msg.bookingDraft.pricePerNight)} × {msg.bookingDraft.nightCount} đêm ×{' '}
                            {msg.bookingDraft.roomsCount} phòng
                          </span>
                          <span>{formatVnd(msg.bookingDraft.rawSubtotal)}</span>
                        </div>

                        {msg.bookingDraft.discountAmount > 0 && (
                          <div className="ai-draft-price-line discount">
                            <span>
                              <FaTag size={10} style={{ marginRight: 4 }} />
                              {msg.bookingDraft.discountLabel}
                            </span>
                            <span>- {formatVnd(msg.bookingDraft.discountAmount)}</span>
                          </div>
                        )}

                        <div className="ai-draft-price-line">
                          <span>Thuế & phí dịch vụ (10%)</span>
                          <span>{formatVnd(msg.bookingDraft.taxAmount)}</span>
                        </div>

                        <div className="ai-draft-total">
                          <span>Tổng thanh toán</span>
                          <span className="ai-draft-total-amount">
                            {formatVnd(msg.bookingDraft.totalPrice)}
                          </span>
                        </div>
                      </div>

                      {draftErrors[msg.id] && (
                        <div className="ai-draft-error">{draftErrors[msg.id]}</div>
                      )}

                      <div className="ai-draft-actions">
                        <button
                          type="button"
                          className="ai-btn-book-now"
                          disabled={bookingMsgId === msg.id || Boolean(bookedMsgIds[msg.id])}
                          onClick={() => void handleBookDraftNow(msg.id, msg.bookingDraft!)}
                        >
                          {!user ? <FaLock size={13} /> : <FaCreditCard size={13} />}
                          <span>
                            {bookedMsgIds[msg.id]
                              ? 'Đã tạo đơn — đang chuyển thanh toán...'
                              : bookingMsgId === msg.id
                              ? 'Đang tạo đơn giữ phòng...'
                              : user
                              ? 'Đặt phòng & Thanh toán ngay'
                              : 'Đăng nhập để đặt & thanh toán ngay'}
                          </span>
                        </button>

                        <button
                          type="button"
                          className="ai-btn-edit-draft"
                          onClick={() => handleEditDraft(msg.bookingDraft!)}
                        >
                          <FaEdit size={11} />
                          <span>Chỉnh sửa chi tiết trên trang đặt phòng</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {isSending && (
              <div className="ai-msg-group model">
                <div className="ai-typing-bubble" aria-label="Đang soạn trả lời">
                  <span className="ai-typing-dot" />
                  <span className="ai-typing-dot" />
                  <span className="ai-typing-dot" />
                </div>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          {suggestedReplies.length > 0 && (
            <div className="ai-quick-replies">
              {suggestedReplies.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  className="ai-quick-chip"
                  disabled={isSending}
                  onClick={() => void sendMessage(chip)}
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          <form
            className="ai-chat-composer"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
          >
            <textarea
              className="ai-chat-input"
              rows={1}
              placeholder="Hỏi phòng, ngày nhận/trả hoặc chọn phòng đặt ngay..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isSending}
            />
            <button
              type="submit"
              className="ai-chat-send-btn"
              disabled={!input.trim() || isSending}
              aria-label="Gửi tin nhắn"
            >
              <FaPaperPlane size={14} />
            </button>
          </form>
        </section>
      )}
    </>
  );
};
