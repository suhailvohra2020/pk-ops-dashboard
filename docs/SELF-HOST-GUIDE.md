# Running the live app on your own PC

The live app ("Tracking Number 3") runs on **this Windows PC**. A **tunnel** gives it a permanent public HTTPS address, so Shopify can show it inside your admin. It replaces Render (`render.yaml` was removed).

## How it fits together
| Part | What it is |
|---|---|
| `.env.production` | Your live settings. **Only you fill in the two secrets.** It's in `.gitignore`, so never share it or paste it in chat. |
| `prisma\prod.sqlite` | The live database, separate from your test data (`prisma\dev.sqlite`). |
| `scripts\start-production.ps1` | Loads `.env.production` (never prints values), updates the database, builds the app if needed, and starts it on port 3000. It logs to `logs\production.log`. |
| `scripts\install-autostart.ps1` | Starts the app automatically every time you log in to Windows, and restarts it if it crashes. |
| **Tunnel** | Gives `localhost:3000` a permanent public `https://` address (see below). |
| `npm.cmd run dev` | Still works for testing, using the development app and `.env`. It never touches the live app. |

## Step 1 — Fill in your secrets (Notepad)
```powershell
notepad .env.production
```
Fill in these two lines, then save. Don't change anything else.
- `SHOPIFY_API_SECRET=`: from **Dev Dashboard → Tracking Number 3 → Settings → Client credentials → Secret** (your rotated secret)
- `ENCRYPTION_KEY=`: from your password manager

`SHOPIFY_APP_URL=` stays empty until the tunnel address exists (step 2).

## Step 2 — Tunnel: ✅ done (Tailscale Funnel)
- Public address: **https://desktop-c4s3q8s.tailbe04e7.ts.net**. It forwards to `http://127.0.0.1:3000` on this PC.
- Already set in `.env.production` (`SHOPIFY_APP_URL`) and in `shopify.app.production.toml`, and deployed to Shopify (version `tracking-number-3-3`).
- Tailscale runs as a Windows service, and Funnel was started with `--bg`, so **both come back automatically after a restart**. Keep the Tailscale app logged in.
- Check it: `& "C:\Program Files\Tailscale\tailscale.exe" funnel status`
- Switch it off: `& "C:\Program Files\Tailscale\tailscale.exe" funnel --https=443 off`

## Step 3 — Start the app and make it auto-start
Test it once in a terminal (you'll see "Starting PK Ops Dashboard…"; stop it with Ctrl+C):
```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-production.ps1
```
Then install auto-start (no admin rights needed):
```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
```
```powershell
Start-ScheduledTask -TaskName "PK Ops Dashboard"
```
Check it from your browser: `https://YOUR-TUNNEL-ADDRESS/healthz` should show **ok**.

## Step 4 — Keep the PC awake
- **Windows Settings → System → Power** → set **Screen and sleep → when plugged in → put my device to sleep after: Never**. The screen can still turn off.
- Leave the PC logged in. Auto-start runs when you log in.
- **A UPS is strongly recommended** because of load-shedding. When the PC is off, the app is down and syncing pauses. It catches up automatically when the PC comes back.

## Step 5 — Install on your real store
Follow the "Your setup" section at the top of `docs/STAGE-6-GUIDE.md`: **Dev Dashboard → Tracking Number 3 → Overview → Installs card → Install app** → choose your real store.

## Updating the app later
After Claude changes code:
```powershell
git pull
```
```powershell
powershell -ExecutionPolicy Bypass -File scripts\start-production.ps1 -Rebuild
```
Or restart the task with `Stop-ScheduledTask -TaskName "PK Ops Dashboard"`, then `-Rebuild` once by hand, then `Start-ScheduledTask`.

## Removing it
```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1 -Remove
```

## Troubleshooting
| Symptom | Check |
|---|---|
| `/healthz` doesn't load | Is the app running? Look at `logs\production.log`, and check the tunnel is running. |
| The log says "these settings are empty" | Fill in the named lines in `.env.production`. Only the names are shown, never the values. |
| The app inside Shopify shows an error | `SHOPIFY_APP_URL` must exactly match `application_url` in `shopify.app.production.toml`. Ask Claude to deploy again after changes. |
| Data stops updating | Has the PC been asleep or off? It catches up within 15 minutes of starting again. |
