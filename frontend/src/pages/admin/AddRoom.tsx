import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { FaCloudUploadAlt, FaTrash, FaCheck } from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { Card } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/layout/PageHeader';
import { normalizeImageUrl } from '../../utils/image';
import './Admin.css';

const ROOM_TYPES = [
  { value: 'SINGLE', label: 'Phòng Đơn' },
  { value: 'DOUBLE', label: 'Phòng Đôi' },
  { value: 'SUITE', label: 'Suite' },
  { value: 'VIP', label: 'VIP' },
] as const;

const STATUS_OPTIONS = [
  { value: 'AVAILABLE', label: 'Còn phòng (Sẵn sàng)' },
  { value: 'OCCUPIED', label: 'Đang sử dụng' },
  { value: 'MAINTENANCE', label: 'Bảo trì' },
] as const;

const PAYMENT_METHOD_OPTIONS = [
  {
    value: 'VIETQR',
    label: 'Chuyển khoản VietQR (MB Bank)',
    desc: 'Khách quét mã QR chuyển khoản, Admin kiểm tra giao dịch và duyệt đơn.',
  },
  {
    value: 'WALLET',
    label: 'Ví LuxStay',
    desc: 'Thanh toán tức thì bằng số dư hoàn tiền trong Ví LuxStay (xác thực OTP).',
  },
  {
    value: 'CASH',
    label: 'Thanh toán tại lễ tân khi nhận phòng',
    desc: 'Admin xác nhận giữ phòng trước; khách thanh toán trực tiếp tại quầy khi check-in.',
  },
] as const;

type PaymentMethodCode = (typeof PAYMENT_METHOD_OPTIONS)[number]['value'];

