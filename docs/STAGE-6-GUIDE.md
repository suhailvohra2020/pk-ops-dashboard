# Stage 6: Polish and going live

This guide takes the app from your computer to a server that runs 24/7, then installs it on your **real store**. Set aside about 1–2 hours. Do the steps in order.

## What changed in this stage

**Polish (code):**
- **Built-in scheduler:** in production, the app syncs orders, then courier tracking, then courier payments **every 15 minutes** by itself. You don't need an external cron service. `POST /jobs/sync` with the secret still works as an alternative.
- **`/healthz`** health-check endpoint, so Render can restart the app if it ever hangs.
- **Search ignores upper/lower case** on the production database too.
- **Formula injection blocked in CSV exports:** a customer name like `=HYPERLINK(...)` can't run as a formula when you open the file in Excel.
- **`read_all_orders` removed from the config until Shopify approves it.** Declaring it before approval makes deploys fail.

**Production setup:**
- **Dockerfile fixed:**
  - It no longer copies your `.env` secrets or local database into the server image.
  - It builds with all tools, then keeps only what's needed to run.
- **PostgreSQL for production:**
  - `prisma/postgres/` holds the production schema and migrations, generated from your normal schema by `npm run db:pg`.
  - Your computer keeps using SQLite, so you don't need to install anything new.
- **`render.yaml`:** a one-click setup for Render (web service + PostgreSQL, Singapore region).

**Tested on this computer:**
- Type check and production build pass.
- All earlier test suites still pass.
- A production-mode server start was checked:
  - the health check answers "ok"
  - the jobs URL refuses requests without the secret (401) and runs with it
  - app pages need a Shopify login
  - the scheduler starts
- **Not tested:** Docker and PostgreSQL themselves (neither is installed here). Render will be the first real run, so watch its logs the first time.

---

## ⭐ Your setup: app and store in the same organization ("Tracking Portal")
Your real store is listed in the same Dev Dashboard organization as the app, so the steps below get simpler. Per Shopify's docs:
- **Step 2: ✅ done.** The production app **"Tracking Number 3"** is in **Tracking Portal**, and its settings are in `shopify.app.production.toml` (permissions, webhooks, and automatic address changes switched off). Get its keys with `npm.cmd run shopify -- app env show --config production`.
- **Step 6.2 (Read all orders):** **still needed.** Shopify's docs suggest no approval is needed in your own organization, but Shopify rejected `read_all_orders` when the app was created, so request it in the Dev Dashboard first and add it only after approval.
- **Step 7 (IP allowlist):** **optional.** It's only required for stores *outside* the app's organization, but still recommended for security, and quick to set up.
- **Step 8 (install):** **don't** use Custom distribution. In the Dev Dashboard, open **Apps → PK Ops Dashboard → Installs card → Install app**, pick your real store, then **Install**.
- **Step 6.1 (customer data):** still fill in the protected customer data form. If names, phones or addresses show as empty after installing, check that form first.

## Important Shopify rules (checked in Shopify's official docs, December 2026)
1. **IP allowlist required.** Since **20 Nov 2026**, a custom app needs an **IP allowlist** before it can be installed on a store outside your developer organization, and your live store is outside it. Render gives your service fixed outbound IP ranges, so you allowlist those (step 7).
2. **Customer data is available.** For **custom-distribution apps**, customer names, phones and addresses (protected customer data, level 2) are "always available". There's no review like public apps have.
3. **Orders older than 60 days** need **`read_all_orders`**, and for apps under a Partner organization Shopify must **approve it first**. Request it (step 6) and add it only after approval.
4. **Use a separate production app.** Shopify recommends a separate app configuration for production, so running `npm run dev` on your computer never changes the live app's URLs.

## Cost (check current prices on render.com/pricing)
| What | Plan | Approx. |
|---|---|---|
| Web service | Starter (always on, 512 MB) | ~$7 / month |
| PostgreSQL | Basic 256 MB | ~$6 / month |
| **Total** | | **~$13 / month** |

The free plans sleep when unused or expire after a few weeks, so they don't suit an app that must sync in the background.

---

