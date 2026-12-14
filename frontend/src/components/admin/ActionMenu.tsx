import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FaEllipsisH } from 'react-icons/fa';
import './ActionMenu.css';

export interface ActionMenuItem {
  key: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  variant?: 'default' | 'accent' | 'success' | 'danger';
  disabled?: boolean;
  dividerBefore?: boolean;
}

interface ActionMenuProps {
  items: ActionMenuItem[];
  disabled?: boolean;
  isLoading?: boolean;
  ariaLabel?: string;
}

interface MenuCoords {
  right: number;
  top?: number;
  bottom?: number;
}

export const ActionMenu: React.FC<ActionMenuProps> = ({
  items,
  disabled = false,
  isLoading = false,
  ariaLabel = 'Mở thao tác',
}) => {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const computeCoords = (): MenuCoords | null => {
    const btn = buttonRef.current;
    if (!btn) return null;
    const rect = btn.getBoundingClientRect();
    const dividerCount = items.filter((i, idx) => i.dividerBefore && idx > 0).length;
    const estimatedHeight = items.length * 38 + dividerCount * 9 + 14;
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpward = spaceBelow < estimatedHeight + 12 && spaceAbove > spaceBelow;
    const right = Math.max(8, window.innerWidth - rect.right);

    if (openUpward) {
      return {
        right,
        bottom: Math.max(8, window.innerHeight - rect.top + 6),
      };
    }

    return {
      right,
      top: Math.max(8, rect.bottom + 6),
    };
  };

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    const handleViewportChange = () => {
      setOpen(false);
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleViewportChange, true);
    window.addEventListener('resize', handleViewportChange);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleViewportChange, true);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [open]);

  if (items.length === 0) {
    return <span className="action-menu-empty">—</span>;
  }

  const handleToggle = () => {
    if (disabled || isLoading) return;
    if (open) {
      setOpen(false);
      return;
    }
    setCoords(computeCoords());
    setOpen(true);
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`action-menu-trigger ${open ? 'open' : ''} ${isLoading ? 'loading' : ''}`}
        onClick={handleToggle}
        disabled={disabled || isLoading}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={ariaLabel}
      >
        <FaEllipsisH />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            className="action-menu-popover"
            role="menu"
            style={{
              right: `${coords.right}px`,
              ...(coords.top !== undefined ? { top: `${coords.top}px` } : {}),
              ...(coords.bottom !== undefined ? { bottom: `${coords.bottom}px` } : {}),
            }}
          >
            {items.map((item, idx) => (
              <React.Fragment key={item.key}>
                {item.dividerBefore && idx > 0 && <div className="action-menu-divider" />}
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  className={`action-menu-item variant-${item.variant || 'default'}`}
                  onClick={() => {
                    if (item.disabled) return;
                    setOpen(false);
                    item.onClick();
                  }}
                >
                  {item.icon && <span className="action-menu-icon">{item.icon}</span>}
                  <span>{item.label}</span>
                </button>
              </React.Fragment>
            ))}
          </div>,
          document.body
        )}
    </>
  );
};
