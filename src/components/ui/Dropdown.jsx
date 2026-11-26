'use client';
import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Icon from './Icon';

const ITEM_SELECTOR = '[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled]), [data-dropdown-item]:not([disabled])';

// Generic popover menu.
//
//   <Dropdown
//     align="end"
//     trigger={({ open, props }) => <button {...props} className="icon-btn">…</button>}
//   >
//     {({ close }) => (<><DropdownItem href="/x" icon="home" title="Home" /> …</>)}
//   </Dropdown>
//
// role="menu" (default): ARIA menu with arrow-key navigation (user menu, language, row actions).
// role="disclosure": a plain panel of links/content for site navigation (no menu semantics, Tab moves through it).
// hover: also opens on mouse hover for devices that can hover (the click/keyboard behaviour is unchanged).
// Always closes on Escape (focus returns to the trigger), on outside click and when focus leaves the dropdown.
export default function Dropdown({
  trigger, children, align = 'start', side = 'bottom', role = 'menu', hover = false,
  className = '', panelClassName = '', onOpenChange,
}) {
  const [open, setOpenState] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const panelRef = useRef(null);
  const hoverTimer = useRef(null);
  const viaKeyboard = useRef(false);
  const uid = useId();
  const panelId = `${uid}-panel`;
  const triggerId = `${uid}-trigger`;
  const isMenu = role === 'menu';

  const setOpen = useCallback((value) => {
    setOpenState(value);
    if (onOpenChange) onOpenChange(value);
  }, [onOpenChange]);
  const close = useCallback(() => setOpen(false), [setOpen]);

  const items = () => (panelRef.current ? Array.from(panelRef.current.querySelectorAll(ITEM_SELECTOR)) : []);
  const focusItem = (index) => {
    const list = items();
    if (!list.length) return;
    list[(index + list.length) % list.length].focus();
  };

  // Keyboard-opened menus move focus to the first item once they are on screen.
  useEffect(() => {
    if (open && isMenu && viaKeyboard.current) {
      const first = items()[0];
      if (first) first.focus();
    }
    if (!open) viaKeyboard.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) close(); };
    const onFocusIn = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) close(); };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        if (triggerRef.current) triggerRef.current.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, close]);

  useEffect(() => () => clearTimeout(hoverTimer.current), []);

  const toggle = () => { viaKeyboard.current = false; setOpen(!open); };
  const onTriggerKeyDown = (e) => {
    if (!isMenu) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      viaKeyboard.current = true;
      if (!open) { setOpen(true); return; }
      focusItem(e.key === 'ArrowDown' ? 0 : -1);
    }
  };
  const onPanelKeyDown = (e) => {
    if (!isMenu) return;
    const list = items();
    const index = list.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); focusItem(index + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focusItem(index - 1); }
    else if (e.key === 'Home') { e.preventDefault(); focusItem(0); }
    else if (e.key === 'End') { e.preventDefault(); focusItem(-1); }
    else if (e.key === 'Tab') close();
  };
  const onPanelClick = (e) => {
    if (e.target.closest('a[href], [role^="menuitem"], [data-dropdown-close]')) close();
  };

  const canHover = () => hover && typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const onMouseEnter = () => { if (!canHover()) return; clearTimeout(hoverTimer.current); setOpen(true); };
  const onMouseLeave = () => { if (!canHover()) return; clearTimeout(hoverTimer.current); hoverTimer.current = setTimeout(() => setOpen(false), 140); };

  const triggerProps = {
    ref: triggerRef,
    id: triggerId,
    'aria-haspopup': isMenu ? 'menu' : undefined,
    'aria-expanded': open,
    'aria-controls': open ? panelId : undefined,
    onClick: toggle,
    onKeyDown: onTriggerKeyDown,
  };

  return (
    <div ref={rootRef} className={`dropdown ${className}`.trim()} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
      {trigger({ open, props: triggerProps })}
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          className={`dropdown-panel ${panelClassName}`.trim()}
          data-align={align}
          data-side={side}
          role={isMenu ? 'menu' : undefined}
          aria-labelledby={isMenu ? triggerId : undefined}
          onKeyDown={onPanelKeyDown}
          onClick={onPanelClick}
        >
          {typeof children === 'function' ? children({ close }) : children}
        </div>
      )}
    </div>
  );
}

// One row inside a Dropdown. Renders a <Link> when `href` is given, otherwise a <button>.
// role: 'menuitem' (default) | 'menuitemradio' | null (plain link inside a disclosure panel).
export function DropdownItem({
  href, icon, title, description, onSelect, tone, checked, current, role = 'menuitem', children, className = '', ...rest
}) {
  const props = {
    className: `dropdown-item ${className}`.trim(),
    'data-tone': tone,
    role: role || undefined,
    'aria-checked': role === 'menuitemradio' ? !!checked : undefined,
    'aria-current': current ? 'page' : undefined,
    ...rest,
  };
  const body = (
    <>
      {icon ? <Icon name={icon} /> : null}
      <span className="dropdown-item-body">
        <span className="dropdown-item-title">{title || children}</span>
        {description ? <span className="dropdown-item-desc">{description}</span> : null}
      </span>
      {checked ? <Icon name="check" className="dropdown-item-check" /> : null}
    </>
  );
  if (href) return <Link href={href} {...props} onClick={onSelect}>{body}</Link>;
  return <button type="button" {...props} onClick={onSelect}>{body}</button>;
}

export function DropdownLabel({ children }) {
  return <div className="dropdown-label" role="presentation">{children}</div>;
}

export function DropdownSeparator() {
  return <hr className="dropdown-sep" role="separator" />;
}
