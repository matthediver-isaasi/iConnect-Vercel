# NMC Online-only invoice country verification

Verified on 2026-12-07. No customer data, settings, schema, provider operations
or deployment were changed.

## Demonstrated cause

Read-only inspection of the documented destination project
`lvmzliemqnieeoruhkik` (`iconn-multi-tenant`, confirmed healthy through Supabase)
established that the reported BNMS member:

- has a linked organisation belonging to the same tenant;
- has no non-empty member `invoice_country`;
- has no direct Organisation Group and the linked organisation has no parent group;
- has a saved organisation country of **Philippines**, under the sole active
  organisation-scoped `org_country` definition, labelled **Country**.

There is no organisation-scoped `country` definition for this tenant. The active
Organisation Group Country definition is `group_country`.

The CRM uses the member's `organization_id` to fetch the organisation and
its `OrganizationPreferenceValue` rows; organisation custom-field rendering
uses saved field IDs. See `MemberDetail.jsx` and `OrganisationDetailView.jsx`.
The report relationship was correct. Its organisation country definition lookup
was not: `NMC_COUNTRY_SOURCES.organization.name` selected `country`, returning no
definition and silently continuing to the absent group. This explains the blank
without requiring any affiliation or customer-data change.

The correction selects the verified `org_country` field in the existing chain.
There is no second resolver, alternate field-name chain, normalization or default.

## Verification

- A synthetic regression through the real loader, endpoint and parsed XLSX failed
  before the correction: `Online-only!G2` was blank instead of `Philippines`.
- After correction, `npm run test:nmc-membership-report` passed all 78 tests.
  This includes loader completeness, endpoint permissions, workbook cells,
  mounted-page behaviour and role visibility.
- Synthetic fixtures cover missing/null/empty/whitespace member values,
  organisation-to-group and group-to-blank fallback, conflicting lower-priority
  values and verbatim selected text. Printed and Class counts worksheets and
  JSON previews remain unchanged; staff remain excluded.
- The corrected full `loadNmcReport` was also run against pinned DEST through a
  SELECT-only database adapter for report date `2026-12-07`. Its in-memory workbook
  was generated and parsed: the reported member's Online-only Invoice country
  cell was the literal string `Philippines`. No workbook containing customer
  data was persisted.

## Source versus rollout

Read-only Vercel alias/deployment metadata and the corresponding public Git source
were inspected:

- `dev.iconn.app` preview served READY deployment
  `dpl_3XUqSAf7RgDzD9XD3RG5rLVYbtmV`, commit
  `7e8cfafe738eb8af1cb21247fc4aa43226ff0bf6`. Its report already had the fallback
  but selected `country`. Its country loader SHA-256 matched the pre-change
  workspace loader: `0a2c0684855789f1aaaacc0daf7b7bc31dd152db08e8da6ce87588a94386c989`.
- `bnms.org.uk` production pointed to deployment
  `dpl_Ahr8Vvdt839vjRvL4a6zyACb1fkc`, commit
  `2966d446b47d1ae1da9559d180dfd97abc1a1af5`. That source predates invoice-country
  fallback and has no `nmcInvoiceCountryLoader.js`.

The live-data workbook check ran current source locally, not an authenticated
hosted endpoint. No signed-in hosted download or signed-in UI was verified.
The local application started on port 5000, but a screenshot of the report route
showed a runtime overlay reporting `Maximum call stack size exceeded`, before
any signed-in report could be inspected. This task changes no client code;
the mounted report tests passed independently. The local visual check is not
claimed as passed.
Deployment configuration and source inspection are not proof of a successful
hosted export. This task neither deployed the correction nor claimed that
production contains it; any release verification is separate.
