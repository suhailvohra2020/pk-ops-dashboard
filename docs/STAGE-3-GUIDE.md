# Stage 3: Refunds and returns

## What you get

### Refunds page (`/app/refunds`)
- **Every refund** shows the order, refund date, amount, items refunded (and whether they were restocked) and Shopify's refund note.
- **Reason:** filled in automatically where possible, from:
  - the refund note
  - the Shopify return reason (e.g. "Size too small") and the customer's comment
  - the order's cancel reason (e.g. "Order cancelled: out of stock")
- **Edit any reason:** pick from the standard list (Damaged, Wrong size, Wrong item, Not as described, Customer changed mind, Courier issue, Other) and/or type your own text. **Edits you make are never overwritten** by syncing. They show an "Edited by you" badge.
- **Summary for any date range:**
  - Total refunded
  - **Refund rate by value**: refunded amount ÷ sales of non-cancelled orders placed in the range
  - **Refund rate by orders**: orders placed in the range that got a refund ÷ all orders placed in the range
  - **Top refund reasons**, ranked by amount, with their share

### Returns page (`/app/returns`)
- **Courier RTO** (returned to shipper): created automatically when TCS tracking shows a parcel going back.
  - The reason is the **last failed-delivery attempt** before the return (e.g. "Refused by consignee").
  - **Mark received** confirms the parcel actually came back.
  - **Mark restocked** records that you put the items back in stock.
  - A warning banner lists RTO parcels the courier says are back but you haven't confirmed.
- **Customer returns** (Shopify returns): show status, reason, customer comment, items, whether they were restocked, and the refund linked to that return.
- **Summary:** RTO count, **RTO rate** (shipments booked in the range that went RTO) and customer return count.

### Order detail
Refunds now show the items refunded, the reason category and the text. There's a new **Returns** section and an "Edit refund reasons" link.

### Sync
- 8 new webhooks keep returns up to date: `returns/request`, `approve`, `decline`, `update`, `process`, `close`, `reopen` and `cancel`.
- Refund line items and returns are only fetched for orders that **have** a refund or a return. This saves Shopify rate-limit points.

## Checked against Shopify
Every GraphQL query in the app was checked against Shopify's real Admin API schema (2026-07):
- Stage 1–3 queries: all valid.
- `ReturnLineItem.returnReason` is **deprecated**, so the app uses `returnReasonDefinition { name }` instead.
- The 8 return webhook topics exist with exactly those names.

## Setup steps
1. The database has already been updated (migration `stage3`).
2. Start the app:
   ```powershell
   npm.cmd run dev
   ```
   The CLI registers the new return webhooks automatically. If it asks you to confirm the new webhook config, say yes.
3. **Once:** on **Home**, click **Re-import everything**. Orders imported before Stage 3 don't know their return status yet, and re-importing fills it in. Refund and return details are fetched straight after the import.

## How to test
1. **Refund with a note:**
   - In your dev store, refund one item on an order with the note `Item arrived damaged`.
   - Within a few seconds, **Refunds** shows it with the item, and reason "Damaged / defective".
2. **Customer return:**
   - In Shopify admin, open a fulfilled order → **Return items** → pick a reason (e.g. Size too small) → create the return.
   - **Returns** shows a customer return with that reason.
   - Refund it from the return with restocking on. The return then shows **Restocked: Yes** and the refund amount.
3. **Edit a reason:**
   - On **Refunds**, change a category, type a reason and click **Save**.
   - Then click **Sync now** on Home. Your edit stays.
4. **Summary:** change the date range and check that the totals and refund rates make sense against Shopify's own reports.
5. **Courier RTO:**
   - This needs a TCS shipment that was actually returned. Its tracking must show "Return…" or "Returned to shipper".
   - After **Refresh tracking**, it appears under **Returns** as RTO with the failed-delivery reason.
   - Click **Mark received**, then **Mark restocked**.

## Known limits / things to verify
- **Restocking RTO parcels:** Shopify doesn't know about courier returns. Restocking an RTO parcel in Shopify is something you do yourself (adjust inventory). The app only records that you did it.
- **Refund rate:** this is based on orders **placed** in the date range, and refunds **made** in that range. A refund in December on a November order counts in December's refunded total, but not in December's order-based rate.
- **Reason guessing:** this is keyword-based (in `app/lib/reasons.ts`). Anything it can't classify shows as **Uncategorized**, so filter by "Uncategorized" and fix those by hand.
- **Very large orders:** for orders with more than 10 refunds, 20 refunded items or 5 returns, only that many are fetched. That's very unlikely for a single order.
- **COD orders:** for COD orders that were never paid, Shopify normally has **no refund** for an RTO. So the RTO list is the real measure of failed COD deliveries, and the refund list covers prepaid refunds and customer returns.
