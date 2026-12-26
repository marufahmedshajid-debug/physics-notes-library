import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { ChevronLeft, ChevronRight, Inbox, TriangleAlert, X } from 'lucide-react';
import { Link } from '../utils/router';
import { bn } from '../utils/format';

type Variant = 'primary' | 'secondary' | 'danger';
const variants: Record<Variant, string> = {
  primary: 'bg-pen text-white hover:bg-pen-dark',
  secondary: 'border border-rule bg-white text-ink hover:border-pen',
  danger: 'border border-margin/40 bg-white text-margin hover:bg-margin hover:text-white',
};
const buttonClass = (variant: Variant, small?: boolean) =>
  `inline-flex items-center justify-center gap-2 rounded-lg font-medium disabled:cursor-not-allowed disabled:opacity-50 ${small ? 'min-h-9 px-3 text-sm' : 'min-h-11 px-5'} ${variants[variant]}`;

export function Button({ variant = 'primary', small, loading, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean; loading?: boolean }) {
  return (
    <button type="button" className={`${buttonClass(variant, small)} ${className}`} {...props} disabled={props.disabled || loading}>
      {loading && <Spinner small />}
      {children}
    </button>
  );
}

export function ButtonLink({ to, variant = 'primary', small, children }: { to: string; variant?: Variant; small?: boolean; children: ReactNode }) {
  return <Link to={to} className={buttonClass(variant, small)}>{children}</Link>;
}

export function Spinner({ small }: { small?: boolean }) {
  return <span aria-hidden className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${small ? 'size-4' : 'size-7'}`} />;
}

export function Loading({ label = 'লোড হচ্ছে…' }: { label?: string }) {
  return (
    <div role="status" className="flex flex-col items-center gap-3 py-16 text-muted">
      <Spinner />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-rule bg-white px-6 py-12 text-center">
      <Inbox className="size-8 text-muted" aria-hidden />
      <p className="font-medium">{title}</p>
      {children && <div className="text-sm text-muted">{children}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-xl border border-margin/30 bg-white px-6 py-12 text-center">
      <TriangleAlert className="size-8 text-margin" aria-hidden />
      <p>{message}</p>
      {onRetry && <Button variant="secondary" small onClick={onRetry}>আবার চেষ্টা করুন</Button>}
    </div>
  );
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'error' }) {
  return (
    <div role={tone === 'error' ? 'alert' : undefined} className={`rounded-lg border px-4 py-3 text-sm leading-relaxed ${tone === 'error' ? 'border-margin/30 bg-red-50 text-margin' : 'border-rule bg-blue-50/60'}`}>
      {children}
    </div>
  );
}

const control = 'w-full rounded-lg border border-slate-300 bg-white px-3 text-base text-ink placeholder:text-muted/70 focus:border-pen disabled:bg-slate-100 aria-[invalid=true]:border-margin';

interface FieldProps {
  label: string;
  error?: string;
  hint?: ReactNode;
  optional?: boolean;
}
function Field({ id, label, error, hint, optional, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
        {optional && <span className="font-normal text-muted"> (ঐচ্ছিক)</span>}
      </label>
      {children}
      {hint && <p className="text-xs text-muted">{hint}</p>}
      {error && <p className="text-xs text-margin">{error}</p>}
    </div>
  );
}

export function Input({ label, error, hint, optional, ...props }: FieldProps & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <Field {...{ id, label, error, hint, optional }}>
      <input id={id} aria-invalid={!!error} className={`${control} min-h-11 py-2`} {...props} />
    </Field>
  );
}

export function Textarea({ label, error, hint, optional, ...props }: FieldProps & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <Field {...{ id, label, error, hint, optional }}>
      <textarea id={id} aria-invalid={!!error} rows={4} className={`${control} py-2`} {...props} />
    </Field>
  );
}

export function Select({ label, error, hint, optional, children, ...props }: FieldProps & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <Field {...{ id, label, error, hint, optional }}>
      <select id={id} aria-invalid={!!error} className={`${control} min-h-11`} {...props}>{children}</select>
    </Field>
  );
}

export function Checkbox({ checked, onChange, error, children }: { checked: boolean; onChange: (v: boolean) => void; error?: string; children: ReactNode }) {
  return (
    <div>
      <label className="flex items-start gap-3 text-sm leading-relaxed">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 size-5 shrink-0 accent-[#2547b8]" />
        <span>{children}</span>
      </label>
      {error && <p className="mt-1 pl-8 text-xs text-margin">{error}</p>}
    </div>
  );
}

const badgeTones: Record<string, string> = {
  published: 'bg-emerald-100 text-emerald-900', resolved: 'bg-emerald-100 text-emerald-900', completed: 'bg-emerald-100 text-emerald-900', actioned: 'bg-emerald-100 text-emerald-900', active: 'bg-emerald-100 text-emerald-900',
  pending: 'bg-amber-100 text-amber-900', reviewing: 'bg-amber-100 text-amber-900', under_review: 'bg-amber-100 text-amber-900',
  approved: 'bg-blue-100 text-blue-900', accepted: 'bg-blue-100 text-blue-900', open: 'bg-blue-100 text-blue-900', admin: 'bg-blue-100 text-blue-900',
  rejected: 'bg-red-100 text-red-900', removed: 'bg-red-100 text-red-900', disabled: 'bg-red-100 text-red-900',
};
export function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-medium ${badgeTones[tone] ?? 'bg-slate-100 text-slate-800'}`}>{children}</span>;
}

