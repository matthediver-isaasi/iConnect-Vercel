# Optional ticket confirmation explainers

Ticket confirmation is a display-only self-declaration. It is not identity,
date-of-birth or age verification, and does not create eligibility rules or legal
consent receipts.

## Installation prerequisite

`supabase/migrations/202712040001_ticket_confirmation.sql` adds three text columns to
`public.complex_event_ticket_class`. It has **not** been applied to a live
database. Obtain separate owner approval and verify the intended database before
installing this one additive migration. Do not replay historical migrations.
Install it before using complex-event ticket saving with this application
version; older schemas cannot save the new columns. Verify PostgREST schema
reload and the three defaults after installation.

Standard tickets use the same three fields inside `pricing_config.ticket_classes`
and need no database migration:

- `confirmation_explainer`: optional plain text, empty means no prompt.
- `confirmation_positive_label`: defaults to `Confirm`.
- `confirmation_negative_label`: defaults to `Cancel`.

No existing event configuration is changed by this code or by the migration.
Existing complex tickets receive an empty explanation, so ordinary selection is
unchanged. Turning off the prompt clears the explanation.

Both ticket-copy and event-duplicate paths preserve these settings. Complex
event duplication copies ticket row properties; standard duplication copies
pricing JSON while generating new ticket IDs.

Interactive booking and funnel choices ask before committing a new selection.
Declining, Escape and outside dismissal leave committed selections untouched.
Existing server-owned reservations remain restorable without reopening a prompt.
Administrator registration and sales/proposal allocations are not new consent
surfaces and are outside this feature.

## Focused verification

Run the browser fixtures without live APIs:

```sh
npx playwright test --config=tests/ticket-release.task4906.config.mjs
```

Run shared configuration/projection tests and mounted organiser controls:

```sh
node scripts/run-isolated-tests.mjs node --test shared/ticketConfirmation.test.mjs shared/ticketRelease.test.mjs api/_lib/ticketReleasePricing.test.mjs client/src/lib/duplicateTicketClass.test.mjs
node scripts/run-isolated-tests.mjs node --import tsx --test client/src/components/events/TicketConfirmationFields.test.jsx client/src/components/events/TicketReleaseFields.test.jsx
```

The following creates and removes a disposable, socket-only local PostgreSQL
instance. It does not use a configured development or production database:

```sh
node scripts/run-isolated-tests.mjs --allow-local-postgres node --test shared/ticketConfirmation.postgres.test.mjs
```
