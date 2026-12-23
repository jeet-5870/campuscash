# CampusCash

**Your Admission. Your Benefit.** Get Benefits • Earn • Grow

CampusCash is a responsive web app that connects students, colleges and brands in India, starting with Uttar Pradesh (Kanpur, Lucknow, Agra and nearby cities).

## Project overview

| Role | What they can do |
|---|---|
| **Student** | Browse admissions and creator campaigns, apply, submit content links and track earnings in a ₹ wallet |
| **College** | Publish and manage admission openings, view student leads and update their status |
| **Brand** | Publish paid UGC campaigns, select creators, review content and approve payouts |

### College admissions

- Each opening lists course, eligibility, yearly fee, seats, last date, benefit amount (₹) and benefit terms.
- A benefit is not a guaranteed admission or a government scholarship unless its terms say so.
- Each application keeps the benefit and terms the student applied under, even if the college later edits the post.
- Lead status: `Applied` → `Contacted` → `Admitted` or `Rejected`. A college can also admit or reject directly from `Applied`.

### Creator campaigns

- Each campaign sets a brief, deliverables, per-creator payout, creator slots, minimum followers and deadline.
- ASCI disclosure is mandatory: every campaign requires `#Ad` or `#PaidPartnership`, and students confirm it when submitting.
- Application status: `Applied` → `Selected` → `Submitted` → `Approved`. A brand can reject a new applicant or send submitted content back to `Selected` for changes.

### Student wallet

- Approving content marks it `Approved` and records the wallet credit in a single SQL transaction.
- The wallet shows balance, total earned, debits, pending amounts and transaction history.
- The wallet is a ledger only. No payment gateway, brand escrow, bank transfer or UPI withdrawal is connected.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | React with Create React App (`react-scripts`), React Router, Lucide icons, plain CSS |
| Backend | Node.js, Express 5, JSON Web Tokens, `bcryptjs`, CORS |
| Database | PostgreSQL (`pg`, e.g. Neon) with parameterized raw SQL: `schema.sql`, `seed.sql`, loaded by `seed.js` |

JavaScript only. No Vite, Prisma or other ORM.

## Folder structure

```text
campuscash/
├── server/
│   ├── server.js           API entry point
│   ├── db.js               PostgreSQL pool, queries and transactions
│   ├── schema.sql          Tables, constraints and indexes
│   ├── seed.sql            Fictional demo data
│   ├── seed.js             Database reset and seeding
│   ├── middleware/         JWT, role checks and input validation
│   └── routes/             auth, admissions, campaigns, wallet
└── client/
    ├── public/             HTML shell
    └── src/
        ├── components/     Layout and shared UI
        ├── context/        Authentication state
        ├── pages/          Login, register, student, college and brand screens
        ├── services/       API client
        ├── App.js          Role-based routes
        ├── hooks.js        Data loading and form hooks
        ├── utils.js        Formatting and validation
        └── index.css       Styles
```

## Local setup

Requires Node.js 20 or later. Run the commands from the `campuscash/` folder.

### Windows (PowerShell)

```powershell
cd server
npm install
if (-not (Test-Path .env)) {
  $secret = node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  Set-Content -Path .env -Encoding ascii -Value "PORT=5000", "JWT_SECRET=$secret"
}
npm run db:init
cd ..\client
npm install
cd ..
```

### macOS / Linux

```bash
cd server
npm install
[ -f .env ] || printf 'PORT=5000\nJWT_SECRET=%s\n' "$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")" > .env
npm run db:init
cd ../client
npm install
cd ..
```

`JWT_SECRET` must be at least 32 characters. Before `npm run db:init`, add `DATABASE_URL=postgresql://user:password@host/dbname` to `server/.env` (a free Neon project works, or a local PostgreSQL; localhost connections skip TLS). `npm run db:init` creates the tables and loads the demo data only if the database has no users; it never deletes anything. To start over, drop the tables yourself or use a new database.

Tests need their own database: set `TEST_DATABASE_URL` to any PostgreSQL connection string, then run `npm test`. Each run creates a temporary schema and drops it afterwards, but use a development database, not production.

### Run

The commands are the same in PowerShell, macOS and Linux. Use two terminals, each starting in `campuscash/`.

Terminal 1, API on `http://localhost:5000`:

```bash
cd server
node server.js
```

Terminal 2, web app on `http://localhost:3000`:

```bash
cd client
npm start
```

### Troubleshooting

| Problem | Fix |
|---|---|
| PowerShell reports that running scripts is disabled | Use `npm.cmd` in place of `npm` |
| Port 5000 is in use (often AirPlay Receiver on macOS) | Set `PORT=5001` in `server/.env`, create `client/.env` containing `REACT_APP_API_URL=http://localhost:5001/api`, then restart both |
| The web app runs on a port other than 3000 | Set `CLIENT_ORIGIN=http://localhost:<port>` in `server/.env` and restart the API |

