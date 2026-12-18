'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** 地図と検索結果を背後に残す。開いている間はブラウザが背景への操作を止める。 */
export function MapDialog({ label, children, onClose, className = 'modal-wide' }: {
  className?: string;
  label: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  return <dialog className={'modal map-dialog ' + className} ref={ref} aria-label={label} aria-modal="true"
    onCancel={(e) => { e.preventDefault(); e.stopPropagation(); onClose(); }}
    onClick={(e) => {
      if (e.target !== e.currentTarget) return;
      const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect();
      if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) onClose();
    }}>
    {children}
  </dialog>;
}
