# Stage 5: Financial dashboard

## What you get

### Finance page (`/app/finance`)

**Choosing what to report on**
- **Periods:** Today, Last 7 days, Last 30 days, This month, Last month, or your own dates. Periods are based on the **date the order was placed** (Pakistan time).

**Sales and profit**
- **Sales:** gross sales, discounts, net sales and **net delivered sales**.
- **Net profit, with the formula written out** using your real numbers. You can switch each cost on or off: COGS, shipping, return charges, COD fees, refunds.
  > Net profit = Net delivered sales − COGS − shipping − return charges − COD fees − refunds

**Order counts and costs**
- **Orders:** placed, fulfilled, delivered, in transit, cancelled (with its value), returned (RTO) and refunded (with its value).
- **Costs:** COGS, shipping, return charges, COD fees and refunds.

**Charts** (hover for exact numbers)
- Daily net sales vs profit
- Delivered vs returned per day
- Courier performance (delivered / returned / in progress)

**Breakdowns**
- **By courier** and **by city**: orders, delivered, RTO, RTO rate, sales, COGS, charges, refunds, profit.
- **By product:** best 10 and worst 10 by gross profit, plus the 10 most-returned (RTO) products.

**Export**
- **Excel** (`.xlsx`) with sheets: Summary, Orders (one row per order with every component), Products, Couriers, Cities, Daily.
- **CSV** (orders).

### How sales are counted (Cash-on-Delivery friendly)
| Term | Meaning |
|---|---|
| **Counted as a sale** | COD orders that were **delivered**, plus prepaid orders that were **shipped/fulfilled and not returned**. |
| **Net delivered sales** | Order total − tax for counted orders. This includes the delivery fee the customer paid you. |
| **COGS** | Product cost × quantity still on the order (after removed/refunded items), for counted orders. |
| **Courier charges** | Shipping for **every** parcel, including RTO ones, plus return charges and COD fees. An RTO costs you money even though there's no sale, and this shows it. |
| **Refunds** | Refunds on counted orders. Refunds on orders that were never counted are not subtracted twice. |
| **Product profit** | Sales after line discounts − product cost. Courier charges are not split per product. |

Charges come from the courier API, then a settlement CSV, then your default rates, in that order. The Couriers page and the Finance page use the **same** rules, so their numbers always agree.

### Product costs page (`/app/costs`)
- **Sync from Shopify** loads every variant with Shopify's **"Cost per item"**.
- **Your cost** per variant can be typed in, or imported from CSV (columns `variant_id` or `sku`, plus `cost`). **Your cost wins** over Shopify's.
- **Export CSV / template** gives you all variants in the import format: fill in the `cost` column and import it back.
- A warning shows how many variants have **no cost**, and the Finance page warns when sold units have no cost (profit would be overstated).

## Checked
- The new Shopify query (`productVariants … inventoryItem { unitCost }`) is valid against the real Admin API schema.
- **Profit math test** with 4 sample orders (COD delivered, COD RTO, prepaid with refund, cancelled). Every figure matched a hand calculation, including switching refunds off and the product, city and daily breakdowns.
- **Couriers page regression test** (17 checks) still passes after both pages started sharing the charge rules.
- **Charts** were rendered with sample data and checked visually.
- **Excel export:** a test workbook was written and read back correctly.

## Setup steps
1. The database has already been updated (migration `stage5`). The Excel library `exceljs` was installed.
2. Start the app:
   ```powershell
   npm.cmd run dev
   ```
3. Go to **Product costs** and click **Sync from Shopify**.
4. Fill in missing costs: either type them in, or click **Export CSV / template**, fill in the `cost` column in Excel, save as CSV and import it.

## How to test
1. **Finance → Last 30 days.** Check that:
   - **Orders placed** matches Shopify Analytics for the same dates
   - **Gross sales / Discounts** are close to Shopify's "Gross sales / Discounts" (Shopify counts some edge cases differently, e.g. cancelled orders)
2. **Switch costs off and on** with the checkboxes and click **Apply**. The formula line and the profit should change by exactly that component.
3. **Hover over the charts** to see exact daily values.
4. **Export Excel**, open it, and check the Summary sheet and that the Orders sheet adds up to the totals.
5. **Product costs:** change one variant's cost and check that the product's gross profit changes on Finance.

## Known limits / things to verify
- **Today's costs are used for past orders.** If you change a product's cost, past profit changes too. Storing the cost at the time of sale can be added later if you need it.
- **Prepaid orders with no tracking** count as sales once Shopify marks them fulfilled.
- **Orders split into several parcels:** the COD amount is assumed to be the order total (one parcel per order).
- **Downloads in the Shopify admin:** export downloads go through the embedded app's secure fetch. If your browser blocks the download inside the Shopify admin, tell Claude: there's an alternative (opening the export in a new tab).
- **Large periods:** very long periods (e.g. a full year with tens of thousands of orders) are calculated on each page load and may take a few seconds.