export const AddRoom: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const editId = searchParams.get('editId');

  const [name, setName] = useState('');
  const [type, setType] = useState('SINGLE');
  const [pricePerNight, setPricePerNight] = useState('');
  const [location, setLocation] = useState('Đà Nẵng');
  const [description, setDescription] = useState('');
  const [capacityAdults, setCapacityAdults] = useState('2');
  const [capacityChildren, setCapacityChildren] = useState('0');
  const [quantity, setQuantity] = useState('1');
  const [status, setStatus] = useState('AVAILABLE');
  const [amenities, setAmenities] = useState('Wifi tốc độ cao, Điều hòa, Smart TV, Ăn sáng buffet');
  const [allowedPaymentMethods, setAllowedPaymentMethods] = useState<PaymentMethodCode[]>([
    'VIETQR',
    'WALLET',
  ]);

  // Images
  const [images, setImages] = useState<Array<{ url: string; isPrimary: boolean }>>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (editId) {
      fetchRoomDetail(editId);
    }
  }, [editId]);

  const fetchRoomDetail = async (id: string) => {
    try {
      const res = await apiClient.get(`/rooms/${id}`);
      if (res.data?.success) {
        const r = res.data.data.room;
        setName(r.name);
        setType(r.type || 'SINGLE');
        setPricePerNight(r.pricePerNight.toString());
        setLocation(r.location);
        setDescription(r.description || '');
        setCapacityAdults(r.capacityAdults?.toString() || '2');
        setCapacityChildren(r.capacityChildren?.toString() || '0');
        setQuantity(r.quantity?.toString() || '1');
        setStatus(r.status || 'AVAILABLE');
        if (Array.isArray(r.amenities)) {
          setAmenities(
            r.amenities
              .map((a: any) => (typeof a === 'string' ? a : a?.label || ''))
              .filter(Boolean)
              .join(', ')
          );
        } else {
          setAmenities(r.amenities || '');
        }
        if (Array.isArray(r.allowedPaymentMethods) && r.allowedPaymentMethods.length > 0) {
          setAllowedPaymentMethods(
            r.allowedPaymentMethods.filter((m: string) =>
              ['VIETQR', 'WALLET', 'CASH'].includes(m)
            ) as PaymentMethodCode[]
          );
        } else {
          setAllowedPaymentMethods(['VIETQR', 'WALLET']);
        }
        if (r.images && r.images.length > 0) {
          setImages(r.images);
        }
      }
    } catch (err) {
      console.error('Error fetching room detail:', err);
    }
  };

  const handleTogglePaymentMethod = (code: PaymentMethodCode) => {
    setErrorMsg('');
    setAllowedPaymentMethods((prev) => {
      if (prev.includes(code)) {
        if (prev.length <= 1) {
          setErrorMsg('Mỗi phòng phải cho phép ít nhất 1 phương thức thanh toán.');
          return prev;
        }
        return prev.filter((item) => item !== code);
      }
      return [...prev, code];
    });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploading(true);
    setErrorMsg('');
    try {
      const formData = new FormData();
      for (let i = 0; i < files.length; i++) {
        formData.append('images', files[i]);
      }

      const res = await apiClient.post('/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });

      const uploadedUrls: string[] = Array.isArray(res.data?.data?.imageUrls)
        ? res.data.data.imageUrls
        : res.data?.data?.url
        ? [res.data.data.url]
        : [];

      if (res.data?.success && uploadedUrls.length > 0) {
        setImages((prev) => [
          ...prev,
          ...uploadedUrls.map((url, idx) => ({
            url,
            isPrimary: prev.length === 0 && idx === 0,
          })),
        ]);
      }
    } catch (err) {
      console.error('Upload image error:', err);
      setErrorMsg('Tải ảnh lên thất bại.');
    } finally {
      setIsUploading(false);
      e.target.value = '';
    }
  };

  const handleSetPrimary = (index: number) => {
    setImages((prev) =>
      prev.map((img, idx) => ({ ...img, isPrimary: idx === index }))
    );
  };

  const handleRemoveImage = (index: number) => {
    setImages((prev) => {
      const remaining = prev.filter((_, idx) => idx !== index);
      if (remaining.length > 0 && !remaining.some((img) => img.isPrimary)) {
        return remaining.map((img, idx) => ({ ...img, isPrimary: idx === 0 }));
      }
      return remaining;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !pricePerNight || !location.trim()) {
      setErrorMsg('Vui lòng điền đầy đủ các thông tin bắt buộc.');
      return;
    }

    if (description.trim().length < 20) {
      setErrorMsg('Mô tả chi tiết phòng cần ít nhất 20 ký tự.');
      return;
    }

    if (allowedPaymentMethods.length === 0) {
      setErrorMsg('Phải chọn ít nhất 1 phương thức thanh toán cho phép.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');
    try {
      const amenitiesList = amenities
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
        .map((label) => ({ icon: 'check', label }));

      const orderedImages = [...images].sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
      const imageUrls =
        orderedImages.length > 0 ? orderedImages.map((img) => img.url) : ['/images/room1.jpg'];

      const payload: Record<string, unknown> = {
        name: name.trim(),
        type,
        pricePerNight: Number(pricePerNight),
        location: location.trim(),
        description: description.trim(),
        capacityAdults: Number(capacityAdults),
        capacityChildren: Number(capacityChildren),
        quantity: Number(quantity),
        amenities: amenitiesList,
        imageUrls,
        allowedPaymentMethods,
      };

      if (editId) {
        payload.status = status;
        await apiClient.put(`/rooms/${editId}`, payload);
      } else {
        await apiClient.post('/rooms', payload);
      }

      navigate('/admin/rooms');
    } catch (err: any) {
      setErrorMsg(err?.response?.data?.message || 'Có lỗi xảy ra khi lưu phòng.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="admin-page" style={{ maxWidth: '900px' }}>
      <PageHeader
        title={editId ? 'Chỉnh Sửa Phòng Nghỉ' : 'Thêm Phòng Nghỉ Mới'}
        subtitle="Nhập thông tin chi tiết phòng, giá cả và hình ảnh"
        showBack
        backUrl="/admin/rooms"
      />

      {errorMsg && <div className="admin-error-banner">{errorMsg}</div>}

      <form onSubmit={handleSubmit}>
        <Card padding="lg" style={{ marginBottom: '24px' }}>
          <h3 className="card-section-title">Thông tin cơ bản</h3>

          <div className="admin-form-grid">
            <Input
              label="Tên phòng nghỉ *"
              type="text"
              placeholder="VD: Phòng Deluxe Ocean View"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />

            <div className="input-group">
              <label className="input-label">Loại phòng *</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value)}
                className="input-field"
              >
                {ROOM_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <Input
              label="Giá mỗi đêm (VNĐ) *"
              type="number"
              placeholder="VD: 2500000"
              value={pricePerNight}
              onChange={(e) => setPricePerNight(e.target.value)}
              required
            />

            <Input
              label="Địa điểm / Tỉnh thành *"
              type="text"
              placeholder="VD: Đà Nẵng"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              required
            />

            <Input
              label="Số người lớn tối đa"
              type="number"
              value={capacityAdults}
              onChange={(e) => setCapacityAdults(e.target.value)}
            />

            <Input
              label="Số trẻ em tối đa"
              type="number"
              value={capacityChildren}
              onChange={(e) => setCapacityChildren(e.target.value)}
            />

            <Input
              label="Số lượng phòng này"
              type="number"
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />

            <div className="input-group">
              <label className="input-label">Tình trạng phòng</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="input-field"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="input-group" style={{ marginTop: '16px' }}>
            <label className="input-label">Tiện nghi (phân cách bằng dấu phẩy)</label>
            <input
              type="text"
              value={amenities}
              onChange={(e) => setAmenities(e.target.value)}
              className="input-field"
              placeholder="Wifi, Bể bơi, Điều hòa, Smart TV, Ăn sáng..."
            />
          </div>

          <div className="input-group" style={{ marginTop: '16px' }}>
            <label className="input-label">Mô tả chi tiết phòng *</label>
            <textarea
              rows={4}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="input-field"
              placeholder="Mô tả về tầm nhìn, nội thất, dịch vụ đi kèm (tối thiểu 20 ký tự)..."
              style={{ resize: 'vertical' }}
            />
          </div>
        </Card>

        {/* Payment Methods Config Card */}
        <Card padding="lg" style={{ marginBottom: '24px' }}>
          <h3 className="card-section-title">Phương thức thanh toán cho phép *</h3>
          <p style={{ fontSize: '0.86rem', color: 'var(--text-secondary)', marginBottom: '14px' }}>
            Chỉ những phương thức được chọn bên dưới mới hiển thị cho khách hàng khi đặt phòng này (phải chọn ít nhất 1).
          </p>

          <div style={{ display: 'grid', gap: '12px' }}>
            {PAYMENT_METHOD_OPTIONS.map((opt) => {
              const checked = allowedPaymentMethods.includes(opt.value);
              return (
                <label
                  key={opt.value}
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '12px',
                    padding: '12px 14px',
                    borderRadius: '10px',
                    border: checked ? '1.5px solid var(--accent)' : '1px solid var(--border)',
                    backgroundColor: checked ? '#FFFBEB' : '#FFFFFF',
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => handleTogglePaymentMethod(opt.value)}
                    style={{ marginTop: '3px', width: '16px', height: '16px', accentColor: 'var(--accent)' }}
                  />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.94rem', color: 'var(--primary)' }}>
                      {opt.label}
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginTop: '2px' }}>
                      {opt.desc}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </Card>

        {/* Image Upload Card */}
        <Card padding="lg" style={{ marginBottom: '24px' }}>
          <h3 className="card-section-title">Hình ảnh phòng nghỉ</h3>

          <div className="image-upload-dropzone">
            <input
              type="file"
              accept="image/*"
              multiple
              onChange={handleImageUpload}
              id="room-img-file"
              style={{ display: 'none' }}
            />
            <label htmlFor="room-img-file" className="upload-dropzone-label">
              <FaCloudUploadAlt size={40} color="var(--accent)" />
              <strong>{isUploading ? 'Đang tải ảnh lên...' : 'Nhấp để chọn tải ảnh lên'}</strong>
              <span>Hỗ trợ định dạng JPG, PNG, WEBP</span>
            </label>
          </div>

          {images.length > 1 && (
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginTop: '12px', marginBottom: 0 }}>
              Bấm &quot;Chọn chính&quot; ở ảnh muốn dùng làm ảnh đại diện của phòng.
            </p>
          )}

          {images.length > 0 && (
            <div className="uploaded-images-grid">
              {images.map((img, idx) => (
                <div key={idx} className={`uploaded-img-box ${img.isPrimary ? 'primary-img' : ''}`}>
                  <img src={normalizeImageUrl(img.url)} alt={`Preview ${idx}`} />
                  <div className="img-actions-bar">
                    <button
                      type="button"
                      className={`btn-set-primary ${img.isPrimary ? 'active' : ''}`}
                      onClick={() => handleSetPrimary(idx)}
                      title={img.isPrimary ? 'Ảnh chính' : 'Đặt làm ảnh chính'}
                    >
                      <FaCheck /> {img.isPrimary ? 'Ảnh chính' : 'Chọn chính'}
                    </button>
                    <button
                      type="button"
                      className="btn-del-img"
                      onClick={() => handleRemoveImage(idx)}
                      title="Xóa ảnh"
                    >
                      <FaTrash />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '14px' }}>
          <Button type="button" variant="outline" size="lg" onClick={() => navigate('/admin/rooms')}>
            Hủy Bỏ
          </Button>
          <Button type="submit" variant="accent" size="lg" isLoading={isSubmitting}>
            {editId ? 'Cập Nhật Phòng' : 'Tạo Phòng Mới'}
          </Button>
        </div>
      </form>
    </div>
  );
};
