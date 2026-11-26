'use client';
import { useEffect, useId, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon';
import { useLanguage } from '../../lib/LanguageContext';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// false on the server and during hydration, true afterwards: lets a dialog that is open from the first render (a deep link such as
// /projects?project=p2) mount its portal after hydration instead of mismatching the server HTML.
const subscribeNever = () => () => {};
const useIsClient = () => useSyncExternalStore(subscribeNever, () => true, () => false);

// Several modals can be open at once (a confirm on top of a form); only the first one locks scrolling and only the last one unlocks it.
let lockCount = 0;
function useScrollLock(active) {
  useEffect(() => {
    if (!active) return undefined;
    const body = document.body;
    if (lockCount === 0) {
      const gap = window.innerWidth - document.documentElement.clientWidth;
      body.dataset.prevOverflow = body.style.overflow;
      body.dataset.prevPadding = body.style.paddingRight;
      body.style.overflow = 'hidden';
      if (gap > 0) body.style.paddingRight = `${gap}px`;
    }
    lockCount += 1;
    return () => {
      lockCount -= 1;
      if (lockCount === 0) {
        body.style.overflow = body.dataset.prevOverflow || '';
        body.style.paddingRight = body.dataset.prevPadding || '';
      }
    };
  }, [active]);
}

// Accessible dialog and side drawer: portal to <body>, focus trapped inside, Escape and overlay click close it,
// scroll is locked, and focus returns to whatever opened it.
//
//   <Modal open={open} onClose={close} title="…" description="…" footer={<>…buttons…</>}>…</Modal>
//
// size: sm | md | lg.   variant: dialog | drawer (side: end | start).   dismissible={false} for must-answer dialogs.
// onSubmit: wraps body + footer in a <form noValidate> so Enter submits (footer buttons use type="submit").
// Add data-autofocus to the element that should receive focus first; otherwise the first field/button does.
export default function Modal({
  open, onClose, title, description, children, footer, size = 'md', variant = 'dialog', side = 'end',
  dismissible = true, role = 'dialog', onSubmit, className = '',
}) {
  const { t } = useLanguage();
  const uid = useId();
  const dialogRef = useRef(null);
  const returnFocus = useRef(null);

  const isClient = useIsClient();

  useScrollLock(open && isClient);

  useEffect(() => {
    if (!open || !isClient) return undefined;
    returnFocus.current = document.activeElement;
    const node = dialogRef.current;
    if (node) {
      const target = node.querySelector('[data-autofocus]')
        || Array.from(node.querySelectorAll(FOCUSABLE)).find((el) => !el.classList.contains('modal-close'))
        || node;
      target.focus();
    }
    return () => {
      const el = returnFocus.current;
      if (el && typeof el.focus === 'function' && document.contains(el)) el.focus();
    };
  }, [open, isClient]);

  if (!open || !isClient) return null;

  const titleId = `${uid}-title`;
  const descId = `${uid}-desc`;

  const onKeyDown = (e) => {
    if (e.key === 'Escape' && dismissible) {
      e.stopPropagation();
      if (onClose) onClose();
      return;
    }
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const list = Array.from(dialogRef.current.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!list.length) { e.preventDefault(); dialogRef.current.focus(); return; }
    const first = list[0];
    const last = list[list.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === dialogRef.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  };

  const content = (
    <>
      <div className="modal-head">
        <div>
          <h2 id={titleId} className="modal-title">{title}</h2>
          {description ? <p id={descId} className="modal-desc">{description}</p> : null}
        </div>
        {dismissible ? (
          <button type="button" className="icon-btn icon-btn-sm modal-close" aria-label={t('ui.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        ) : null}
      </div>
      <div className="modal-body">{children}</div>
      {footer ? <div className="modal-foot">{footer}</div> : null}
    </>
  );

  return createPortal(
    <div
      className="modal-overlay"
      data-variant={variant}
      data-side={side}
      onMouseDown={(e) => { if (dismissible && e.target === e.currentTarget && onClose) onClose(); }}
      onKeyDown={onKeyDown}
    >
      <div
        ref={dialogRef}
        role={role}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={`modal ${className}`.trim()}
        data-size={size}
        data-variant={variant}
        data-side={side}
      >
        {onSubmit ? <form className="modal-form" noValidate onSubmit={onSubmit}>{content}</form> : content}
      </div>
    </div>,
    document.body,
  );
}
