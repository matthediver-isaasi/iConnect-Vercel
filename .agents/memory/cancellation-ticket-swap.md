---
name: Cancellation ticket swap
description: Rules for the admin "swap to a different ticket" outcome on cancellation requests.
---
A swap keeps the booking confirmed and only moves ticket_class_id/name. It never runs the cancellation pipeline or any refund, credit note, voucher, training-fund or discount reversal. Counters are not changed, because per-ticket availability comes from confirmed bookings.
**Why:** the task spec defines swapping as an admin override of equal value. Running reversal code would double-credit the member.
**How to apply:** keep the price check to the same base price (minor units, free = 0). Shared-checkout and allocation-backed bookings stay out of scope. The provider invoice only gets an appended line note; when it can't be edited, report "manual note needed" rather than failing the swap.

plpgsql gotcha: `IF to_regclass('x') IS NOT NULL AND EXISTS (SELECT … FROM x)` still fails when x is missing, because the whole expression is planned at once. Nest the IFs instead.