export function Pagination({ page, hasMore, onChange }: { page: number; hasMore: boolean; onChange: (page: number) => void }) {
  if (page === 1 && !hasMore) return null;
  return (
    <nav aria-label="পৃষ্ঠা" className="mt-6 flex items-center justify-between">
      <Button variant="secondary" small disabled={page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft className="size-4" aria-hidden />আগের</Button>
      <span className="text-sm text-muted">পৃষ্ঠা {bn(page)}</span>
      <Button variant="secondary" small disabled={!hasMore} onClick={() => onChange(page + 1)}>পরের<ChevronRight className="size-4" aria-hidden /></Button>
    </nav>
  );
}

export function Modal({ open, onClose, title, wide, children }: { open: boolean; onClose: () => void; title: string; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
  }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title} className={`m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl bg-white p-0 text-ink backdrop:bg-ink/50 ${wide ? 'max-w-4xl' : 'max-w-lg'}`}>
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-rule bg-white px-5 py-3">
        <h2 className="font-semibold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="বন্ধ করুন" className="grid size-10 place-items-center rounded-lg hover:bg-page"><X className="size-5" /></button>
      </div>
      <div className="p-5">{children}</div>
    </dialog>
  );
}

// ---- Toasts ----
type ToastFn = (message: string, tone?: 'success' | 'error') => void;
const ToastCtx = createContext<ToastFn>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; message: string; tone: string }[]>([]);
  const show = useCallback<ToastFn>((message, tone = 'success') => {
    const id = Date.now() + Math.random();
    setItems((list) => [...list, { id, message, tone }]);
    setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4">
        {items.map((t) => (
          <div key={t.id} className={`max-w-md rounded-lg px-4 py-2.5 text-sm text-white shadow-lg ${t.tone === 'error' ? 'bg-margin' : 'bg-ink'}`}>{t.message}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---- Confirmation dialog ----
interface ConfirmOptions {
  title: string;
  body: string;
  action: string;
  danger?: boolean;
}
const ConfirmCtx = createContext<(o: ConfirmOptions) => Promise<boolean>>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const ask = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ ...o, resolve })), []);
  const finish = (value: boolean) => {
    pending?.resolve(value);
    setPending(null);
  };
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      <Modal open={!!pending} onClose={() => finish(false)} title={pending?.title ?? ''}>
        <p className="mb-6 leading-relaxed">{pending?.body}</p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={() => finish(false)}>ফিরে যান</Button>
          <Button variant={pending?.danger ? 'danger' : 'primary'} onClick={() => finish(true)}>{pending?.action}</Button>
        </div>
      </Modal>
    </ConfirmCtx.Provider>
  );
}
