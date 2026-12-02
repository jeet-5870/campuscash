const fs = require('node:fs');
const path = require('node:path');

const FILES = ['access', 'auth', 'audit', 'error'];
const MAX_BYTES = Number(process.env.LOG_MAX_BYTES) || 5 * 1024 * 1024;
const TAIL_BYTES = 512 * 1024;
const SECRET_KEY = /pass(word)?|token|authorization|secret|hash/i;

const logDir = path.resolve(__dirname, '..', process.env.LOG_DIR || 'logs');
const fileOf = (name) => path.join(logDir, `${name}.log`);

try {
  fs.mkdirSync(logDir, { recursive: true });
} catch (err) {
  console.error(`Cannot create log directory: ${err.message}`);
}

// One promise chain per file keeps lines in order and makes rotation race-free.
const chains = Object.fromEntries(FILES.map((name) => [name, Promise.resolve()]));
const sizes = {};
let warned = false;

const clean = (meta) => JSON.stringify(meta, (key, value) => (SECRET_KEY.test(key) ? '[redacted]' : value));

function format(level, message, meta) {
  const line = `[${new Date().toISOString()}] [${level}] ${String(message).replace(/[\r\n]+/g, ' ')}`;
  const tail = meta && Object.keys(meta).length ? ` | ${clean(meta)}` : '';
  return `${line}${tail}\n`;
}

async function append(name, line) {
  const file = fileOf(name);
  if (sizes[name] === undefined) sizes[name] = await fs.promises.stat(file).then((s) => s.size, () => 0);
  if (sizes[name] > 0 && sizes[name] + line.length > MAX_BYTES) {
    await fs.promises.rename(file, `${file}.1`);
    sizes[name] = 0;
  }
  await fs.promises.mkdir(logDir, { recursive: true });
  await fs.promises.appendFile(file, line);
  sizes[name] += Buffer.byteLength(line);
}

// Never throws and never makes the caller wait: a full disk must not break the API.
function write(name, level, message, meta) {
  const line = format(level, message, meta);
  chains[name] = chains[name].then(() => append(name, line)).catch((err) => {
    if (!warned) console.error(`Logging to ${name}.log failed: ${err.message}`);
    warned = true;
  });
}

const route = (req) => `${req.method} ${(req.originalUrl || req.url || '').split('?')[0]}`;
const actor = (req) => ({ userId: req.user?.id ?? null, role: req.user?.role ?? null, ip: req.ip ?? req.socket?.remoteAddress });

const logger = {
  FILES,
  route,
  write,
  auth: (level, message, meta) => write('auth', level, message, meta),
  audit: (req, message, meta) => write('audit', 'INFO', message, { ...actor(req), ...meta }),
  error: (message, err, meta) => write('error', 'ERROR', message, { ...meta, error: err?.message, stack: err?.stack }),

  access(req, res, next) {
    const started = process.hrtime.bigint();
    // `close` also fires for aborted connections, which `finish` misses.
    res.once('close', () => {
      const status = res.statusCode;
      write('access', status >= 500 ? 'ERROR' : status >= 400 ? 'WARN' : 'INFO', route(req), {
        status,
        duration_ms: Math.round(Number(process.hrtime.bigint() - started) / 1e5) / 10,
        ...actor(req),
      });
    });
    next();
  },

  // Synchronous because the process exits right after an uncaught exception.
  fatalSync(message, err) {
    try {
      fs.appendFileSync(fileOf('error'), format('FATAL', message, { error: err?.message, stack: err?.stack }));
    } catch { /* nothing left to do while crashing */ }
  },

  // Only allow-listed names reach the filesystem, so a request can never choose a path.
  async tail(name, lines) {
    if (!FILES.includes(name)) throw new RangeError('Unknown log file');
    await chains[name];
    let handle;
    try {
      handle = await fs.promises.open(fileOf(name), 'r');
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
    try {
      const { size } = await handle.stat();
      const length = Math.min(size, TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, size - length);
      const all = buffer.toString('utf8').split('\n');
      if (size > length) all.shift();
      return all.filter(Boolean).slice(-lines);
    } finally {
      await handle.close();
    }
  },
};

module.exports = logger;
