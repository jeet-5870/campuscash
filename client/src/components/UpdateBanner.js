import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { API_BASE } from '../services/api';
import { isNativeApp } from '../utils';

export const CURRENT_VERSION = process.env.REACT_APP_VERSION || '1.0.0';
const DISMISSED_KEY = 'campuscash_update_dismissed';

// "1.2.3", "v1.2" and "1.2.3-beta" all read as numbers; anything else is null so a bad value never prompts.
const parse = (version) => {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+].*)?$/.exec(String(version || '').trim());
  return match ? [match[1], match[2] || 0, match[3] || 0].map(Number) : null;
};

export function compareVersions(a, b) {
  const [x, y] = [parse(a), parse(b)];
  if (!x || !y) return 0;
  const index = x.findIndex((part, i) => part !== y[i]);
  return index === -1 ? 0 : x[index] - y[index];
}

const readDismissed = () => {
  try {
    return localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
};

// The API returns a path such as /api/download/apk. Inside the app the page origin is not the server, so anchor it to the API.
const resolveDownload = (value) => {
  try {
    const url = new URL(value, new URL(API_BASE, window.location.href).origin);
    return /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
};

export default function UpdateBanner() {
  const [info, setInfo] = useState(null);
  const [dismissed, setDismissed] = useState(readDismissed);

  useEffect(() => {
    if (!isNativeApp) return undefined;
    const controller = new AbortController();
    fetch(`${API_BASE}/version`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        const href = data && resolveDownload(data.downloadUrl);
        if (href && parse(data.latestVersion)) setInfo({ ...data, href });
      })
      .catch(() => {}); // A failed check must never get in the way of using the app.
    return () => controller.abort();
  }, []);

  if (!info) return null;
  const forced = compareVersions(CURRENT_VERSION, info.minVersion) < 0;
  const newer = compareVersions(info.latestVersion, CURRENT_VERSION) > 0;
  if (!forced && (!newer || dismissed === info.latestVersion)) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISSED_KEY, info.latestVersion);
    } catch {
      // Dismissal then lasts until the app restarts.
    }
    setDismissed(info.latestVersion);
  };
  const notes = typeof info.releaseNotes === 'string' ? info.releaseNotes.trim().slice(0, 200) : '';

  return (
    <section className={`update-banner${forced ? ' update-forced' : ''}`} role={forced ? 'alert' : 'status'} aria-label="App update">
      <Download size={20} aria-hidden="true" />
      <p>
        <strong>{forced ? 'Update required' : 'Update available'}</strong>
        {' '}
        {forced
          ? `Version ${info.latestVersion} is needed to keep using CampusCash.`
          : `CampusCash ${info.latestVersion} is ready. You have ${CURRENT_VERSION}.`}
        {notes && <span className="muted"> {notes}</span>}
      </p>
      <a className="btn btn-primary" href={info.href} target="_blank" rel="noreferrer">Update Now</a>
      {!forced && (
        <button type="button" className="icon-btn" aria-label="Dismiss update notice" onClick={dismiss}>
          <X size={18} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}
