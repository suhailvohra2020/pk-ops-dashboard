# Stage 4: PostEx and multi-courier money tracking

## What you get

### PostEx adapter
Based on the official **PostEx Merchant API Integration Guide v4.1.9**:
- **Tracking:** `GET /v1/track-order/{CN}` with the header `token`. It uses PostEx status codes:

  | Code | PostEx wording | Shown as |
  |---|---|---|
  | 0001 | At Merchant's Warehouse | Booked |
  | 0003 | At PostEx Warehouse | Picked up |
  | 0004 | Package on Route | In transit |
  | 0005 | Delivered | Delivered |
  | 0002 / 0006 / 0007 | Returned | Returned (RTO) |
  | 0008 | Delivery Under Review | Delivery failed |
  | 0013 | Attempt Made: *reason* | Delivery failed, with the reason |

- **Money:** read from the tracking reply, plus `GET /v1/payment-status/{CN}`:

  | What | PostEx field(s) |
  |---|---|
  | COD amount | `invoicePayment` |
  | Delivery charges | `transactionFee` + `transactionTax` |
  | Return charges | `reversalFee` + `reversalTax` |
  | Paid to you | `upfrontPayment` + `reservePayment` |
  | Paid yes/no | `settle` |
  | Settlement date | `settlementDate` |
  | CPR receipt numbers | `cprNumber_1` / `cprNumber_2` |

### TCS payments
- Uses the **TCS Payment Status API** (`/ecom/api/Payment/status`) from the TCS guide.
- It returns, per CN: paid yes/no, amount paid, delivery charges, payment date and TCS's own parcel status.
- **Needs** your TCS account/customer number in Settings. If TCS requires it, it also needs the e-com username/password.
- TCS's API does **not** return return (RTO) charges or the COD amount. The app uses your default rates and the Shopify order total for those, or a settlement CSV.

### Couriers page (`/app/couriers`)
For each courier, for any date range (by booking date), it shows:
- **Counts:** shipments, delivered, in transit, failed, returned and the delivery success rate.
- **Money:** COD collected − shipping − return charges − COD fees = **net amount you should receive**.
- **Already paid** and **outstanding** (money still with the courier).
- Delivered COD parcels not yet paid, and how many charges were estimated from defaults.
- A **Refresh payments** button.

### Reconciliation page (`/app/reconciliation`)
It flags these problems:

| Problem | Meaning |
|---|---|
| 🔴 Delivered but not paid | COD parcel delivered more than N days ago and not paid. N is set in Settings, default 7. |
| 🔴 COD amount differs | The courier's COD amount ≠ the Shopify order total. |
| 🟠 Paid but not delivered | The courier recorded a payment, but tracking isn't Delivered. |
| 🟠 Courier records disagree | The courier's payment system and its tracking say different things. |
| 🟠 Delivered, cancelled in Shopify | The courier delivered an order that is cancelled or fully refunded in Shopify. |
| 🔵 Mark as paid in Shopify | The courier paid you, but Shopify still says "Payment pending". |
| 🔵 Returned, Shopify shows paid | The parcel came back, but the Shopify order is marked paid. |

**Settlement CSV import:**
- Upload the payment report your courier sends. If it's an Excel file, save it as CSV first.
- The app detects the columns (CN, COD amount, charges, amount paid, payment date, CPR/invoice number) and you can change them before applying.
- CSV figures take priority over API figures and defaults.

### Settings
- **PostEx account:** your API token, stored encrypted.
- **Default rates per courier:** shipping, return charge, COD fee % and flat COD fee. These are used only when the real figure is missing.
- **Payment due days:** after how many days an unpaid delivered COD parcel is flagged.

### Scheduled job and order page
- The scheduled job now also refreshes payments: up to 100 parcels per run, each at most every 12 hours.
- On the order page, each shipment shows its courier money line and a **Refresh payment** button.

### Adding another courier later
1. Create `app/services/couriers/<name>.server.ts` implementing `getTracking` (and optionally `getPayment`).
2. Add it to `registry.server.ts`.
3. Make sure `app/lib/couriers.ts` can recognise its name in Shopify's "tracking company".

Every page picks it up automatically. A courier without an API can still be reconciled by CSV.

## Setup steps
1. The database has already been updated (migration `stage4`).
2. Start the app:
   ```powershell
   npm.cmd run dev
   ```
3. **Settings → PostEx account:** paste your **API token** (PostEx merchant portal → API/Integration), tick **Enable**, save, then **Test connection** with a real PostEx tracking number.
4. **Settings → TCS:** make sure **TCS account / customer number** is filled in, plus the e-com username/password if you have them.
5. **Settings → Default courier rates:** enter your usual shipping, return and COD-fee rates per courier.

## How to test
1. **PostEx tracking:**
   - Open an order with a PostEx tracking number. In Shopify, the "Tracking company" must contain "PostEx".
   - Click **Refresh tracking**. The timeline fills in.
2. **Payments:**
   - On a delivered parcel, click **Refresh payment**. The money line shows COD, charges and paid/not paid.
   - On **Couriers**, click **Refresh payments** (it checks up to 50 parcels).
3. **Couriers page:** pick last month and compare **Already paid** with the payments that actually reached your bank account.
4. **CSV import:**
   - On **Reconciliation**, upload a courier payment report.
   - Check the detected columns, then click **Apply**.
   - The banner says how many rows matched. Rows that didn't match are listed (often orders booked outside Shopify).
5. **Reconciliation:** go through each problem type and click through to the orders.

## Things to verify / known limits
- **PostEx history has no dates:**
  - Only booking, pickup and delivery have real dates.
  - Other steps (e.g. "Package on Route", failed attempts) are stamped with the time the app **first saw** them. Frequent tracking refreshes keep this accurate.
  - If PostEx lists history newest-first instead of oldest-first, the timeline order will look reversed. Tell Claude and it's a one-line fix.
- **Date formats:**
  - **PostEx:** the guide doesn't specify them. The app accepts ISO, `yyyy-mm-dd hh:mm` (as Pakistan time) and `dd/mm/yyyy`.
  - **TCS:** payment dates are `dd/mm/yyyy`.
- **"Already paid" amounts:**
  - For a parcel marked paid with no amount, the app assumes the courier paid COD minus charges.
  - Courier invoices sometimes pay several parcels in one transfer, or net RTO charges against COD. The **CSV import** is the most accurate source.
- **Unknown courier:** shipments whose courier couldn't be detected appear as "Other / unknown". Fix the tracking company name in Shopify if needed.
- **Rate limits:** not stated by either courier. Both are called at most 2 requests/second, and a run stops after 5 failures in a row.
