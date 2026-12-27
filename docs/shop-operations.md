# Drawer and sales update

## Try the demo

This workspace has a separate demo database under `.demo/POS/server/databases/`. Run `npm run demo` and select **Demo Manager** with PIN **1234**. Look for **DEMO · Market Kitchen**. The demo uses port 8012 and a separate Electron profile. On a fresh checkout, run `npm run seed:demo` once before launching. The seed command refuses to replace the database. Both commands use the project's native runtime switch, so close any development instance first.

The sample covers seven days. Pick **Sales → Last 7 days** and select a day. The newest drawer begins with Rs 1,000, receives Rs 2,250 in cash and pays a Rs 400 refund. Expected cash is Rs 2,850. The Rs 950 card order is excluded. The two most recent closed sessions have a shortage and an overage for practice.

## First upgrade

Before changing a shop installation, close the till, count the drawer and make a separate backup. Keep the original app version available. The first launch with an existing database creates an additional SQLite backup alongside it named `pos-v3.sqlite.before-ledger-<timestamp>.sqlite`. Startup checks database integrity on that snapshot before applying the new tables. If the backup fails, resolve the disk or permissions problem before reopening.

An open drawer carried over from the old version starts its history with the previous running balance. Recount and close it with a note before starting a new session. No historical sale is renumbered. Duplicate references have a record ID in Sales. A historical void alone cannot establish that cash was returned.

For recovery, stop every register using the file. Keep the current database and its matching WAL and SHM files together in a separate directory. Restore a verified snapshot to an empty database directory under the original filename, then check the last invoices and drawer count before taking orders. The snapshot predates all later sales. Reconcile those separately before resuming.

## Operating the till

- Open a drawer for the correct till. Record the physical opening float.
- Use **Drawer → View Report** to see cash movements. Managers can record deposits and withdrawals with reasons. Record safe transfers and any physical cash used for expenses here once.
- In **Sales**, open the order's actions and choose **Refund or cancel**. A full refund uses the original payment split. Return only the cash portion from the displayed till. Process card and mobile refunds through the original provider. The app records the refund and does not transfer funds electronically.
- Cancellation records no payout and leaves expected cash unchanged. If a recorded payment was never received, investigate and document the count difference. Avoid recording fictional withdrawals to force a match.
- Refunds reduce net sales on the payout day. A same-day refund appears on the original order in Sales. Exports retain both signed entries. Sum the **net** column for sales, since held and cancelled rows keep their original face value.
- Count all physical cash before closing. A zero count needs confirmation and any difference needs a reason. Review unexpected differences against the activity history and cash slips.
- **Printers** has independent English compatibility settings for the receipt and kitchen printers. Print a test order and reprint it after a power cycle. Check the order number, lines, logo, amounts and change. Unsupported characters can trigger the formatted receipt fallback. Check kitchen output separately.
