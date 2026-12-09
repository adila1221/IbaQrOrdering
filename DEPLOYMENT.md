# Deploying IBA QR Restaurant (Render API + Vercel Web)

## 1. Deploy the API & PostgreSQL on Render

1. Create a new **Blueprint** on Render pointing to the repository root (or configure a Web Service + PostgreSQL manually using [render.yaml](render.yaml)).
2. Set the following environment variables on the Render Web Service:
   - `NODE_ENV=production`
   - `DATABASE_URL` — your Render PostgreSQL internal connection string
   - `AUTH_SESSION_SECRET` — random string of at least 32 characters
   - `WEB_ORIGIN` — your Vercel frontend origin(s), comma-separated (no trailing slash), e.g. `https://iba-menu.vercel.app`
   - `PUBLIC_WEB_URL` — your primary Vercel URL, e.g. `https://iba-menu.vercel.app`
   - `API_PUBLIC_URL` — optional; automatically falls back to Render's `RENDER_EXTERNAL_URL`
   - `CHAPA_SECRET_KEY` — your Chapa secret key (`CHASECK_...`)
   - `CHAPA_WEBHOOK_SECRET` — your Chapa webhook secret configured in the Chapa dashboard
   - `CHAPA_DEFAULT_EMAIL` — fallback email if a diner leaves email blank (`guest@iba.local`)
   - `ENABLE_SANDBOX_PAYMENTS=false` (set to `true` only on staging if you want sandbox checkout without a Chapa key)
   - `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (12+ chars) — needed once if running `npm run db:seed`
3. Render build & start commands:
   - **Root Directory:** leave blank (repository root)
   - **Build:** `npm install --include=dev && npm run build --workspace api`
   - **Start:** `cd apps/api && npx prisma migrate deploy && npm run start`
   - **Health Check Path:** `/api/health`
4. After the first deploy, run `npm run db:seed` once in the Render Shell to create the initial restaurant, admin user, and starter tables/menu items.

## 2. Deploy the Frontend on Vercel

1. Import the repository in Vercel with **Root Directory** set to `apps/web`.
2. Add environment variable:
   - `VITE_API_BASE_URL=https://your-render-api.onrender.com` (no trailing slash)
3. [vercel.json](apps/web/vercel.json) rewrites all routes (`/admin`, `/r/:slug`, `/payment/sandbox`) to `/index.html`.
4. After Vercel gives you the live `https://...vercel.app` domain, set `WEB_ORIGIN` and `PUBLIC_WEB_URL` on Render to that exact domain so CORS and cross-site session cookies (`SameSite=None; Secure`) work.

## 3. Configure Chapa Webhooks

In the Chapa Dashboard under **Settings -> Webhooks**:
- **Webhook URL:** `https://your-render-api.onrender.com/api/webhooks/chapa`
- **Webhook Secret:** must match `CHAPA_WEBHOOK_SECRET` on Render.
