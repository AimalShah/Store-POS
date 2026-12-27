# Store POS repair plan

[Open the interactive sample](shop-review.html). It uses fictional amounts and one till. The proposed sales day runs from midnight to midnight in shop time. The sample assumes a cash refund was actually paid. Existing voids do not establish that fact.

## 1. Reconcile the drawer first

**Confirmed in an isolated database.** Start with Rs 100. Sell Rs 50 and Rs 70 in cash. Void the first sale. The server still expects Rs 220. Returning Rs 50 leaves Rs 170 and creates an apparent Rs 50 shortage. A subsequent Rs 20 sale gets the same invoice as the second sale.

Before changing records, back up the database and test restoration. For each disputed close, compare the physical count slip with the opening float, cash portion of payments, refunds actually paid, withdrawals and deposits. Cross-check deleted transactions against the audit trail. Flag ambiguous matches for manager review. Never deduct every historical void automatically. Do not renumber old bills or overwrite closed sessions.

| Finding | Change |
|---|---|
| Both close dialogs suggest opening float plus variance, typically just the float. A missing or invalid count can become zero on the server. See src/layout/AppShell.tsx:799, src/pages/DrawerView.tsx:85 and server/routes/drawer.js:93. | Start blank. Require an explicit nonnegative, finite amount with valid currency precision. Confirm zero. Show expected, counted and exact, short or extra. Require a reason for differences and record who closed. |
| Direct checkout checks the open drawer. Held order completion can skip the check. The balance update ignores zero affected rows. See server/routes/transactions.js:215,313,354 and server/lib/drawer-balance.js:19. | Use one completion transaction for both paths. Verify the till and open session, reject underpayment or inconsistent breakdowns, and record exactly once. Validate cash tendered minus change against the applied cash amount. |
| Voiding changes status only for cash accounting. Staff can delete a paid sale or change it through the update route without balancing cash. See server/routes/transactions.js:320,367,409. | Restrict hard deletion and edits to unpaid orders. Separate cancellation from money returned. Require refund method, amount, reason and operator. Record cash only in the session that actually pays it out, even the following day. Protect against duplicate submissions. |

Add an append-only movement history with session ID, sale ID where applicable, event ID, staff, time, signed amount in minor units and reason. Record sale, movement, audit event and balance together in one database transaction. For each session, expected cash equals opening float plus applied cash sales and deposits minus cash refunds and withdrawals. Exclude card and mobile amounts. Reconcile the cached balance against the history at close. Start tracking at a verified count before the first new session.

**Release checks** cover cash with change, card, mobile, split payment, held sale with closed drawer, two tills, repeated refund, next-day refund, rejected paid deletion, invalid count, zero and simultaneous close/checkout. Verify the example above expects Rs 170 after a confirmed payout and Rs 220 without one.

## 2. Give each paid order one permanent number

server/routes/transactions.js:111 counts currently paid rows. Voids and deletions shrink that count. SalesView.tsx:328 sorts Invoice by database ID and shows fulfillment under Order. The list API sorts by timestamp alone. The bill and kitchen formatter in electron/thermal.js:115 and src/components/Invoice.tsx keep only the last three digits.

- Allocate a store-wide daily sequence in the payment transaction using the server's shop date. Enforce uniqueness for new allocations. Seed above the highest issued suffix including voids and recoverable deletions. Report legacy duplicates using internal IDs. Preserve the issued reference on reprint.
- Show #001, #002, #003 in numeric order, including refunded entries. Use the same full suffix on Sales, receipts, kitchen tickets, PDF and exports, including #1000. Label fulfillment separately. Keep held orders outside paid counts.
- Give each local day a selectable summary with paid count, cash, card, mobile, refunds and net sales. Use the same inclusive start and exclusive next midnight for list, reports and exports. Record refunds on the payout day. Retain original payment history. A drawer spanning midnight reconciles by session.
- Test a void between sales, held checkout out of creation order, matching timestamps, concurrent tills, midnight rollover, #999 to #1000 and a reprint tomorrow. Compare daily totals with payment and refund events.

## 3. Rewrite the audit view for shop staff

src/pages/AuditLogView.tsx:244 displays only the first 100 characters of one JSON snapshot. Some updates lack the previous values, for example server/routes/inventory.js:284. Drawer routes lack equivalent audit entries.

Show time, person, action, order or item, reason and cash effect. For example, “Sara refunded Rs 400 in cash for order #002. Customer cancelled.” Capture before and after values for future edits. Allow only safe fields in human-readable details. Hide credentials and personal data. For older incomplete records say “Previous price unavailable.” Test old, missing and malformed snapshots, permissions, filters and new drawer events.

## 4. Keep the receipt layout and isolate mixed characters

The thermal labels are English. electron/thermal.js:96,135,322 uses PC437 and box characters. A printer interpreting those bytes in another mode could print Chinese glyphs. This is a hypothesis. The simulated printer tests cannot verify physical output.

1. Record the printer model, self-test code page, paper width and whether the affected job used raw thermal or browser fallback. Compare a reprint with the on-screen invoice. Check saved footer, currency, menu names and logo separately.
2. On the affected device compare the same order with plain English ASCII, hyphen rules and Rs against the current output. Add the logo and extended characters back separately. Preserve spacing, emphasis, item columns and totals.
3. If confirmed, save a printer-specific compatible mode. Use supported raster text for names outside the selected character set. Verify receipts and kitchen tickets at supported 58 and 80 mm widths, after power cycling and on reprint. Require identical numbers, legible text and no clipped totals.

## Verification and rollout

All 41 existing drawer and thermal tests passed in a temporary copy with a Node-compatible SQLite binary. One additional temporary test reproduced the unchanged balance and duplicate invoice. Convert that reproduction into permanent regression tests asserting corrected outcomes. Pilot on one till, compare independent paper counts against every close and reconcile the daily report before wider rollout. Keep the backup and movement history if rollback is needed.
