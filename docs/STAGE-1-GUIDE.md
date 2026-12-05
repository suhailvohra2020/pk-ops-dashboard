# Stage 1: Setup, order sync and orders table

> **Status:** steps 1, 2, 3 and 5 are already done. Claude copied the files, edited `shopify.app.toml`, created the database and ran the type check (it passes).
> **Your next steps:** 4 (Dev Dashboard access requests), then 6 (run the app), then "How to test".
> On this PC, use `npm.cmd` / `npx.cmd` instead of `npm` / `npx`, unless you changed the PowerShell execution policy.

## What you get
- Your full order history is imported using a Shopify **bulk operation**, which doesn't use up your normal API rate limit.
- Webhooks keep orders up to date within seconds. These cover create, update, cancel, delete, fulfillment create/update and refunds.
- A **Sync now** button, plus a protected `/jobs/sync` URL for the scheduled sync (every 15 minutes in production).
- An **Orders** table. You can filter it by date range, courier, delivery status, payment type (COD or prepaid) and city. You can search by order number, phone, tracking number or customer name. Results are paged, 50 per page.
- An **order detail** page showing line items, totals, customer, address, notes, shipments (with a timeline) and refunds.
- A **Home** page showing the last 30 days at a glance.

The app only **reads** your store. Every scope is `read_*`, so it can't change orders.

## Files in this stage

| File | New or replace |
|---|---|
| `prisma/schema.prisma` | **Replace** |
| `app/routes/app.tsx` | **Replace** (navigation) |
| `app/routes/app._index.tsx` | **Replace** (home) |
| `app/routes/app.orders._index.tsx` | New: orders table |
| `app/routes/app.orders.$id.tsx` | New: order detail |
| `app/routes/app.sync.tsx` | New: Sync now endpoint |
| `app/routes/jobs.sync.tsx` | New: scheduled sync endpoint |
| `app/routes/webhooks.orders.tsx` | New: order, fulfillment and refund webhooks |
| `app/components/SyncCard.tsx` | New |
| `app/lib/status.ts`, `format.ts`, `couriers.ts` | New |
| `app/services/syncInfo.server.ts` | New |
| `app/services/shopify/graphql.server.ts`, `queries.ts`, `orderSync.server.ts`, `sync.server.ts` | New |
| `shopify.app.toml` | **Edit**, using `shopify.app.toml.SECTIONS.toml` |
| `app/routes/app.additional.tsx` | Delete (template demo page) |

---

## Step-by-step

### 0. Install the tools (one time only)
1. Install **Node.js 22.12 or newer** (the LTS version) from nodejs.org, then check it:
   ```powershell
   node -v
   ```
2. Install **Git** from git-scm.com.
3. Create a free **Shopify Partner account**, then open the **Dev Dashboard** (dev.shopify.com).
4. Create a **development store** from the Dev Dashboard. Test there first. Your live store comes in Stage 6.

### 1. Create the app
```powershell
cd $HOME\Documents
```
```powershell
npm init @shopify/app@latest
```
- Template: **Build a React Router app**
- Language: **TypeScript**
- Name: `pk-ops-dashboard`

### 2. Add the Stage 1 files
Copy the files from this stage into the project, keeping the same folders. Claude can do this for you if you share the project folder.
Then delete `app/routes/app.additional.tsx`.

### 3. Edit `shopify.app.toml`
Follow the instructions at the top of `shopify.app.toml.SECTIONS.toml`.

### 4. Request access in the Dev Dashboard
Without this step, customer names, phones and addresses come back empty, and the order webhooks may fail to register.
1. Open your app, then **API access requests** (the name may differ slightly) → **Protected customer data**.
   - Choose your reasons, e.g. "Order management / fulfillment".
   - Select these fields: **Name, Phone, Address**. Email is optional.
2. Request **read_all_orders** in the same area. Without it, Shopify only returns the **last 60 days** of orders.
   If `npm run dev` complains about this scope before it's approved, remove `read_all_orders` from the toml for now. Add it back later and click **Re-import everything**.

### 5. Create the database
```powershell
npx prisma migrate dev --name stage1
```

### 6. Run the app
Create a secret for the scheduled-sync URL. It only has to last for this terminal session.
```powershell
$env:CRON_SECRET = [guid]::NewGuid().ToString() + [guid]::NewGuid().ToString(); $env:CRON_SECRET
```
```powershell
npm run dev
```
- Choose your development store when asked.
- Press **P** to open the app and approve the install. You'll see the new permissions.

### 7. Check for type errors
Run this in a second terminal:
```powershell
npm run typecheck
```
If it reports errors, paste them to Claude.

---

## How to test

1. **Full import:** open **Home** and click **Sync now**. The card says the import is running and updates every 5 seconds. When it finishes, it shows "Full import finished: N orders".
2. **Webhooks:** in the dev store admin, create a test order.
   - Mark it with the manual payment method **Cash on Delivery (COD)**.
   - Fulfill it and add tracking: company `TCS`, number `1234567890`.
   - Within a few seconds the order should appear in **Orders** with payment **COD**, courier **TCS**, the tracking number and status **Booked**.
3. **Filters:** try each filter, then search by:
   - `1001`, or the order number you created
   - the phone number, typed as `0300…` or `+92300…`
   - the tracking number
4. **Detail page:** click an order number, then **Refresh from Shopify**.
5. **Refund:** refund the test order with a note. The refund shows on the detail page.
6. **Scheduled sync endpoint:** copy your tunnel URL from the `npm run dev` output (`https://….trycloudflare.com`). Then, in the same terminal where you set `CRON_SECRET`, run:
   ```powershell
   Invoke-RestMethod -Method Post -Uri "https://YOUR-TUNNEL-URL/jobs/sync" -Headers @{ Authorization = "Bearer $env:CRON_SECRET" }
   ```
   You should get `status: delta_done`. Without the header you get `401`, which is correct.

## Known limits in this stage
- Courier status comes from **Shopify** for now, and is usually just "Booked" unless something updates the fulfillment. Real TCS tracking comes in **Stage 2**.
- Courier detection uses the **Tracking company** you type in Shopify ("TCS", "PostEx", …). Anything else shows as "Other / unknown". Stage 4 adds a default-courier setting.
- If you cancel a fulfillment in Shopify, its old shipment row stays. We'll clean this up in Stage 2.
- Search is case-sensitive for customer names on PostgreSQL. This gets fixed at the Stage 6 database switch.
