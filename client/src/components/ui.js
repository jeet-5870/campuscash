import { createContext, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { BadgeCheck, Download, Inbox, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useAction, useCooldown } from '../hooks';
import usePageMeta from '../hooks/usePageMeta';
import { api } from '../services/api';
import { CITIES, inr } from '../utils';

export function Button({ pending, pendingLabel, variant = 'primary', type = 'button', disabled, children, ...props }) {
  return (
    <button type={type} className={`btn btn-${variant}`} disabled={disabled || Boolean(pending)} aria-busy={Boolean(pending)} {...props}>
      {pending && <LoaderCircle className="spin" size={18} aria-hidden="true" />}
      {pending && pendingLabel ? pendingLabel : children}
    </button>
  );
}

export function ExportButton({ label, onExport, disabled, ...props }) {
  return (
    <Button variant="secondary" disabled={disabled} onClick={onExport} {...props}>
      <Download size={18} aria-hidden="true" />{label}
    </Button>
  );
}

export function Field({ label, error, hint, optional, as: Tag = 'input', children, ...props }) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}{optional && <span className="muted"> (optional)</span>}</label>
      <Tag id={id} aria-invalid={Boolean(error)} aria-describedby={describedBy} {...props}>{children}</Tag>
      {hint && <p id={`${id}-hint`} className="hint">{hint}</p>}
      {error && <p id={`${id}-error`} className="field-error">{error}</p>}
    </div>
  );
}

export function Check({ label, error, ...props }) {
  const id = useId();
  return (
    <div className="field">
      <label className="check">
        <input type="checkbox" aria-invalid={Boolean(error)} aria-describedby={error ? id : undefined} {...props} />
        <span>{label}</span>
      </label>
      {error && <p id={id} className="field-error">{error}</p>}
    </div>
  );
}

export function Options({ list, placeholder }) {
  return (
    <>
      {placeholder && <option value="">{placeholder}</option>}
      {list.map((item) => {
        const [value, label] = Array.isArray(item) ? item : [item, item];
        return <option key={value} value={value}>{label}</option>;
      })}
    </>
  );
}

export const CityList = () => (
  <datalist id="cities">{CITIES.map((city) => <option key={city} value={city} />)}</datalist>
);

export function FormError({ error }) {
  if (!error) return null;
  return (
    <p className="alert" role="alert">
      <TriangleAlert size={18} aria-hidden="true" />
      {error.fields ? 'Check the highlighted fields.' : error.message}
    </p>
  );
}

// The live region stays mounted so screen readers announce new messages.
export const Notice = ({ message }) => (
  <div role="status">{message && <p className="notice"><BadgeCheck size={20} aria-hidden="true" />{message}</p>}</div>
);

// The server sends at most one link a minute, so the button waits that long after each send.
export function ResendVerification({ email, wait: initialWait = 0 }) {
  const [wait, setWait] = useCooldown(initialWait);
  const [message, setMessage] = useState('');
  const { pending, error, run } = useAction();
  const resend = () => run(async () => {
    setMessage((await api.post('/auth/resend-verification', { email })).message);
    setWait(60);
  });
  return (
    <div className="stack">
      <Button variant="secondary" pending={pending} pendingLabel="Sending…" disabled={wait > 0} onClick={resend}>
        {wait > 0 ? `Resend in ${wait}s` : 'Resend verification link'}
      </Button>
      <Notice message={message} />
      <FormError error={error} />
    </div>
  );
}

export function PageHeader({ title, description, meta, children }) {
  usePageMeta({ title: `${title} | CampusCash`, description: meta || description });
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p className="muted">{description}</p>}
      </div>
      {children}
    </div>
  );
}

export const Loading = ({ label = 'Loading' }) => (
  <div className="state" role="status">
    <LoaderCircle className="spin" size={28} aria-hidden="true" />
    <p>{label}…</p>
  </div>
);

export const ErrorState = ({ error, onRetry, children }) => (
  <div className="state" role="alert">
    <TriangleAlert size={28} aria-hidden="true" />
    <p>{error.message}</p>
    <div className="actions">
      <Button onClick={onRetry}>Try again</Button>
      {children}
    </div>
  </div>
);

export const EmptyState = ({ title, children }) => (
  <div className="state empty">
    <Inbox size={28} aria-hidden="true" />
    <h2>{title}</h2>
    {children}
  </div>
);

const Bone = ({ w = '100%', h = 16, round }) => (
  <span className={`bone${round ? ' bone-round' : ''}`} style={{ width: w, height: h }} />
);