## Step 1 — Put the code on GitHub (private)
Render deploys from GitHub.
1. Create a free account on github.com, then **New repository**:
   - Name: `pk-ops-dashboard`
   - **Private** ✅
   - No README
2. In a terminal in the project folder, run these (replace `YOUR-GITHUB-NAME`):
   ```powershell
   cd $HOME\Documents\pk-ops-dashboard
   ```
   ```powershell
   git remote add origin https://github.com/YOUR-GITHUB-NAME/pk-ops-dashboard.git
   ```
   ```powershell
   git push -u origin stage-1-orders:main
   ```
   This uploads all stages as the `main` branch. Your `.env` and database are never uploaded (they're in `.gitignore`).

## Step 2 — Create the production Shopify app
```powershell
npm.cmd run config:link
```
- Choose **"No, create it as a new app"** (or similar).
- App name: `PK Ops Dashboard`.
- Config file name: **`production`**. This creates `shopify.app.production.toml`.

Then **tell Claude: "production config created"**. Claude will set the scopes, webhooks and URLs in that file. You can also copy the `[access_scopes]` and `[webhooks]` sections from `shopify.app.toml` and set `automatically_update_urls_on_dev = false` yourself.

Get the production app's keys (you'll need them in step 4):
```powershell
npm.cmd run shopify -- app env show --config production
```
Note down **SHOPIFY_API_KEY** and **SHOPIFY_API_SECRET**. Keep the secret private.

## Step 3 — Make a new encryption key for production
This key protects courier passwords in the production database. Generate it:
```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b)
```
- Copy the output and **store it in a password manager**. If it's lost, courier credentials must be re-entered.
- Use a **different** key from the one in your local `.env`.

## Step 4 — Create the server on Render
1. Sign up at render.com (you can log in with GitHub).
2. **New → Blueprint** → connect GitHub → pick `pk-ops-dashboard` → Render reads `render.yaml`.
3. Fill in the values it asks for:
   - `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`: from step 2
   - `ENCRYPTION_KEY`: from step 3
   - `SHOPIFY_APP_URL`: `https://pk-ops-dashboard.onrender.com` (if Render gives a different URL, update it here after the first deploy)
4. Click **Apply**. Render creates the database, builds the Docker image and starts the app. The first build takes ~5–10 minutes.
5. Open `https://YOUR-RENDER-URL/healthz`. It should show **ok**.

If the plan names in `render.yaml` are rejected (Render renames plans sometimes), pick the closest plans in the dashboard: an always-on web service and the smallest paid PostgreSQL.

## Step 5 — Point the production app at Render
In `shopify.app.production.toml` (or ask Claude to do it):
```toml
application_url = "https://YOUR-RENDER-URL"

[auth]
redirect_urls = [ "https://YOUR-RENDER-URL/auth/callback" ]

[build]
automatically_update_urls_on_dev = false
```
Then publish the configuration (URLs, scopes, webhooks) to Shopify:
```powershell
npm.cmd run deploy -- --config production
```
Commit the new file:
```powershell
git add -A
```
```powershell
git commit -m "Add production app config"
```
```powershell
git push
```

## Step 6 — Access requests in the Dev Dashboard (production app)
Go to dev.shopify.com → **Apps** → **PK Ops Dashboard** → **Settings** → **Access requests**:
1. **Protected customer data** → **Manage**:
   - Under **Customer data**, give your reason (e.g. "Order management, delivery tracking and courier reconciliation for my own store").
   - Select the fields **Name, Address, Phone** and give the same reason.
   - Fill in **Data protection details** and save.
2. **Read all orders** → **Request access** → explain why (e.g. "Historical profit and courier reconciliation reports for my own store").
3. **After approval:**
   - Add `read_all_orders` to `scopes` in `shopify.app.production.toml` (and in `SCOPES` on Render).
   - Run `npm.cmd run deploy -- --config production`.
   - In the app, click **Re-import everything**.

