import { Link } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { Button, FormError } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useAction } from '../hooks';
import usePageMeta from '../hooks/usePageMeta';

export default function AccountDeleted() {
  const { undoToken, restoreAccount, dismissUndo } = useAuth();
  const { pending, error, run } = useAction();
  usePageMeta({ title: 'Account deleted | CampusCash', description: 'Your CampusCash account has been deleted. You can undo this for 24 hours.' });

  return (
    <div className="thanks">
      <Trash2 size={48} aria-hidden="true" />
      <h1>Your account has been deleted</h1>
      {undoToken ? (
        <>
          <p className="muted">Changed your mind? You can undo this for the next 24 hours. After that, this account can't be restored.</p>
          <FormError error={error} />
          <div className="actions">
            <Button pending={pending} pendingLabel="Restoring…" onClick={() => run(restoreAccount)}>Undo Delete</Button>
            <Link className="btn btn-secondary" to="/" onClick={dismissUndo}>Go Home</Link>
          </div>
        </>
      ) : (
        <>
          <p className="muted">This account can't be restored from this device. If you deleted it by mistake, contact support.</p>
          <div className="actions"><Link className="btn btn-primary" to="/">Go Home</Link></div>
        </>
      )}
    </div>
  );
}
