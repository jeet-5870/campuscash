import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Wrench } from 'lucide-react';

export default function Maintenance({ message }) {
  useEffect(() => { document.title = 'Maintenance | CampusCash'; }, []);
  return (
    <main className="maintenance">
      <span className="brand"><img src="/logo.jpeg" alt="" className="brand-logo" /><span className="brand-name">Campus<b>Cash</b></span></span>
      <span className="maintenance-icon"><Wrench size={32} aria-hidden="true" /></span>
      <h1>We&rsquo;re under maintenance</h1>
      <p role="status">{message}</p>
      <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
        <RefreshCw size={18} aria-hidden="true" />Check Again
      </button>
      <Link className="maintenance-admin" to="/login">Admin Login</Link>
    </main>
  );
}
