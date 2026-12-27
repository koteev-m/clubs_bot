import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import './decision-dialog.css';

/** Keep the invoking screen mounted. The native modal isolates focus and pointer input. */
export function DecisionDialog({ title, onBack, subject, children }: {
  title: string;
  onBack?: () => void;
  subject?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector('h2')?.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="nc-decision" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); onBack?.(); }}>
    <header>
      <h2 id={heading} tabIndex={-1}>{title}</h2>
      <button type="button" aria-label="Закрыть" disabled={!onBack} onClick={onBack}><X aria-hidden="true" /></button>
      {subject}
    </header>
    <div className="nc-decision-content">{children}</div>
  </dialog>;
}
