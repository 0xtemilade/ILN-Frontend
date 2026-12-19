# Due date convention

A due date chosen as `YYYY-MM-DD` means **23:59:59 UTC on that date** (#1496).

- **Submission:** `toUnixTimestamp` in `src/utils/dates.ts` builds the value with `Date.UTC`,
  so every timezone produces the same on-chain `due_date`.
- **Minimum date:** tomorrow by the UTC calendar.
- **Display:** `formatDueDate` shows the UTC calendar date with a `UTC` label, in the app and
  in reminder emails.
- **Countdowns:** measured against the latest ledger close time, falling back to the device
  clock if RPC is unavailable.

## Existing invoices (display only)

Invoices submitted before this change stored midnight in the submitter's local timezone.
Their on-chain `due_date` is unchanged, so default and expiry happen at the same instant as
before. Only the label differs: it is now the UTC date of that instant, which for submitters
east of UTC is one day before the date they picked.
