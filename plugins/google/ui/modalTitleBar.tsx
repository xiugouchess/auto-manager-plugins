import type { ReactNode } from 'react';

export function ModalTitleBar({
  title,
  onClose,
  disabled = false,
  children,
}: {
  title: string;
  onClose: () => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  return (
    <header className="modal-title-bar">
      <strong>{title}</strong>
      {children}
      <button type="button" aria-label="关闭" disabled={disabled} onClick={onClose}>×</button>
    </header>
  );
}
