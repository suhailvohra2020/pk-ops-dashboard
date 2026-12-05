# Stage 2: TCS live tracking

## What you get
- **Settings page** (`/app/settings`):
  - Enter your TCS API credentials. They're stored **encrypted** (AES-256-GCM) and are never shown again after saving.
  - **Test connection** with a real tracking number. It shows the parsed status, the history and TCS's raw reply.
  - Two settings: the **stuck threshold** (days with no update) and the **tracking window** (how far back to track).
- **Shipments page** (`/app/shipments`):
  - Opens on **stuck** shipments first. You can also show "not delivered yet" or "all", and filter by courier or status.
  - Shows days since the last update, COD amount and the courier's own wording.
  - **Refresh tracking** button.
- **Order detail page:** each shipment has a **Refresh tracking** button. The full TCS history is shown as a timeline, and a **Stuck** badge appears when relevant.
- **Scheduled job:** `/jobs/sync` now also refreshes tracking. It checks up to 200 shipments per run, and checks each shipment at most once every 2 hours.
- **Cleanup:** if you change or remove a tracking number in Shopify, the old shipment row is now deleted.

Normalized statuses: Booked → Picked up → In transit → Out for delivery → Delivered. Problem statuses are Delivery failed, Return in transit and Returned (RTO). Deliveries and returns count as finished and are no longer checked.

## How it works with TCS
This is based on TCS's official **API User Guide v1.0** (envio.tcscourier.com/COD-API-UserManual.pdf):
1. **Login:** `GET https://ociconnect.tcscourier.com/auth/api/auth` with `{clientid, clientsecret}` returns a Bearer token. The app caches the token until it expires.
2. **Tracking:** `GET https://ociconnect.tcscourier.com/tracking/api/Tracking/GetDynamicTrackDetail` with `{consignee: ["<CN>"]}`.
3. The sandbox host is `devconnect.tcscourier.com`. You choose the environment in Settings.

## What to ask TCS for
Email your TCS account manager or **api-support@tcs.com.pk** (the contact on TCS's developer portal). A short message like this works:

> We are a TCS COD customer (account no. ______). Please provide API access for our account:
> 1. **Client ID** and **Client Secret** for the Authorization API (`/auth/api/auth`), production and sandbox
> 2. Access to the **Tracking API** (`GetDynamicTrackDetail`)
> 3. **E-com API username and password**, plus access to **Payment Status / Payment Detail** (needed to reconcile COD payments)
> 4. Any **rate limits** and whether we need **IP whitelisting**
> 5. The full list of tracking **status texts/codes** (e.g. what "SC", "RO" mean)

Items 3 and 5 are used in Stage 4, but it's easier to ask for everything at once.

## Setup steps
1. Your secrets file `.env` already exists. Claude created it with a random `CRON_SECRET` and `ENCRYPTION_KEY`, and the app loads it automatically. **Don't share it or commit it**, because it's in `.gitignore`. You no longer need the `$env:CRON_SECRET` line from Stage 1.
2. The database has already been updated (migration `stage2`).
3. Start the app:
   ```powershell
   npm.cmd run dev
   ```

## How to test
1. **Settings → TCS account:**
   - Choose **Production**.
   - Enter your **Client ID** and **Client Secret**, tick **Enable TCS live tracking**, and click **Save TCS**.
2. **Test connection:**
   - Enter a real TCS CN number from a recent order and click **Test connection**.
   - ✅ You see the current status and the history.
   - ❌ "TCS login failed": the Client ID/Secret or environment is wrong.
   - ❌ "TCS refused the tracking request": your API account doesn't have tracking access yet, so ask TCS (see above).
   - If statuses look mapped wrong (for example a "returned" text shows as "In transit"), copy the raw reply to Claude. The status mapping is in `mapTcsStatus` in `app/services/couriers/tcs.server.ts`.
3. **Order detail:** open an order with a TCS tracking number and click **Refresh tracking** on its shipment. The timeline fills in.
4. **Shipments page:**
   - Click **Refresh tracking**. A toast reports how many were checked, updated and failed.
   - Switch **Show** to "Not delivered yet" to see everything in progress.
5. **Stuck detection:**
   - In Settings, set the stuck threshold to **1** day.
   - Refresh tracking. Any shipment with no update for over a day shows as **Stuck**.
   - Set the threshold back afterwards.
6. **Scheduled job:** with the tunnel URL from `npm.cmd run dev`, run:
   ```powershell
   $s = (Select-String -Path .env -Pattern '^CRON_SECRET=(.*)').Matches[0].Groups[1].Value; Invoke-RestMethod -Method Post -Uri "https://YOUR-TUNNEL-URL/jobs/sync" -Headers @{ Authorization = "Bearer $s" } | ConvertTo-Json -Depth 5
   ```
   The result includes `tracking: { checked, updated, failed }`.
7. **Older orders (optional):**
   - Set "Automatically track shipments booked in the last N days" to e.g. **365**.
   - Click Refresh tracking a few times. Each click checks 50 shipments, and the scheduled job continues in the background.
   - Lower it to 60 again afterwards. This gives Stage 5's profit reports real delivered/returned history.

## Known limits / things to verify
- **Rate limit:** the TCS guide doesn't state one. The app sends at most 2 requests per second and stops a run after 5 failures in a row.
- **Status wording:** the guide only shows a few examples ("Shipment Delivered", "Out For Delivery", "Arrived at TCS Facility", "Awaiting Receiver Collection"). The other texts are matched by keywords (return, refused, not available…). Check a few real returned and failed shipments with **Test connection**.
- **"Awaiting Receiver Collection"** (code `SC`, the parcel is waiting at a TCS office) is counted as *In transit*. If it sits too long, it becomes *Stuck*.
- **Pakistan time:** TCS times are read as Pakistan time (UTC+5).
- **Other couriers:** PostEx and others show "Live tracking isn't available yet". They come in Stage 4.
