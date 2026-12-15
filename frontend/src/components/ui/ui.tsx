import { forwardRef, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, X } from 'lucide-react';
import './ui.css';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: ButtonVariant; loading?: boolean; }

export function Button({ variant = 'secondary', loading = false, disabled, children, className = '', ...props }: ButtonProps) {
  return <button className={`ui-button ui-button--${variant} ${className}`} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
    {loading && <LoaderCircle className="ui-spinner" size={16} aria-hidden="true" />}{children}
  </button>;
}

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { label: string }>(function IconButton({ label, className = '', ...props }, ref) {
  const action = /^(edit|delete|view|archive|close|dismiss)/i.exec(label)?.[1]?.toLowerCase();
  return <button ref={ref} className={`ui-icon-button ${action ? `ui-icon-button--${action === 'dismiss' ? 'close' : action}` : ''} ${className}`} aria-label={label} title={label} {...props} />;
});

export function ActionButton({ action, label, className = '', children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { action: 'edit' | 'delete' | 'view' | 'archive' | 'close' | 'save'; label: string }) {
  return <button className={`ui-action-button ui-action-button--${action} ${className}`} type="button" aria-label={label} title={label} {...props}>{children}</button>;
}

export function Card({ children, className = '', as: Element = 'section', ...props }: { children: ReactNode; className?: string; as?: 'section' | 'article' | 'div' } & React.HTMLAttributes<HTMLElement>) {
  return <Element className={`ui-card ${className}`} {...props}>{children}</Element>;
}

export function StatCard({ label, value, detail, icon, accent = 'primary' }: { label: string; value: string; detail: string; icon: ReactNode; accent?: string }) {
  return <Card className={`ui-stat-card ui-stat-card--${accent}`}>
    <div className="ui-stat-card__top"><span className="ui-stat-card__icon" aria-hidden="true">{icon}</span><span>{label}</span></div>
    <p className="ui-stat-card__value">{value}</p><p className="ui-stat-card__detail">{detail}</p>
  </Card>;
}

export function PageHeader({ title, description, eyebrow, actions }: { title: string; description: string; eyebrow?: string; actions?: ReactNode }) {
  return <header className="ui-page-header"><div>{eyebrow && <p className="ui-eyebrow">{eyebrow}</p>}<h1>{title}</h1><p>{description}</p></div>{actions && <div className="ui-page-header__actions">{actions}</div>}</header>;
}

export function SectionHeader({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return <div className="ui-section-header"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>;
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'success' | 'warning' | 'error' | 'info' }) {
  return <span className={`ui-badge ui-badge--${tone}`}><span className="ui-badge__dot" aria-hidden="true" />{children}</span>;
}

interface FieldProps { label: string; hint?: string; error?: string; id?: string; }
function Field({ label, hint, error, id, children }: FieldProps & { children: (fieldId: string, describedBy?: string) => ReactNode }) {
  const generatedId = useId(); const fieldId = id ?? generatedId; const hintId = hint ? `${fieldId}-hint` : undefined; const errorId = error ? `${fieldId}-error` : undefined;
  return <div className="ui-field"><label className="ui-field__label" htmlFor={fieldId}>{label}</label>{children(fieldId, [hintId, errorId].filter(Boolean).join(' ') || undefined)}{hint && <p className="ui-field__hint" id={hintId}>{hint}</p>}{error && <p className="ui-field__error" id={errorId}>{error}</p>}</div>;
}

export function Input({ label, hint, error, id, ...props }: InputHTMLAttributes<HTMLInputElement> & FieldProps) {
  return <Field label={label} hint={hint} error={error} id={id}>{(fieldId, describedBy) => <input className="ui-control" id={fieldId} aria-invalid={!!error} aria-describedby={describedBy} {...props} />}</Field>;
}

export function Textarea({ label, hint, error, id, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & FieldProps) {
  return <Field label={label} hint={hint} error={error} id={id}>{(fieldId, describedBy) => <textarea className="ui-control ui-control--textarea" id={fieldId} aria-invalid={!!error} aria-describedby={describedBy} {...props} />}</Field>;
}

export function Select({ label, hint, error, id, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & FieldProps) {
  return <Field label={label} hint={hint} error={error} id={id}>{(fieldId, describedBy) => <select className="ui-control" id={fieldId} aria-invalid={!!error} aria-describedby={describedBy} {...props}>{children}</select>}</Field>;
}

export function Checkbox({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <label className="ui-checkbox"><input type="checkbox" {...props} /><span className="ui-checkbox__box" aria-hidden="true" />{label}</label>;
}

export function Toggle({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="ui-toggle" disabled={disabled} onClick={() => onChange(!checked)}><span /></button>;
}

export function ProgressBar({ value, label, tone = 'primary' }: { value: number | null; label: string; tone?: string }) {
  const bounded = value === null ? undefined : Math.max(0, Math.min(100, value));
  return <div className={`ui-progress ui-progress--${tone}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={bounded} aria-valuetext={value === null ? 'Not available yet' : `${Math.round(bounded!)}%`}><span style={bounded === undefined ? undefined : { width: `${bounded}%` }} /></div>;
}

export function CircularProgress({ value, label, tone = 'water' }: { value: number | null; label: string; tone?: string }) {
  const bounded = value === null ? null : Math.max(0, Math.min(100, value));
  return <div className={`ui-circular-progress ui-circular-progress--${tone}`} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={bounded ?? undefined} aria-valuetext={bounded === null ? 'Not available yet' : `${Math.round(bounded)}%`} style={{ '--progress-value': `${bounded ?? 0}%` } as CSSProperties}><span>{bounded === null ? '—' : `${Math.round(bounded)}%`}</span></div>;
}

export function Modal({ open, title, onClose, children, labelledBy }: { open: boolean; title: string; onClose: () => void; children: ReactNode; labelledBy?: string }) {
  const dialogRef = useRef<HTMLDivElement>(null); const titleId = useId();
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const focusables = () => dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])');
    const first = focusables()?.[0]; (first ?? dialog)?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
      if (event.key === 'Tab') {
        const nodes = focusables(); if (!nodes?.length) { event.preventDefault(); dialog?.focus(); return; }
        if (event.shiftKey && document.activeElement === nodes[0]) { event.preventDefault(); nodes[nodes.length - 1]?.focus(); }
        else if (!event.shiftKey && document.activeElement === nodes[nodes.length - 1]) { event.preventDefault(); nodes[0]?.focus(); }
      }
    };
    document.addEventListener('keydown', keydown); document.body.classList.add('ui-dialog-open');
    return () => { document.removeEventListener('keydown', keydown); document.body.classList.remove('ui-dialog-open'); previous?.focus(); };
  }, [open, onClose]);
  if (!open || typeof document === 'undefined') return null;
  return createPortal(<div className="ui-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="ui-modal" ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={labelledBy ?? titleId} tabIndex={-1}><div className="ui-modal__header"><h2 id={titleId}>{title}</h2><IconButton label="Close dialog" onClick={onClose}><X size={18} aria-hidden="true" /></IconButton></div><div className="ui-modal__body">{children}</div></div></div>, document.body);
}

export function Dropdown({ label, trigger, children, align = 'end' }: { label: string; trigger: ReactNode; children: ReactNode; align?: 'start' | 'end' }) {
  const [open, setOpen] = useState(false); const root = useRef<HTMLDivElement>(null); const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', key); };
  }, [open]);
  return <div className={`ui-dropdown ui-dropdown--${align}`} ref={root}><button className="ui-dropdown__trigger" ref={button} type="button" aria-label={label} aria-expanded={open} onClick={() => setOpen((value) => !value)}>{trigger}</button>{open && <div className="ui-dropdown__panel" role="region" aria-label={label}>{children}</div>}</div>;
}

export function Tooltip({ label, children }: { label: string; children: ReactNode }) {
  return <span className="ui-tooltip" data-tooltip={label}>{children}<span className="sr-only">{label}</span></span>;
}

export function Tabs({ tabs, value, onChange, label = 'View options' }: { tabs: Array<{ value: string; label: string }>; value: string; onChange: (value: string) => void; label?: string }) {
  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const nextIndex = (() => {
      if (event.key === 'ArrowRight') return (index + 1) % tabs.length;
      if (event.key === 'ArrowLeft') return (index - 1 + tabs.length) % tabs.length;
      if (event.key === 'Home') return 0;
      if (event.key === 'End') return tabs.length - 1;
      return null;
    })();
    if (nextIndex === null) return;
    event.preventDefault(); onChange(tabs[nextIndex]!.value);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }
  return <div className="ui-tabs" role="tablist" aria-label={label}>{tabs.map((tab, index) => <button key={tab.value} type="button" role="tab" aria-selected={value === tab.value} tabIndex={value === tab.value ? 0 : -1} onKeyDown={(event) => handleKeyDown(event, index)} onClick={() => onChange(tab.value)}>{tab.label}</button>)}</div>;
}

export function EmptyState({ title, description, icon }: { title: string; description: string; icon?: ReactNode }) {
  return <div className="ui-empty-state"><span className="ui-empty-state__icon" aria-hidden="true">{icon}</span><h3>{title}</h3><p>{description}</p></div>;
}

export function LoadingSpinner({ label = 'Loading' }: { label?: string }) {
  return <div className="ui-loading" role="status" aria-label={label}><LoaderCircle className="ui-spinner" size={20} aria-hidden="true" /><span>{label}</span></div>;
}

export function Skeleton({ className = '', label = 'Loading content' }: { className?: string; label?: string }) {
  return <div className={`ui-skeleton ${className}`} role="status" aria-label={label} />;
}

export function ErrorState({ title = 'Something went wrong', description, onRetry }: { title?: string; description: string; onRetry?: () => void }) {
  return <div className="ui-error-state" role="alert"><h3>{title}</h3><p>{description}</p>{onRetry && <Button onClick={onRetry}>Try again</Button>}</div>;
}

export function Alert({ title, children, tone = 'info' }: { title?: string; children: ReactNode; tone?: 'info' | 'success' | 'warning' | 'error' }) {
  return <div className={`ui-alert ui-alert--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>{title && <strong>{title}</strong>}<div>{children}</div></div>;
}

export function Toast({ message, onDismiss, tone = 'success', persistent = false }: { message: string; onDismiss: () => void; tone?: 'success' | 'error' | 'warning' | 'info'; persistent?: boolean }) {
  const dismissRef = useRef(onDismiss); dismissRef.current = onDismiss;
  useEffect(() => { if (persistent || !message) return; const timer = window.setTimeout(() => dismissRef.current(), 5000); return () => window.clearTimeout(timer); }, [message, persistent]);
  if (!message) return null;
  return <div className={`ui-toast ui-toast--${tone}`} role={tone === 'error' && persistent ? 'alert' : 'status'} aria-live={tone === 'error' && persistent ? 'assertive' : 'polite'}><span>{message}</span><IconButton label="Dismiss notification" onClick={onDismiss}><X size={16} aria-hidden="true" /></IconButton></div>;
}

export function ConfirmDialog({ open, title, description, confirmLabel = 'Confirm', onConfirm, onClose, danger = false }: { open: boolean; title: string; description: string; confirmLabel?: string; onConfirm: () => void; onClose: () => void; danger?: boolean }) {
  return <Modal open={open} title={title} onClose={onClose}><p className="ui-confirm-description">{description}</p><div className="ui-confirm-actions"><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>{confirmLabel}</Button></div></Modal>;
}
