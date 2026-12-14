import React, { useEffect, useState } from 'react';
import {
  FaTicketAlt,
  FaPlus,
  FaTrash,
  FaCheckCircle,
  FaTimesCircle,
  FaUsers,
  FaPaperPlane,
} from 'react-icons/fa';
import { apiClient } from '../../services/api';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Badge } from '../../components/ui/Badge';
import { ConfirmModal } from '../../components/feedback/ConfirmModal';
import { Skeleton } from '../../components/feedback/Skeleton';
import { ActionMenu, type ActionMenuItem } from '../../components/admin/ActionMenu';
import { formatLocalDate } from '../../utils/pricing';
import './Admin.css';

interface PreviewUser {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  confirmedCount: number;
  totalSpent: number;
  tier: string;
}

interface UserOption {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role: string;
}

export const AdminVouchers: React.FC = () => {
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [bannerMsg, setBannerMsg] = useState('');

  // Create Modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [discount, setDiscount] = useState('');
  const [maxUsesPerUser, setMaxUsesPerUser] = useState('1');
  const [startDate, setStartDate] = useState(() => formatLocalDate(new Date()));
  const [endDate, setEndDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return formatLocalDate(d);
  });

  // Targeting state (shared for Create & Assign More)
  const [scopeMode, setScopeMode] = useState<'PUBLIC' | 'MANUAL' | 'RULE'>('PUBLIC');
  const [allUsers, setAllUsers] = useState<UserOption[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [newCustomerOnly, setNewCustomerOnly] = useState(false);
  const [minBookings, setMinBookings] = useState('');
  const [minTotalSpent, setMinTotalSpent] = useState('');
  const [memberTier, setMemberTier] = useState<'' | 'SILVER' | 'GOLD' | 'PLATINUM'>('');
  const [inactiveDays, setInactiveDays] = useState('');
  const [roomType, setRoomType] = useState<'' | 'SINGLE' | 'DOUBLE' | 'SUITE' | 'VIP'>('');
  const [roomLocation, setRoomLocation] = useState('');

  const [previewResult, setPreviewResult] = useState<{
    total: number;
    users: PreviewUser[];
  } | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');

  // Assign More Modal
  const [assignVoucherTarget, setAssignVoucherTarget] = useState<any | null>(null);
  const [assignError, setAssignError] = useState('');
  const [isAssigning, setIsAssigning] = useState(false);

  // Delete Modal
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    void fetchVouchers();
  }, []);

  const fetchVouchers = async () => {
    setIsLoading(true);
    try {
      const res = await apiClient.get('/vouchers');
      if (res.data?.success) {
        const raw = res.data.data;
        const list = Array.isArray(raw) ? raw : raw?.vouchers || [];
        setVouchers(list);
      }
    } catch (err) {
      console.error('Error fetching vouchers:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const ensureUsersLoaded = async () => {
    if (allUsers.length > 0) return;
    try {
      const res = await apiClient.get('/admin/users?limit=100');
      if (res.data?.success) {
        const list = (res.data.data?.users || []).filter((u: UserOption) => u.role === 'USER');
        setAllUsers(list);
      }
    } catch (err) {
      console.error('Error fetching users for targeting:', err);
    }
  };

  const resetTargetingForm = (defaultMode: 'PUBLIC' | 'MANUAL' | 'RULE' = 'PUBLIC') => {
    setScopeMode(defaultMode);
    setSelectedUserIds([]);
    setUserSearch('');
    setNewCustomerOnly(false);
    setMinBookings('');
    setMinTotalSpent('');
    setMemberTier('');
    setInactiveDays('');
    setRoomType('');
    setRoomLocation('');
    setPreviewResult(null);
  };

  const buildTargetingPayload = (forceMode?: 'MANUAL' | 'RULE') => {
    const mode = forceMode || (scopeMode === 'PUBLIC' ? 'ALL' : scopeMode);
    if (mode === 'ALL') return { mode: 'ALL' as const };
    if (mode === 'MANUAL') {
      return {
        mode: 'MANUAL' as const,
        userIds: selectedUserIds,
      };
    }
    return {
      mode: 'RULE' as const,
      ...(newCustomerOnly ? { newCustomerOnly: true } : {}),
      ...(minBookings ? { minBookings: Number(minBookings) } : {}),
      ...(minTotalSpent ? { minTotalSpent: Number(minTotalSpent) } : {}),
      ...(memberTier ? { memberTier } : {}),
      ...(inactiveDays ? { inactiveDays: Number(inactiveDays) } : {}),
      ...(roomType ? { roomType } : {}),
      ...(roomLocation.trim() ? { roomLocation: roomLocation.trim() } : {}),
    };
  };

  const handlePreviewAudience = async (forceMode?: 'MANUAL' | 'RULE') => {
    setIsPreviewing(true);
    setCreateError('');
    setAssignError('');
    try {
      const payload = buildTargetingPayload(forceMode);
      const res = await apiClient.post('/vouchers/preview-audience', payload);
      if (res.data?.success) {
        setPreviewResult(res.data.data);
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || 'Không thể xem trước danh sách đối tượng.';
      setCreateError(msg);
      setAssignError(msg);
    } finally {
      setIsPreviewing(false);
    }
  };

  const toggleUserSelection = (id: string) => {
    setPreviewResult(null);
    setSelectedUserIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleCreateVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');
    if (!code || !discount) {
      setCreateError('Vui lòng nhập đầy đủ mã và tỷ lệ giảm giá.');
      return;
    }

    if (scopeMode === 'MANUAL' && selectedUserIds.length === 0) {
      setCreateError('Vui lòng chọn ít nhất 1 khách hàng nhận voucher.');
      return;
    }

    setIsSubmitting(true);
    const numDiscount = Number(discount);
    const discountFraction = numDiscount / 100;
    const isTargeted = scopeMode !== 'PUBLIC';

    try {
      const res = await apiClient.post('/vouchers', {
        code: code.trim().toUpperCase(),
        description: description.trim() || undefined,
        discount: discountFraction,
        scope: isTargeted ? 'TARGETED' : 'PUBLIC',
        maxUsesPerUser: Number(maxUsesPerUser) || 1,
        targeting: isTargeted ? buildTargetingPayload() : undefined,
        startDate,
        endDate,
        isActive: true,
      });

      if (res.data?.success) {
        setIsCreateOpen(false);
        setCode('');
        setDescription('');
        setDiscount('');
        setMaxUsesPerUser('1');
        resetTargetingForm('PUBLIC');
        setBannerMsg(res.data.message || 'Tạo voucher thành công!');
        void fetchVouchers();
      } else {
        setCreateError(res.data.message || 'Tạo voucher thất bại.');
      }
    } catch (err: any) {
      setCreateError(err?.response?.data?.message || 'Có lỗi xảy ra khi tạo mã giảm giá.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAssignMore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignVoucherTarget) return;
    setAssignError('');

    const effectiveMode = scopeMode === 'MANUAL' ? 'MANUAL' : 'RULE';
    if (effectiveMode === 'MANUAL' && selectedUserIds.length === 0) {
      setAssignError('Vui lòng chọn ít nhất 1 khách hàng.');
      return;
    }

    setIsAssigning(true);
    try {
      const res = await apiClient.post(
        `/vouchers/${assignVoucherTarget.id}/assign`,
        buildTargetingPayload(effectiveMode)
      );
      if (res.data?.success) {
        setBannerMsg(res.data.message || 'Đã phát thêm voucher!');
        setAssignVoucherTarget(null);
        resetTargetingForm('PUBLIC');
        void fetchVouchers();
      } else {
        setAssignError(res.data?.message || 'Không thể phát thêm voucher.');
      }
    } catch (err: any) {
      setAssignError(err?.response?.data?.message || 'Lỗi khi phát thêm voucher.');
    } finally {
      setIsAssigning(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    setIsDeleting(true);
    try {
      const res = await apiClient.delete(`/vouchers/${deleteId}`);
      if (res.data?.success) {
        setDeleteId(null);
        void fetchVouchers();
      }
    } catch (err) {
      console.error('Error deleting voucher:', err);
    } finally {
      setIsDeleting(false);
    }
  };

  const filteredUsers = allUsers.filter((u) => {
    const q = userSearch.toLowerCase().trim();
    if (!q) return true;
    return (
      u.name.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.phone || '').includes(q)
    );
  });

  const renderTargetingControls = (isAssignModal = false) => {
    const currentMode = isAssignModal && scopeMode === 'PUBLIC' ? 'RULE' : scopeMode;

    return (
      <div
        style={{
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-md)',
          padding: '14px',
          background: 'var(--surface-warm)',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
        }}
      >
        <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
          <FaUsers /> Đối tượng áp dụng & Gửi thông báo realtime
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
          {!isAssignModal && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '0.88rem' }}>
              <input
                type="radio"
                checked={currentMode === 'PUBLIC'}
                onChange={() => {
                  setScopeMode('PUBLIC');
                  setPreviewResult(null);
                }}
              />
              Công khai (Tất cả)
            </label>
          )}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '0.88rem' }}>
            <input
              type="radio"
              checked={currentMode === 'MANUAL'}
              onChange={() => {
                setScopeMode('MANUAL');
                setPreviewResult(null);
                void ensureUsersLoaded();
              }}
            />
            Chọn khách thủ công
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '0.88rem' }}>
            <input
              type="radio"
              checked={currentMode === 'RULE'}
              onChange={() => {
                setScopeMode('RULE');
                setPreviewResult(null);
              }}
            />
            Theo điều kiện tự động
          </label>
        </div>

        {currentMode === 'MANUAL' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <Input
              placeholder="Tìm tên, email hoặc SĐT khách hàng..."
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
            />
            <div
              style={{
                maxHeight: '170px',
                overflowY: 'auto',
                border: '1px solid var(--border)',
                borderRadius: '8px',
                background: '#fff',
                padding: '6px',
              }}
            >
              {filteredUsers.length === 0 ? (
                <div style={{ padding: '10px', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                  Không tìm thấy khách hàng phù hợp
                </div>
              ) : (
                filteredUsers.map((u) => (
                  <label
                    key={u.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '6px 8px',
                      fontSize: '0.83rem',
                      cursor: 'pointer',
                      borderBottom: '1px solid var(--border-light)',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedUserIds.includes(u.id)}
                      onChange={() => toggleUserSelection(u.id)}
                    />
                    <span style={{ fontWeight: 600 }}>{u.name}</span>
                    <span style={{ color: 'var(--text-secondary)' }}>({u.email})</span>
                  </label>
                ))
              )}
            </div>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              Đã chọn: <strong>{selectedUserIds.length}</strong> khách hàng
            </div>
          </div>
        )}

        {currentMode === 'RULE' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '0.86rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={newCustomerOnly}
                onChange={(e) => {
                  setNewCustomerOnly(e.target.checked);
                  setPreviewResult(null);
                }}
              />
              Chỉ khách mới (chưa có đơn xác nhận/hoàn thành)
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <Input
                label="Số đơn đã đặt tối thiểu"
                type="number"
                min="0"
                placeholder="VD: 2"
                value={minBookings}
                onChange={(e) => {
                  setMinBookings(e.target.value);
                  setPreviewResult(null);
                }}
              />
              <Input
                label="Tổng chi tiêu tối thiểu (₫)"
                type="number"
                min="0"
                placeholder="VD: 5000000"
                value={minTotalSpent}
                onChange={(e) => {
                  setMinTotalSpent(e.target.value);
                  setPreviewResult(null);
                }}
              />
              <div>
                <label className="input-label">Hạng thành viên</label>
                <select
                  className="input-field"
                  value={memberTier}
                  onChange={(e) => {
                    setMemberTier(e.target.value as any);
                    setPreviewResult(null);
                  }}
                >
                  <option value="">Tất cả hạng</option>
                  <option value="SILVER">Silver (&lt; 5 triệu)</option>
                  <option value="GOLD">Gold (5 – 20 triệu)</option>
                  <option value="PLATINUM">Platinum (&ge; 20 triệu)</option>
                </select>
              </div>
              <Input
                label="Không đặt lại trong (ngày)"
                type="number"
                min="1"
                placeholder="VD: 90"
                value={inactiveDays}
                onChange={(e) => {
                  setInactiveDays(e.target.value);
                  setPreviewResult(null);
                }}
              />
              <div>
                <label className="input-label">Từng đặt loại phòng</label>
                <select
                  className="input-field"
                  value={roomType}
                  onChange={(e) => {
                    setRoomType(e.target.value as any);
                    setPreviewResult(null);
                  }}
                >
                  <option value="">Tất cả loại phòng</option>
                  <option value="SINGLE">SINGLE</option>
                  <option value="DOUBLE">DOUBLE</option>
                  <option value="SUITE">SUITE</option>
                  <option value="VIP">VIP</option>
                </select>
              </div>
              <Input
                label="Từng đặt tại khu vực"
                placeholder="VD: Đà Nẵng"
                value={roomLocation}
                onChange={(e) => {
                  setRoomLocation(e.target.value);
                  setPreviewResult(null);
                }}
              />
            </div>
          </div>
        )}

        {currentMode !== 'PUBLIC' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <Button
              type="button"
              variant="outline"
              size="sm"
              isLoading={isPreviewing}
              onClick={() => void handlePreviewAudience(currentMode === 'MANUAL' ? 'MANUAL' : 'RULE')}
            >
              Xem trước danh sách nhận
            </Button>

            {previewResult && (
              <div
                style={{
                  background: '#fff',
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  padding: '10px 12px',
                  fontSize: '0.82rem',
                }}
              >
                <div>
                  Có <strong>{previewResult.total}</strong> khách hàng thỏa điều kiện:
                </div>
                {previewResult.users.length > 0 && (
                  <ul style={{ margin: '6px 0 0 16px', maxHeight: '100px', overflowY: 'auto' }}>
                    {previewResult.users.map((u) => (
                      <li key={u.id}>
                        {u.name} ({u.email}) — <strong>{u.tier}</strong> • {u.confirmedCount} đơn
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="admin-page">
      <div className="admin-header-row">
        <div>
          <h1 className="admin-page-title">Mã Giảm Giá & Khuyến Mãi</h1>
          <p className="admin-page-subtitle">
            Tạo voucher công khai hoặc phát riêng theo đối tượng khách hàng kèm thông báo realtime
          </p>
        </div>

        <Button
          variant="accent"
          size="md"
          leftIcon={<FaPlus />}
          onClick={() => {
            resetTargetingForm('PUBLIC');
            setCreateError('');
            setIsCreateOpen(true);
          }}
        >
          Tạo Mã Giảm Giá Mới
        </Button>
      </div>

      {bannerMsg && (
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
          {bannerMsg}
        </div>
      )}

      <Card padding="none" className="admin-table-card">
        <div className="admin-table-responsive">
          <table className="admin-table">
            <thead>
              <tr>
                <th>Mã Voucher</th>
                <th>Tỷ lệ giảm</th>
                <th>Phạm vi</th>
                <th>Đã phát / Đã dùng</th>
                <th>Thời hạn</th>
                <th>Trạng thái</th>
                <th className="admin-actions-col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                [1, 2, 3].map((n) => (
                  <tr key={n}>
                    <td colSpan={7}>
                      <Skeleton height="36px" />
                    </td>
                  </tr>
                ))
              ) : vouchers.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '40px', color: 'var(--text-secondary)' }}>
                    <FaTicketAlt size={32} style={{ color: 'var(--text-light)', marginBottom: '8px' }} />
                    <p>Chưa có mã giảm giá nào</p>
                  </td>
                </tr>
              ) : (
                vouchers.map((v) => {
                  const rowActions: ActionMenuItem[] = [];

                  if (v.scope === 'TARGETED') {
                    rowActions.push({
                      key: 'assign',
                      label: 'Phát thêm cho khách hàng',
                      icon: <FaPaperPlane />,
                      variant: 'accent',
                      onClick: () => {
                        resetTargetingForm('RULE');
                        setAssignError('');
                        setAssignVoucherTarget(v);
                      },
                    });
                  }

                  rowActions.push({
                    key: 'delete',
                    label: 'Xóa mã giảm giá',
                    icon: <FaTrash />,
                    variant: 'danger',
                    dividerBefore: v.scope === 'TARGETED',
                    onClick: () => setDeleteId(v.id),
                  });

                  return (
                    <tr key={v.id}>
                      <td>
                        <div style={{ fontWeight: 800, fontFamily: 'monospace', fontSize: '1.05rem', color: 'var(--primary)' }}>
                          {v.code}
                        </div>
                        {v.description && (
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{v.description}</div>
                        )}
                      </td>
                      <td>
                        <Badge variant="accent" size="sm">
                          -{Number(v.discount) <= 1 ? Math.round(Number(v.discount) * 100) : Number(v.discount)}%
                        </Badge>
                      </td>
                      <td>
                        <Badge variant={v.scope === 'TARGETED' ? 'info' : 'gray'} size="sm">
                          {v.scope === 'TARGETED' ? 'Theo đối tượng' : 'Công khai'}
                        </Badge>
                      </td>
                      <td>
                        {v.scope === 'TARGETED' ? (
                          <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>
                            {v.assignedCount || 0} / {v.usedCount || 0} đã dùng
                          </span>
                        ) : (
                          <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                            Tối đa {v.maxUsesPerUser || 1} lượt/khách
                          </span>
                        )}
                      </td>
                      <td style={{ fontSize: '0.84rem' }}>
                        {new Date(v.startDate).toLocaleDateString('vi-VN')} →{' '}
                        {new Date(v.endDate).toLocaleDateString('vi-VN')}
                      </td>
                      <td>
                        {v.isActive ? (
                          <span style={{ color: 'var(--success)', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 600, fontSize: '0.85rem' }}>
                            <FaCheckCircle /> Đang hoạt động
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.85rem' }}>
                            <FaTimesCircle /> Hết hạn / Tắt
                          </span>
                        )}
                      </td>
                      <td className="admin-actions-col">
                        <ActionMenu
                          items={rowActions}
                          ariaLabel={`Thao tác mã ${v.code}`}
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

      {/* Create Voucher Modal */}
      <Modal
        isOpen={isCreateOpen}
        onClose={() => setIsCreateOpen(false)}
        title="Tạo & Phát Mã Giảm Giá"
        maxWidth="640px"
      >
        {createError && (
          <div style={{ backgroundColor: 'var(--danger-light)', color: 'var(--danger)', padding: '10px', borderRadius: '6px', marginBottom: '14px', fontSize: '0.85rem' }}>
            {createError}
          </div>
        )}

        <form onSubmit={handleCreateVoucher} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <Input
              label="Mã Voucher (viết hoa không dấu) *"
              placeholder="VD: VIP20"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              required
            />

            <Input
              label="Phần trăm giảm giá (%) *"
              type="number"
              placeholder="VD: 20"
              min="1"
              max="90"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              required
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '12px' }}>
            <Input
              label="Mô tả ngắn (hiển thị cho khách)"
              placeholder="VD: Tri ân khách hàng Hạng Vàng"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <Input
              label="Lượt dùng / khách"
              type="number"
              min="1"
              max="100"
              value={maxUsesPerUser}
              onChange={(e) => setMaxUsesPerUser(e.target.value)}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
            <Input
              label="Ngày bắt đầu"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
            />
            <Input
              label="Ngày kết thúc"
              type="date"
              value={endDate}
              min={startDate}
              onChange={(e) => setEndDate(e.target.value)}
              required
            />
          </div>

          {renderTargetingControls(false)}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '6px' }}>
            <Button type="button" variant="outline" onClick={() => setIsCreateOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="accent" isLoading={isSubmitting}>
              {scopeMode === 'PUBLIC' ? 'Tạo Voucher Công Khai' : 'Tạo & Gửi Thông Báo Realtime'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Assign More Modal */}
      <Modal
        isOpen={!!assignVoucherTarget}
        onClose={() => setAssignVoucherTarget(null)}
        title={`Phát Thêm Voucher ${assignVoucherTarget?.code || ''}`}
        maxWidth="600px"
      >
        {assignError && (
          <div style={{ backgroundColor: 'var(--danger-light)', color: 'var(--danger)', padding: '10px', borderRadius: '6px', marginBottom: '14px', fontSize: '0.85rem' }}>
            {assignError}
          </div>
        )}
        <form onSubmit={handleAssignMore} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {renderTargetingControls(true)}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <Button type="button" variant="outline" onClick={() => setAssignVoucherTarget(null)}>
              Đóng
            </Button>
            <Button type="submit" variant="accent" isLoading={isAssigning}>
              Phát Voucher & Gửi Thông Báo
            </Button>
          </div>
        </form>
      </Modal>

      {/* Confirm Delete Modal */}
      <ConfirmModal
        isOpen={!!deleteId}
        onClose={() => setDeleteId(null)}
        onConfirm={handleDelete}
        title="Xóa mã giảm giá"
        message="Bạn có chắc chắn muốn xóa mã voucher này không? Khách hàng sẽ không thể sử dụng mã này được nữa."
        confirmText="Xóa voucher"
        isDanger
        isLoading={isDeleting}
      />
    </div>
  );
};
