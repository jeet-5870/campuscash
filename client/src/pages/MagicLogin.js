import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { TokenSignIn } from './VerifyEmail';

export default function MagicLogin() {
  const { magicLogin } = useAuth();
  return (
    <TokenSignIn title="Signing you in" working="Signing you in" failure="Link not valid" call={magicLogin}>
      <p>Login links work once and expire after 15 minutes. <Link to="/login">Request a new one</Link>.</p>
    </TokenSignIn>
  );
}
