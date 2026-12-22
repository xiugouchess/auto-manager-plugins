import type { ReactNode } from 'react';

export function ModalTitleBar({ title, onClose, children }: { title: string; onClose: () => void; children?: ReactNode }) {
  return <header className="modal-title-bar"><strong>{title}</strong>{children}<button type="button" aria-label="关闭" onClick={onClose}>×</button></header>;
}