## Step 7 — IP allowlist (required before installing on your store)
1. **Render:** open your web service → **Connect** (top right) → **Outbound** tab. Copy the IP address ranges shown.
2. **Shopify Dev Dashboard → your app → Settings → IP allowlist → Manage:**
   - Paste the ranges into **IP addresses or CIDR ranges**.
   - Click **Run test** (it may say there's no traffic yet, which is fine for a new app).
   - Turn on **Enforce IP allowlist** and click **Save**.
3. **TCS** (and any courier that asks for IP whitelisting): send them the **same Render outbound IPs**.

## Step 8 — Install on your real store (custom distribution)
1. **Dev Dashboard → your app → Home → Distribution → Select distribution method → Custom distribution** → confirm. This can't be changed later, which is fine for a private app.
2. Enter your store's domain (`your-store.myshopify.com`) → **Generate link** → copy it.
3. Open the link while logged in as the **store owner** → review the permissions (all **read-only**) → **Install**.
4. The app opens inside your Shopify admin.

## Step 9 — First run on the live store
1. **Home → Sync now.** The full import runs. This covers the last 60 days until `read_all_orders` is approved.
2. **Settings:**
   - Enter the **TCS** and **PostEx** credentials again (production uses its own encryption key).
   - Click **Test connection** for each.
   - Enter the default **courier rates**.
3. **Product costs → Sync from Shopify**, then fill in any missing costs.
4. **Shipments → Refresh tracking.** **Couriers → Refresh payments.**
5. Within ~15 minutes, Render's **Logs** should show `[scheduler] run finished`. From then on everything updates automatically.

---

## Updating the app later
1. Make the change and test it locally with `npm.cmd run dev`.
2. **If you changed `prisma/schema.prisma`**, run both of these:
   ```powershell
   npx.cmd prisma migrate dev --name what_changed
   ```
   ```powershell
   npm.cmd run db:pg -- what_changed
   ```
3. Commit and push:
   ```powershell
   git add -A
   ```
   ```powershell
   git commit -m "Describe the change"
   ```
   ```powershell
   git push
   ```
   Render rebuilds and redeploys automatically. Database changes are applied on start-up.
4. **If you changed scopes or webhooks**, also run:
   ```powershell
   npm.cmd run deploy -- --config production
   ```

## Security and reliability: what's in place
| Area | How it's handled |
|---|---|
| **Webhooks** | HMAC signature verified by `authenticate.webhook`. Orders are re-fetched from the API, so fake or duplicate webhooks can't corrupt data. |
| **App pages** | Shopify session tokens (embedded app). Nothing under `/app` works without a Shopify login. |
| **Background jobs URL** | Secret bearer token with a constant-time compare. Without the secret it returns 401. |
| **Courier credentials** | AES-256-GCM encrypted in the database. Never sent back to the browser. Separate key per environment. |
| **Shopify rate limits** | Pauses when the cost "bucket" runs low and retries on THROTTLED. Full history uses a bulk operation. Expensive details are fetched only for orders that need them. |
| **Courier APIs** | At most 2 requests/second, retries with backoff on network/5xx/429 errors, and stops a run after 5 failures in a row. Errors are shown per shipment. |
| **Access tokens** | Expiring offline tokens (template default) and an **IP allowlist** (step 7). A leaked token can't be used from other networks. |
| **Database** | Only Render services can connect to PostgreSQL. Check Render's backup options for your plan. |
| **Exports** | CSV formula injection blocked. Downloads require a Shopify login. |
| **Least privilege** | The app only has **read** scopes. It can't change orders, products or customers. |

## Troubleshooting
| Symptom | Check |
|---|---|
| Render build fails | Render → Logs. Send the last 30 lines to Claude. |
| `/healthz` shows "database unavailable" | `DATABASE_URL` must be linked to the Render database. |
| App opens to an error inside Shopify | `SHOPIFY_APP_URL` must exactly match `application_url` in the production toml. Then run `deploy`. |
| Customer names, phones or addresses are empty | Step 6.1 (protected customer data) isn't done. |
| Shopify API calls fail with 403 after enforcing the allowlist | Render's outbound IPs are missing from the allowlist. Run the allowlist test again. |
| Only the last 60 days of orders | `read_all_orders` isn't approved or added yet (step 6.2–6.3). |
| No automatic updates | `ENABLE_SCHEDULER=true` must be set, and the logs should show `[scheduler] background sync every 15 minutes`. |
