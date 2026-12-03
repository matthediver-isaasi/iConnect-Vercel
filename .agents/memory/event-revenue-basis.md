---
name: Event revenue basis
description: Business meaning and historical currency limitations of event revenue reporting.
---

Event revenue means booking value after discounts including unpaid invoices, allocated by event date—not cash received. Vouchers, training funds and account credit settle value rather than discount it again.

**Why:** The user explicitly selected booked value and event-date buckets; payment-based registration reports answer a different question.

**How to apply:** Preserve this distinction when extending measures or comparing reports. Refund-adjusted cash must be a separately named measure.

Legacy simple bookings may lack immutable currency evidence. Current linked ticket/event currency is an explicitly disclosed fallback, not proof of historical currency.

**Why:** Assuming GBP would silently misstate other currencies, while refusing all legacy simple bookings would make this source unusable for otherwise explicitly configured events.

**How to apply:** Prefer persisted financial snapshots; fail explicitly when neither snapshot nor linked configuration supplies currency. Future immutable snapshots should supersede, not silently reinterpret, this fallback.

See [Imported registration evidence](imported-registration-financial-evidence.md)
for the separate rule that admin-import zero defaults do not establish a free
historical purchase.

The Event Registration Report's Ticket Price and Discount column totals must sum the displayed row amounts, counting a group discount once, rather than requiring complete historical gross-price evidence.

**Why:** The owner explicitly wants these column footers to match the row values, including legacy recorded amounts, rather than show “Unavailable.”

**How to apply:** Keep this display-total policy separate from canonical revenue and historical accounting evidence; do not manufacture missing row values.
The Event Registration Report's Total Revenue card is a partial total: it sums every countable booking group and labels the figure "Partial" with per-reason excluded booking counts. It shows "Unavailable" only when no group is countable or the sum overflows. Admin-import £0/£0 groups are their own plain-language exclusion reason ("imported with no recorded price"), distinct from generic missing booking value.

**Why:** Owner wanted a usable revenue figure for events containing imported bookings (e.g. 24 imported £0 bookings hid all revenue).

**How to apply:** Rows, footers and exports still show imported £0 values as "Unavailable"; only the summary card is partial. Keep `hasUnavailableRevenue` meaning "no figure at all".
