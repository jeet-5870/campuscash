import { Link, useLocation } from 'react-router-dom';
import { CircleCheck } from 'lucide-react';
import { ResendVerification } from '../components/ui';
import usePageMeta from '../hooks/usePageMeta';

const FALLBACK = {
  title: 'Thank you',
  message: 'Thanks for being part of CampusCash. There is nothing pending here.',
  primaryLabel: 'Go Home',
  primaryTo: '/',
};

const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined);
// Only in-app paths are accepted, so a crafted history entry cannot send people to another site.
const path = (value) => (typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : undefined);

export default function ThankYou() {
  const state = useLocation().state || {};
  const content = {
    title: text(state.title, 80) || FALLBACK.title,
    message: text(state.message, 300) || FALLBACK.message,
    primaryLabel: text(state.primaryLabel, 40) || FALLBACK.primaryLabel,
    primaryTo: path(state.primaryTo) || FALLBACK.primaryTo,
    secondaryLabel: text(state.secondaryLabel, 40),
    secondaryTo: path(state.secondaryTo),
  };
  const resendEmail = text(state.resendEmail, 254);
  usePageMeta({
    title: `${content.title} | CampusCash`,
    description: 'Your CampusCash request was received. Check what happens next and where to go from here.',
  });

  return (
    <div className="thanks">
      <CircleCheck size={48} aria-hidden="true" />
      <h1>{content.title}</h1>
      <p className="muted">{content.message}</p>
      {resendEmail && <ResendVerification email={resendEmail} wait={60} />}
      <div className="actions">
        <Link className="btn btn-primary" to={content.primaryTo}>{content.primaryLabel}</Link>
        {content.secondaryLabel && content.secondaryTo && (
          <Link className="btn btn-secondary" to={content.secondaryTo}>{content.secondaryLabel}</Link>
        )}
      </div>
    </div>
  );
}
