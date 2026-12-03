import { useState, useSyncExternalStore } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { API_BASE } from '../services/api';

// Served by our own API, so visitors never see github.com.
const APK_URL = process.env.REACT_APP_APK_URL || `${API_BASE}/download/apk`;
const isNativeApp = Boolean(window.Capacitor?.isNativePlatform?.());
// iPadOS 13+ reports itself as a Mac, so touch support is what tells an iPad apart.
const isIOS = (/iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
// Inside the APK or an installed web app there is nothing left to install.
const installed = isNativeApp || isStandalone;
// An .apk cannot be installed on iPhone or iPad, so offering it there is a dead end.
const canSideload = !installed && !isIOS;
const showIOSTip = !installed && isIOS;

// The browser fires beforeinstallprompt once, often before React mounts, so it is captured at import time.
let deferred = null;
const listeners = new Set();
const publish = (next) => {
  deferred = next;
  listeners.forEach((listener) => listener());
};

if (!installed) {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    publish(event);
  });
  window.addEventListener('appinstalled', () => publish(null));
}

const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useInstallPrompt() {
  const event = useSyncExternalStore(subscribe, () => deferred);
  const install = async () => {
    if (!event) return;
    publish(null); // A prompt can be used once; the browser fires a fresh event if the person dismisses it.
    try {
      await event.prompt();
    } catch {
      // The prompt was blocked or already used; nothing to recover.
    }
  };
  return event ? install : null;
}

const IOSTip = (props) => <p className="app-tip" {...props}>On iPhone/iPad: tap Share → Add to Home Screen to install CampusCash.</p>;

function Actions({ install, primary = true }) {
  return (
    <>
      {canSideload && (
        <a className={`btn ${primary ? 'btn-primary' : 'btn-secondary'}`} href={APK_URL} target="_blank" rel="noopener noreferrer">
          <Smartphone size={18} aria-hidden="true" />Download Android App (.apk)
        </a>
      )}
      {install && (
        <button type="button" className="btn btn-secondary" onClick={install}>
          <Download size={18} aria-hidden="true" />Install App
        </button>
      )}
    </>
  );
}

// variant "banner": landing page section. "footer": compact buttons. "side": one sidebar link.
export default function DownloadApp({ variant = 'banner' }) {
  const install = useInstallPrompt();
  const [tipOpen, setTipOpen] = useState(false);
  if (!canSideload && !install && !showIOSTip) return null;

  if (variant === 'side') {
    if (showIOSTip) {
      return (
        <>
          <button type="button" className="side-app" aria-expanded={tipOpen} aria-controls="side-app-tip" onClick={() => setTipOpen(!tipOpen)}>
            <Download size={22} aria-hidden="true" /><span>Install app</span>
          </button>
          {tipOpen && <IOSTip id="side-app-tip" />}
        </>
      );
    }
    const label = install ? 'Install app' : 'Get the app';
    return install ? (
      <button type="button" className="side-app" onClick={install}><Download size={22} aria-hidden="true" /><span>{label}</span></button>
    ) : (
      <a className="side-app" href={APK_URL} target="_blank" rel="noopener noreferrer">
        <Smartphone size={22} aria-hidden="true" /><span>{label}</span>
      </a>
    );
  }
  if (variant === 'footer') {
    return showIOSTip ? <IOSTip /> : <div className="actions footer-app"><Actions install={install} primary={false} /></div>;
  }
  return (
    <section className="band get-app" aria-labelledby="get-app-title">
      <div>
        <h2 id="get-app-title">Get CampusCash on your phone</h2>
        <p className="muted">Check admissions, apply to campaigns and track your wallet in one tap.</p>
      </div>
      {showIOSTip ? <IOSTip /> : <div className="actions"><Actions install={install} /></div>}
    </section>
  );
}
