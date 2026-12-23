export const CITIES = ['Kanpur', 'Lucknow', 'Agra', 'Prayagraj', 'Varanasi', 'Noida', 'Ghaziabad', 'Meerut', 'Bareilly', 'Gorakhpur'];
export const CATEGORIES = ['Pharmacy', 'Nursing/Paramedical', 'BBA', 'BCA', 'Polytechnic', 'Diploma', 'UG'];
export const CONTENT_TYPES = ['Instagram Reel', 'YouTube Short', 'Story', 'UGC Video'];
export const TAGS = ['#Ad', '#PaidPartnership'];
// The Capacitor Android app already has its own install, consent and sign-in surfaces.
export const isNativeApp = Boolean(window.Capacitor?.isNativePlatform?.());

const rupee = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const inr = (amount) => rupee.format(amount || 0);
export const count = (number) => Number(number || 0).toLocaleString('en-IN');

const dateFormat = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
});

// The API returns UTC timestamps ("YYYY-MM-DD HH:MM:SS") and IST calendar dates ("YYYY-MM-DD").
export function formatDate(value) {
  if (!value) return 'Not set';
  const date = new Date(value.includes(' ') ? `${value.replace(' ', 'T')}Z` : `${value}T00:00:00+05:30`);
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

export const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const isPast = (date) => date < today();
export const postState = (post) => (post.status === 'Open' && isPast(post.last_date) ? 'Expired' : post.status);

// A selected application that already has a URL was sent back by the brand.
export const applicationState = (application) => (
  application.status === 'Selected' && application.content_url ? 'Changes requested' : application.status
);

export function withQuery(path, params) {
  const search = new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString();
  return search ? `${path}?${search}` : path;
}

const blank = (value) => value === undefined || value === null || String(value).trim() === '';

export const check = (values, rules) => Object.fromEntries(
  Object.entries(rules)
    .map(([name, rule]) => [name, rule(values[name])])
    .filter(([, message]) => message),
);

// Wraps a useForm binding so an email is trimmed and lowercased as it is typed.
export const lowercase = (bound) => ({
  ...bound,
  onChange: (event) => bound.onChange({ target: { value: event.target.value.toLowerCase().trim() } }),
});

export const optional = (rule) => (value) => (blank(value) ? undefined : rule(value));
export const required = (value) => (blank(value) ? 'Required' : undefined);

export const text = (max, min = 1) => (value) => {
  if (blank(value)) return 'Required';
  const { length } = value.trim();
  return length < min || length > max ? `Use ${min} to ${count(max)} characters` : undefined;
};

export const whole = (min, max) => (value) => {
  if (blank(value)) return 'Required';
  const input = String(value).trim();
  return /^\d+$/.test(input) && Number(input) >= min && Number(input) <= max
    ? undefined : `Enter a whole number from ${count(min)} to ${count(max)}`;
};

export const email = (value) => (
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value).trim()) ? undefined : 'Enter a valid email address'
);

export const phone = (value) => (
  /^[6-9]\d{9}$/.test(value.trim()) ? undefined : 'Enter a 10-digit mobile number starting with 6 to 9'
);

export const newPassword = (value) => {
  if (value.length < 8) return 'Use at least 8 characters';
  return new TextEncoder().encode(value).length > 72 ? 'Use a shorter password' : undefined;
};

export const link = (protocols = ['https:', 'http:']) => (value) => {
  const message = `Enter a full link starting with ${protocols.map((p) => `${p}//`).join(' or ')}`;
  try {
    return protocols.includes(new URL(value.trim()).protocol) && value.length <= 500 ? undefined : message;
  } catch {
    return message;
  }
};

export const futureDate = (value) => {
  if (blank(value)) return 'Required';
  return value >= today() ? undefined : 'Choose today or a later date';
};

// Spreadsheet apps run cells starting with = + - @ as formulas, so user-supplied text is prefixed to stay text.
const csvCell = (value) => {
  let cell = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
};

// Display names for the internal role values; `agent` is shown to people as Partner.
export const ROLE_LABELS = { student: 'Student', college: 'College', brand: 'Brand', agent: 'Partner', admin: 'Admin' };

export const toCsv = (headers, rows) => [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');

export function downloadCsv(filename, headers, rows) {
  // The BOM makes Excel read UTF-8 (₹, Hindi names) correctly.
  const url = URL.createObjectURL(new Blob([`\uFEFF${toCsv(headers, rows)}`], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