const Grouped = createContext(false);

// The wrapper is the live region; the shapes are decoration. Inside a group only the group announces.
function SkeletonShell({ className, label = 'Loading', children }) {
  if (useContext(Grouped)) return <div className={className}>{children}</div>;
  return (
    <div className={className} role="status" aria-busy="true">
      <span className="sr-only">{label}…</span>
      {children}
    </div>
  );
}

export const SkeletonGroup = ({ label = 'Loading', children }) => (
  <div className="stack" role="status" aria-busy="true">
    <span className="sr-only">{label}…</span>
    <Grouped.Provider value>{children}</Grouped.Provider>
  </div>
);

export const SkeletonCard = ({ count = 1, label }) => (
  <SkeletonShell className="grid" label={label}>
    {Array.from({ length: count }, (_, index) => (
      <div key={index} className="card" aria-hidden="true">
        <Bone w="70%" h={22} /><Bone w="45%" /><Bone h={96} /><Bone h={44} />
      </div>
    ))}
  </SkeletonShell>
);

export const SkeletonRow = ({ count = 4, label }) => (
  <SkeletonShell className="stack" label={label}>
    {Array.from({ length: count }, (_, index) => (
      <div key={index} className="skeleton-row" aria-hidden="true">
        <Bone w={40} h={40} round />
        <div><Bone w="60%" /><Bone w="35%" /></div>
        <Bone w={72} h={32} />
      </div>
    ))}
  </SkeletonShell>
);

export const SkeletonKpiGrid = ({ count = 4, label }) => (
  <SkeletonShell className={`kpis${count === 4 ? ' kpis-4' : ''}`} label={label}>
    {Array.from({ length: count }, (_, index) => (
      <div key={index} className="card" aria-hidden="true"><Bone w="50%" /><Bone w="70%" h={32} /></div>
    ))}
  </SkeletonShell>
);

export function Async({ resources, skeleton = <SkeletonCard count={3} />, children }) {
  const failed = resources.find((resource) => resource.error);
  if (failed) return <ErrorState error={failed.error} onRetry={() => resources.forEach((r) => r.reload())} />;
  if (resources.some((resource) => !resource.data)) return skeleton;
  const refreshing = resources.some((resource) => resource.loading);
  return (
    <div className={refreshing ? 'refreshing' : undefined} aria-busy={refreshing}>
      {children(...resources.map((resource) => resource.data))}
    </div>
  );
}

const TONES = {
  Selected: 'info', Contacted: 'info', 'Verified college': 'info',
  Submitted: 'warn', 'Changes requested': 'warn', Expired: 'warn',
  Approved: 'good', Admitted: 'good', Open: 'good',
  Rejected: 'bad',
  Verified: 'info', Pending: 'warn', Active: 'good', Suspended: 'bad', 'Owner suspended': 'bad',
};

export const Badge = ({ value }) => <span className={`badge badge-${TONES[value] || 'plain'}`}>{value}</span>;

export const Facts = ({ items }) => (
  <dl className="facts">
    {items.map(([term, detail]) => (
      <div key={term}><dt>{term}</dt><dd>{detail}</dd></div>
    ))}
  </dl>
);

export const Stub = ({ amount, caption, children }) => (
  <div className="stub">
    <p><strong className="money">{inr(amount)}</strong> {caption}</p>
    {children}
  </div>
);

export function Segmented({ label, options, value, onChange }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>{text}</button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, busy, children }) {
  const ref = useRef(null);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close(); // Closing before removal returns focus to the trigger.
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      // Browsers may force-close on a repeated Esc. The `open` check skips StrictMode's remount.
      onClose={() => { if (!ref.current?.open) onClose(); }}
    >
      <div className="dialog-header">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-btn" onClick={onClose} disabled={Boolean(busy)} aria-label="Close">
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function ConfirmDialog({ title, confirmLabel, pendingLabel = 'Working…', variant, onConfirm, onClose, children }) {
  const { pending, error, run } = useAction();
  return (
    <Modal title={title} onClose={onClose} busy={pending}>
      {children}
      <FormError error={error} />
      <div className="actions end">
        <Button variant="secondary" onClick={onClose} disabled={Boolean(pending)}>Cancel</Button>
        <Button variant={variant} pending={pending} pendingLabel={pendingLabel} onClick={() => run(onConfirm)}>{confirmLabel}</Button>
      </div>
    </Modal>
  );
}
