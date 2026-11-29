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
| Database | SQLite (`sqlite3`) with parameterized raw SQL: `schema.sql`, `seed.sql`, loaded by `seed.js` |


## Folder structure

```text
campuscash/
├── server/
│   ├── server.js           API entry point
│   ├── db.js               SQLite connection, queries and transactions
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

`JWT_SECRET` must be at least 32 characters. `npm run db:init` **deletes the database** and reseeds it, so stop the server first.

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

## API endpoints

Base URL: `http://localhost:5000/api`. Protected routes need `Authorization: Bearer <token>`. Amounts are whole rupees. Errors return `{ "error": "...", "fields": { } }`, with `fields` present for validation errors.

`GET /api/health` is public.

### Auth

| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/api/auth/register` | Public | Create a student, college or brand account |
| POST | `/api/auth/login` | Public | Get a token |
| GET | `/api/auth/me` | Any signed-in user | Current user and profile |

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
| `CLIENT_ORIGIN` | Yes | The Render URL, e.g. `https://your-app.onrender.com`. No trailing slash; separate several origins with commas and no spaces |
| `DB_PATH` | With a persistent disk | A file on the disk, e.g. `/var/data/campuscash.db` |
| `NODE_VERSION` | Recommended | `22` |
| `JWT_EXPIRES_IN` | No | Token lifetime, default `7d` |

Leave `PORT` unset: Render supplies it. Render sets `NODE_ENV=production` at runtime.

**Database storage**

- **Persistent data:** use a paid instance, attach a persistent disk at `/var/data` and set `DB_PATH`. The API creates the tables on startup. Disks are not available during build or pre-deploy commands, allow only one instance and cause brief downtime on each deploy.
- **Free instance:** the filesystem is ephemeral, so all data is lost on every redeploy, restart or spin-down.
- **Throwaway demo only:** to load demo data on every start, use the Start Command `NODE_ENV=development npm run db:init && npm start`. This erases the database and exposes accounts with a public password. Never use it with real data.
- Resetting the database reuses user IDs. Change `JWT_SECRET` after a reset so old tokens cannot open new accounts.


### Web app on Render (Static Site)

| Setting | Value |
|---|---|
| Root Directory | `client` |
| Build Command | `npm install && npm run build` |
| Publish Directory | `build` |

| Variable | Required | Value |
|---|---|---|
| `REACT_APP_API_URL` | Yes | The Render API URL ending in `/api`, e.g. `https://campuscash-api.onrender.com/api` |
| `CI` | Only if lint warnings fail the build | `false` |

- `REACT_APP_API_URL` is compiled into the public bundle. Run **Manual Deploy -> Clear build cache & deploy** after changing it, and never put secrets in `REACT_APP_` variables.
- To prevent `404` errors when refreshing nested routes such as `/student/wallet`, add a rule under **Redirects/Rewrites** in your Render Static Site settings:
  - **Source:** `/*`
  - **Destination:** `/index.html`
  - **Action:** `Rewrite`
- Add your live Render Static Site URL (e.g. `https://campuscash-web.onrender.com`) and any Render Pull Request preview URLs to `CLIENT_ORIGIN` on the API service before testing against the API.
