class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}

// Business dates follow IST regardless of the server's timezone.
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

// A rule's parse() returns the cleaned value, or undefined when invalid.
const rule = (message, parse) => ({ message, parse });
const optional = (base, fallback = null) => ({ ...base, optional: true, fallback });

const text = (max, min = 1) => rule(min > 1 ? `Enter ${min} to ${max} characters` : `Use ${max} characters or fewer`, (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length >= min && s.length <= max ? s : undefined;
});

const int = (min, max) => rule(`Enter a whole number from ${min} to ${max}`, (v) => {
  const n = typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v;
  return Number.isInteger(n) && n >= min && n <= max ? n : undefined;
});

const oneOf = (list) => rule('Choose one of the options', (v) => (list.includes(v) ? v : undefined));

const email = rule('Enter a valid email address', (v) => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : undefined;
});

const phone = rule('Enter a 10-digit Indian mobile number', (v) => (
  typeof v === 'string' && /^[6-9]\d{9}$/.test(v.trim()) ? v.trim() : undefined
));

// bcrypt silently ignores everything past 72 bytes.
const password = (min = 1) => rule(min > 1 ? `Password must be at least ${min} characters` : 'Enter a valid password', (v) => (
  typeof v === 'string' && v.length >= min && Buffer.byteLength(v) <= 72 ? v : undefined
));

// The protocol allow-list blocks javascript: and data: links from reaching the UI.
const url = (protocols = ['https:', 'http:']) => rule(`Enter a valid link starting with ${protocols.map((p) => `${p}//`).join(' or ')}`, (v) => {
  if (typeof v !== 'string' || v.length > 500) return undefined;
  try {
    const parsed = new URL(v.trim());
    return protocols.includes(parsed.protocol) ? parsed.href : undefined;
  } catch {
    return undefined;
  }
});

const futureDate = rule('Choose today or a later date', (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const date = new Date(`${v}T00:00:00Z`);
  // The round trip rejects impossible dates such as 2027-02-30.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(v) && v >= today() ? v : undefined;
});

const accepted = (message) => rule(message, (v) => (v === true ? v : undefined));

function validate(input, rules, { partial = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new HttpError(400, 'Something went wrong on our side. Please try again in a moment.');
  }
  const data = {};
  const errors = {};
  for (const [key, field] of Object.entries(rules)) {
    if (partial && !Object.hasOwn(input, key)) continue;
    const value = input[key];
    const blank = value === undefined || value === null || (typeof value === 'string' && !value.trim());
    if (blank && field.optional) {
      data[key] = field.fallback;
      continue;
    }
    const parsed = blank ? undefined : field.parse(value);
    if (parsed === undefined) errors[key] = blank ? 'This field is required' : field.message;
    else data[key] = parsed;
  }
  if (Object.keys(errors).length) throw new HttpError(400, 'Please check the highlighted fields.', errors);
  return data;
}

function parseId(value) {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id < 1) throw new HttpError(404, "We couldn't find what you're looking for.");
  return id;
}

module.exports = {
  HttpError, today, validate, parseId,
  optional, text, int, oneOf, email, phone, password, url, futureDate, accepted,
};
