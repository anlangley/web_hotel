import React, { useCallback, useEffect, useState } from 'react';
import { Outlet, Link, useNavigate } from 'react-router-dom';
import { FaBell, FaTimes } from 'react-icons/fa';
import { Sidebar } from './Sidebar';
import { useAuth } from '../../hooks/useAuth';
import {
  useNotificationStream,
  type RealtimeNotificationPayload,
} from '../../hooks/useNotificationStream';
import './Header.css';

export const AdminLayout: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [toastNotif, setToastNotif] = useState<RealtimeNotificationPayload | null>(null);

  useNotificationStream(
    !!user,
    useCallback((notif) => {
      setToastNotif(notif);
    }, []),
    user?.id
  );

  useEffect(() => {
    if (!toastNotif) return;
    const timer = setTimeout(() => setToastNotif(null), 6000);
    return () => clearTimeout(timer);
  }, [toastNotif]);

  const handleToastClick = (notif: RealtimeNotificationPayload) => {
    setToastNotif(null);
    if (notif.type === 'REFUND') {
      navigate('/admin/refunds');
    } else if (notif.type === 'BOOKING') {
      navigate('/admin/bookings');
    } else {
      navigate('/profile/notifications');
    }
  };

  return (
    <div style={{ display: 'flex', minHeight: '100vh', backgroundColor: '#F1F5F9' }}>
      <Sidebar />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        {/* Admin Top Navbar */}
        <header
          style={{
            height: '64px',
            backgroundColor: 'var(--surface)',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 var(--spacing-xl)',
            position: 'sticky',
            top: 0,
            zIndex: 10,
          }}
        >
          <div style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
            Hệ thống Quản trị Khách sạn
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <span style={{ fontSize: '0.9rem', color: 'var(--text-secondary)' }}>
              Xin chào, <strong>{user?.name || user?.email}</strong>
            </span>
            <Link
              to="/profile"
              style={{
                width: '36px',
                height: '36px',
                borderRadius: 'var(--radius-round)',
                backgroundColor: 'var(--primary)',
                color: 'var(--text-white)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: '0.9rem',
              }}
            >
              {(user?.name || user?.email || 'A')[0].toUpperCase()}
            </Link>
          </div>
        </header>

        {/* Content Area */}
        <main style={{ flex: 1, padding: 'var(--spacing-xl)', overflowY: 'auto' }}>
          <Outlet />
        </main>
      </div>

      {toastNotif && (
        <div
          className="realtime-toast"
          role="alert"
          onClick={() => handleToastClick(toastNotif)}
        >
          <div className="realtime-toast-icon">
            <FaBell />
          </div>
          <div className="realtime-toast-content">
            <div className="realtime-toast-title">{toastNotif.title}</div>
            <div className="realtime-toast-msg">{toastNotif.message}</div>
          </div>
          <button
            type="button"
            className="realtime-toast-close"
            onClick={(e) => {
              e.stopPropagation();
              setToastNotif(null);
            }}
            aria-label="Đóng thông báo"
          >
            <FaTimes />
          </button>
        </div>
      )}
    </div>
  );
};
