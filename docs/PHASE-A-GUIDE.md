# Phase A: gaps from your brief

## What's new

### 1. Bank Deposit is its own payment type
Orders are now **Cash on Delivery**, **Bank Deposit** or **Other prepaid**, based on Shopify's payment method name. You can filter by any of them on **Orders**.
- **COD** counts as a sale once **delivered**.
- **Bank Deposit** counts as a sale once **shipped and not returned**. It counts as **received** once you mark the order **Paid** in Shopify.

### 2. Releasit COD fee
- If the COD fee is added as a **product line** (any title like "COD Fee", "Cash on Delivery Fee", "Releasit…"):
  - it's **not** counted as a product sale
  - it's never given a product cost
  - it's shown as **"COD fee collected"**
- If Releasit adds the fee to the **shipping charge** instead, it's included in **"Shipping collected"**.
- Either way, it's part of what the customer paid, so it's inside **Net delivered sales**.

### 3. Finance page additions
- **New tiles:**
  - Shipping collected
  - COD fee collected (if any)
  - Refunds
  - Cancelled value
  - **Estimated earnings** (the confirmed formula below)
- **Payments received vs pending:**
  - COD delivered / **received** (the courier has paid you) / **pending** (cash still with the courier)
  - Bank Deposit orders / received (marked Paid) / pending
- **Cancelled orders by reason** (Shopify's cancel reason), with count and value, plus a link to the list.
- **By courier** now also shows **COD received** and **COD pending**, so you can compare TCS and PostEx.
- The **Excel export** includes all of the above.

**Confirmed formula:**
> Estimated earnings = Net delivered sales − courier shipping charges − return (RTO) charges − courier COD fees − refunds − product cost (where cost per item is set)

Each part can still be switched off with the checkboxes.

### 4. Export CSV on every table
**Orders, Shipments, Refunds, Returns** (and Finance, Product costs) now have an **Export CSV** button:
- It exports **all rows matching your current filters**, not just the visible page (up to 50,000).
- The file opens correctly in Excel, including Urdu text.
- It's protected against formula injection.

### 5. Courier credentials from `.env`
- Courier credentials can now be set in `.env` (on your computer) or as environment variables (on the server). **These take priority over the Settings page.**
- Names: `TCS_ENVIRONMENT`, `TCS_CLIENT_ID`, `TCS_CLIENT_SECRET`, `TCS_USERNAME`, `TCS_PASSWORD`, `TCS_CUSTOMER_NO`, `POSTEX_TOKEN`. They're listed in `.env.example`, and as commented-out lines at the bottom of your `.env`.
- A courier switches on automatically when its required values (TCS: Client ID + Secret; PostEx: token) are in `.env`. Set `TCS_ENABLED=false` or `POSTEX_ENABLED=false` to switch one off.
- **Settings** shows "Set in .env" for those fields and never displays the values.
- `.env` stays in `.gitignore` (checked). `.env.example` has no values and is safe to commit.

## Checked
- **Phase A test (17 checks):** payment type detection, COD-fee line detection, shipping and COD fee kept separate from product sales, cancelled-by-reason, COD received/pending (overall and per courier), Bank Deposit received/pending, exports respecting filters, CSV formula blocking, and `.env` taking priority without ever being copied into the database.
  - It **caught one real bug**: a courier could switch on from saved Settings values while the "Enable" box was unticked. Fixed and re-tested.
- **Stage 5 profit test:** earnings for the same sample orders are unchanged (5,460), and the Couriers page agrees with Finance.
- **Type check, lint (no new problems) and production build:** pass.

## How to run and test with your real orders
1. Start the app:
   ```powershell
   cd $HOME\Documents\pk-ops-dashboard
   ```
   ```powershell
   npm.cmd run dev
   ```
   Press **P** to open the app on your development store.
2. **Home → Re-import everything (once).** Existing orders get their new payment type (Bank Deposit) and COD-fee detection.
3. **Orders:** filter by Payment = Bank Deposit, then click **Export CSV** and open the file in Excel.
4. **Finance → Last 30 days.** Check:
   - **Shipping collected** and **COD fee collected** against a few real orders
   - **COD pending**: this needs courier payments (Couriers → Refresh payments) or a settlement CSV, otherwise every delivered COD order shows as pending
   - **Bank Deposit pending**: orders you haven't marked Paid yet
   - **Cancelled by reason**
5. **Optional, `.env` credentials:** at the bottom of `.env`, remove the `#` in front of `TCS_CLIENT_ID=` and `TCS_CLIENT_SECRET=`, add your values, and restart `npm.cmd run dev`. On **Settings**, those fields show "Set in .env". Then use **Test connection** with a real tracking number.

**Your real orders:** until the app is deployed and installed on your live store (Stage 6 guide), it runs on your **development store**, so test with orders you create there. After going live, repeat steps 2–4 on your real store.

## Notes
- **The COD-fee line is detected by its title.** If your Releasit fee line has a different name, tell Claude the exact title.
- **On the server**, set the courier environment variables in Render (Environment tab), not in a file.
