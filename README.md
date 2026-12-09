# IBA QR Restaurant — Table Ordering, Live Kitchen & Online Checkout

A full-stack dine-in QR menu, ordering, and payment platform built with React, TypeScript, Express, Prisma, PostgreSQL, Server-Sent Events (SSE), and Chapa online payments (with a built-in sandbox checkout fallback for local testing).

## Key Features

### Customer Table Experience (`/` and `/r/:slug`)
- **QR-validated table sessions:** Diners scan a table QR code (`/?table=<64-hex-token>`) to view the active menu, add items to cart, leave kitchen notes, and place dine-in orders.
- **Cash or Online checkout:** Supports **Pay at Table (Cash)** or **Pay Online** via **Chapa** (`ETB`), with an automatic **Sandbox Checkout** (`/payment/sandbox`) simulator when Chapa keys are omitted in non-production environments.
- **Live order tracking:** Real-time order status (`PENDING` -> `CONFIRMED` -> `PREPARING` -> `READY` -> `SERVED`) and payment state updates pushed via Server-Sent Events (SSE).

### Restaurant Admin Dashboard (`/admin`)
- **Cookie-authenticated staff workspace:** Sign in using `HttpOnly` HMAC-signed session cookies (`8h` expiry) protected by login rate limiting.
- **Menu & category management:** Create, edit, toggle availability, and delete menu items and categories.
- **Live kitchen order board:** Receives instant `order.created` and `order.updated` SSE notifications with optional Web Audio chime alerts and status/payment controls.
- **Tables & QR generator:** Create dining tables, generate downloadable QR code PNGs, copy table ordering links, and rotate single or all table QR tokens on demand.

## Architecture & Security Highlights

- **Cryptographic table tokens:** Table QR codes use 32-byte random tokens (`crypto.randomBytes(32)`) stored in PostgreSQL only as SHA-256 hashes (`qrTokenHash`).
- **Signed `HttpOnly` sessions:** Admin cookies are signed with HMAC-SHA256 and verified using `crypto.timingSafeEqual`.
- **Server-authoritative pricing:** Order items, availability checks, and totals (`priceMinor * quantity`) are resolved inside a `prisma.$transaction` on the backend—never trusted from the client payload.
- **Verified payment webhooks:** Chapa webhook requests are verified with HMAC-SHA256 against the raw request body (`x-chapa-signature` / `chapa-signature`), cross-checked via Chapa's verification API for currency and amount, and guarded against replay on already-paid orders.
- **In-process SSE hub (`OrderRealtimeHub`):** Pushes real-time order events with periodic heartbeats and graceful connection cleanup.

> **Scope note:** The database schema supports `Restaurant` and `RestaurantMembership` records, while `/api/admin/*` endpoints currently scope to the seeded `"iba"` restaurant slug.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 19, TypeScript, React Router DOM 7, Vite 8, `qrcode` |
| Backend | Node.js, Express 5, TypeScript, `bcryptjs`, `express-rate-limit` |
| Database | PostgreSQL, Prisma 7 (`@prisma/adapter-pg`) |
| Real-time | Server-Sent Events (SSE) |
| Payments | Chapa API + built-in Sandbox Checkout |
| Testing | Node.js built-in test runner (`node:test`) via `tsx` |

## Project Structure

```text
.
├── apps/
│   ├── api/                 # Express API, Prisma schema & migrations, SSE hub, Chapa integration, tests
│   └── web/                 # React + Vite customer menu, sandbox checkout, and admin dashboard
├── .github/workflows/ci.yml # CI pipeline (tests, builds, lint)
├── DEPLOYMENT.md            # Render (API + Postgres) & Vercel (Web) deployment guide
├── render.yaml              # Render Blueprint configuration
└── package.json             # npm workspaces root
```

## Local Development

### Prerequisites
- **Node.js** 22+ (tested on Node 24)
- **PostgreSQL** running locally

### 1. Install dependencies
```bash
npm install
```

### 2. Configure environment variables
Copy the example env file for the API and update it with your local PostgreSQL credentials:

```bash
cp apps/api/.env.example apps/api/.env
```

Required values in `apps/api/.env`:
- `DATABASE_URL` — PostgreSQL connection string
- `AUTH_SESSION_SECRET` — random string with at least 32 characters
- `SEED_ADMIN_EMAIL` & `SEED_ADMIN_PASSWORD` (12+ characters) — used by the seed script
- Leave `CHAPA_SECRET_KEY` blank in local dev to automatically enable the built-in **Sandbox Checkout** flow.

*(Optional)* For frontend deployment outside the Vite dev proxy, copy `apps/web/.env.example` to `apps/web/.env` and set `VITE_API_BASE_URL`.

### 3. Run database migrations and seed data
```bash
cd apps/api
npx prisma migrate deploy
npm run db:seed
cd ../..
```

This creates the `IBA` restaurant (`iba`), your admin user, 3 dining tables, and sample menu categories/items.

### 4. Start the API and Web apps
Run both in separate terminals from the repository root:

```bash
npm run dev:api
```

```bash
npm run dev:web
```

- **Web app:** `http://localhost:5173` (proxies `/api` requests to `http://localhost:3000`)
- **API health check:** `http://localhost:3000/api/health`

### 5. Try the QR ordering flow locally
1. Open `http://localhost:5173/admin` and sign in using the `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` from `apps/api/.env`.
2. Go to **Tables & QR** and click **Generate QR links** (table QR tokens are stored hashed, so generating links issues fresh table URLs).
3. Open one of the generated `/?table=...` links in a new tab to place a **Cash** or **Online (Sandbox)** order and watch live updates appear in both views.

## Scripts

Run from the repository root:

| Command | Description |
| --- | --- |
| `npm run dev:api` | Start the Express API in watch mode |
| `npm run dev:web` | Start the Vite React dev server |
| `npm test` | Run API unit and integration tests (`node --test` via `tsx`) |
| `npm run build` | Generate Prisma client and build both `api` and `web` workspaces |
| `npm run lint` | Run ESLint on the `web` workspace |
| `npm run db:seed` | Seed restaurant, admin account, tables, and sample menu |

## Deployment

See [DEPLOYMENT.md](DEPLOYMENT.md) and [render.yaml](render.yaml) for deploying the API and PostgreSQL on **Render** and the frontend on **Vercel**.

## License

Licensed under the [ISC License](LICENSE).