## Demo accounts

Created by `npm run db:init`. For local and demo use only.

| Role | Email | Password |
|---|---|---|
| Student | `student@campuscash.test` | `Campus@123` |
| College | `college@campuscash.test` | `Campus@123` |
| Brand | `brand@campuscash.test` | `Campus@123` |
| Partner (`agent` role) | `agent@campuscash.test` | `Campus@123` (referral code `CC-AGENT-01`) |

## API endpoints

Base URL: `http://localhost:5000/api`. Protected routes need `Authorization: Bearer <token>`. Amounts are whole rupees. Errors return `{ "error": "...", "fields": { } }`, with `fields` present for validation errors.

`GET /api/health` is public.

### Auth

| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/api/auth/register` | Public | Create a student, college, brand or partner (`agent` role) account and email a verification link (no token returned) |
| POST | `/api/auth/verify-email` | Public | Exchange a verification link token for a session |
| POST | `/api/auth/resend-verification` | Public | Email a new verification link (60-second cooldown, generic response) |
| POST | `/api/auth/login` | Public | Get a token; `403` with `needsVerification` until the email is verified |
| POST | `/api/auth/magic-link` | Public | Email a 15-minute one-time sign-in link to a verified, active account (generic response) |
| POST | `/api/auth/magic-login` | Public | Exchange a sign-in link token for a session |
| POST | `/api/auth/forgot-password` | Public | Email a 30-minute single-use reset link to a verified, active account (generic response) |
| POST | `/api/auth/reset-password` | Public | Set a new password with a reset token (minimum 8 characters) |
| PATCH | `/api/auth/password` | Any signed-in user | Change password with `current_password` and `new_password` |
| DELETE | `/api/auth/account` | Signed-in non-admin | Soft-delete the account (`deleted_at`, inactive) and return a 24-hour `undoToken` |
| POST | `/api/auth/account/restore` | Public | Restore a deleted account with `{ undoToken }` and sign the user back in |
| PATCH | `/api/auth/profile` | Any signed-in user | Edit name, phone and the role's own profile fields; role, email, verification and status cannot be changed |
| GET | `/api/auth/me` | Any signed-in user | Current user and profile |

### Admin

| Method | Endpoint | Access | Purpose |
|---|---|---|---|
| GET | `/api/admin/analytics` | Admin | Monthly signups, applications, submissions and ₹ credited, plus the approved content proof list (other `/api/admin/*` routes cover overview, accounts, listings, logs and system health) |

### Admissions

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/admissions` | Public | Open posts; filters: `city`, `category`, `q`, `max_fee`, `verified=true` |
| GET | `/api/admissions/:id` | Public | One post |
| POST | `/api/admissions` | College | Create a post |
| PATCH | `/api/admissions/:id` | College (owner) | Edit, close or reopen a post |
| GET | `/api/admissions/mine` | College | Own posts |
| POST | `/api/admissions/:id/apply` | Student | Apply |
| GET | `/api/admissions/applications` | Student, College | Own applications or received leads |
| PATCH | `/api/admissions/applications/:id/status` | College (owner) | Set `Contacted`, `Admitted` or `Rejected` |

### Campaigns

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/campaigns` | Public | Open campaigns; filters: `city`, `content_type`, `min_payout`, `q` |
| GET | `/api/campaigns/:id` | Public | One campaign |
| POST | `/api/campaigns` | Brand | Create a campaign |
| GET | `/api/campaigns/mine` | Brand | Own campaigns |
| POST | `/api/campaigns/:id/apply` | Student | Apply |
| GET | `/api/campaigns/applications` | Student, Brand | Own applications or received applicants |
| POST | `/api/campaigns/applications/:id/submit` | Student (applicant) | Send `content_url` and `disclosure_confirmed` |
| PATCH | `/api/campaigns/applications/:id/status` | Brand (owner) | Select, reject or request changes |
| POST | `/api/campaigns/applications/:id/approve` | Brand (owner) | Approve content and credit the wallet |

### Wallet

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/wallet` | Student | Balance summary |
| GET | `/api/wallet/transactions` | Student | Transaction history |
| GET | `/api/agent/overview` | Partner | Referral code, link, verification and counts of onboarded students, colleges and brands |
| GET | `/api/agent/referrals` | Agent | Everyone this partner referred or onboarded |
| POST | `/api/agent/onboard` | Partner | Create a student, college or brand account on their behalf |

## Rate limits

Per IP: 120 API requests a minute (`/api/health` excluded) and 10 requests per 15 minutes across `POST /api/auth/login`, `register`, `magic-link`, `resend-verification` and `forgot-password`. Over the limit, the API returns `429` with `{ "error": "Too many tries. Please wait a minute and try again." }`. Limits are off when `NODE_ENV=test`. Students sharing one campus Wi-Fi address share one budget.

## Deployment

Push the repository to a Git provider first. Add this `.gitignore` at the root so secrets and local data stay out of it:

```gitignore
node_modules/
.env
*.db
*.db-wal
*.db-shm
client/build/
```

Deploy the API, then the web app, then set `CLIENT_ORIGIN` on the API.

### API on Render

Create a **Web Service**:

| Setting | Value |
|---|---|
| Root Directory | `server` |
| Build Command | `npm install` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |

| Variable | Required | Value |
|---|---|---|
| `JWT_SECRET` | Yes | A new random string of at least 32 characters |
| `CLIENT_ORIGIN` | Yes | The Vercel URL, e.g. `https://your-app.vercel.app`. No trailing slash; separate several origins with commas and no spaces |
| `GITHUB_TOKEN` | Only if the repository is private | A fine-grained personal access token with read-only **Contents** access to this repository, so `/api/download/apk` can fetch the release APK |
| `DB_POOL_MAX` | No | Maximum database connections per server process (default `20`). Keep it below your database plan's connection limit |
| `TRUST_PROXY` | No | Set to `1` behind Render or any reverse proxy so rate limits use each visitor's real IP |
| `DATABASE_URL` | Yes | The Neon connection string, e.g. `postgresql://user:password@ep-xxxx.region.aws.neon.tech/neondb?sslmode=require` |
| `NODE_VERSION` | Recommended | `22` |
| `JWT_EXPIRES_IN` | No | Token lifetime, default `7d` |
| `APP_URL` | No | Public address of the web app, used in emailed links. Defaults to `http://localhost:3000` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | In production | Mail server for verification and sign-in links. Without `SMTP_HOST`, links are printed to the server log outside production; in production nobody can verify their email, so set it before launch |
| `LATEST_APP_VERSION`, `MIN_APP_VERSION`, `APP_RELEASE_NOTES` | No | Android update prompt served by `GET /api/version` (default `1.0.0`). After publishing a new APK, raise `LATEST_APP_VERSION` and set the `APP_VERSION` repository variable to the same number so the next build reports it. Apps below `MIN_APP_VERSION` cannot dismiss the prompt |
| `MAINTENANCE_MODE` | No | `true` puts the API in maintenance: everything except `/api/health`, `/api/version`, `/api/auth/login`, `/api/auth/me` and `/api/admin/*` returns 503. Remove it or set anything else to go live again, then restart |
| `MAINTENANCE_MESSAGE` | No | Text shown on the maintenance page. Defaults to "CampusCash is undergoing scheduled maintenance. We'll be back shortly." |

Leave `PORT` unset: Render supplies it. Render sets `NODE_ENV=production` at runtime.

**Database storage**

- **Data lives in Neon**, so redeploys, restarts and spin-downs of the API no longer lose it. The API creates the tables on startup.
- **Email verification:** new accounts must verify their email before signing in. The demo accounts and the `ADMIN_EMAIL` admin are pre-verified, and existing accounts stay verified after the upgrade. Emails are stored in lowercase. Run `npm install` in `server/` to get `nodemailer`.
- **First start:** an empty database is filled with the demo listings and accounts, which share the published password `Campus@123`. Delete those accounts before real use. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12 to 72 characters) to create your own admin.
- **Throwaway demo only:** `npm run db:init` also loads demo data, but only into an empty database.

### Web app on Vercel

| Setting | Value |
|---|---|
| Root Directory | `client` |
| Framework Preset | Create React App |
| Build Command | `npm run build` |
| Output Directory | `build` |

| Variable | Required | Value |
|---|---|---|
| `REACT_APP_API_URL` | Yes | The Render URL ending in `/api`, e.g. `https://your-api.onrender.com/api` |
| `REACT_APP_MAINTENANCE` | No | `true` shows the maintenance page to everyone except admins (build-time, so redeploy to change it). The API also triggers it by itself when `MAINTENANCE_MODE` is on |
| `CI` | Only if lint warnings fail the build | `false` |

- `REACT_APP_API_URL` is compiled into the public bundle. Redeploy after changing it, and never put secrets in `REACT_APP_` variables.
- Add `client/vercel.json` so that refreshing a page such as `/student/wallet` does not return 404:

```json
{
  "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
}
```

- Vercel preview deployments have different URLs. Add each one to `CLIENT_ORIGIN` before testing it against the API.
