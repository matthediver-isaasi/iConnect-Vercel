- **Help Centre database:** migrations `supabase/migrations/202802110001_help_tables_server_only.sql` (SHA-256 `452894524f327e15c3ec2500d6503d35d57190625e7629439ed40b714a37148a`) and `202802110002_help_centre.sql` (SHA-256 `f414d9aa4dbc0348c04e0cf4405f9882e7475117ed1faed89113a3a8f73eb609`) were owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2027-01-01 as managed `20270101171829` (`help_tables_server_only`) and `20270101171832` (`help_centre`). **Do not replay.** Not installed on the legacy preview database. Help content is platform-wide and server-only: read through `/api/help/*`, written through `/api/platform/help-articles`, never the entity API or `scripts/seed-help-articles.mjs`. Guide text format is `shared/helpContent.js`.

- **Ask assistant for new workspaces:** only workspaces with `onboarding_data.getting_started` (never GFI, BNMS or GSF, owner instruction) get date-aware mixed-source answers (`api/_lib/memberAiDiscovery.js`) and the welcome cards (`memberAiSuggestions.js`, served by `/api/member-ai/config?view=suggestions`). Industry questions are the `ask_suggestion` library type, copied to `tenant.settings.ask_suggestions` and cleared with sample data; without any, general questions backed by visible content are shown.

- **AI assistant indexing:** queued content is shared fairly between workspaces (`processDueMemberContentReindexJobs`), and `/api/cron/index-new-workspaces` (every 5 minutes) indexes self-serve workspaces created in the last 30 days; setup also calls it for one workspace as soon as its sample copy completes (`workspaceIndexingRequest.js`). Oversized or unreadable resource PDFs are left out and the resource is still indexed.

- **Standard tours (rebuild stage 1):** iConnect-owned definitions in `shared/standardTours.js` (targets are `data-tour` attributes, checked by `api/_lib/standardTours.test.mjs`), served by `/api/tenant/tours` only to workspaces with `onboarding_data.getting_started`; do not turn them on for GFI, BNMS or GSF. Migration `supabase/migrations/202802100002_tour_progress.sql` (SHA-256 `088cedddab2294291b5708834f2d1c384526a7ce1298f4bc6ce5d751977cd126`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2027-01-01 as managed `20270101113011` (`tour_progress`). **Do not replay.** The older editor and `PageTour` are unchanged. Stage 2 added administrator page tours (`admin`, `waitFor`, opened with `?tour=` from the Getting started "Show me" links). Stage 3 added member tours (dashboard, events, my tickets, directory, profile) and hides the older Page Tour button where `/api/tenant/tours` says `guided`. Stage 4 removed the older tour editor (`/TourManagement`) from new workspaces: no default menu link (members stay excluded from `page_admin_TourManagement`), hidden from saved menus and page pickers, and the address redirects (`useGuidedWorkspace`). Established workspaces keep it; retiring it is undecided.

- **Page tour tables are server-only:** migration `supabase/migrations/202802100001_tour_tables_server_only.sql` (SHA-256 `1baf925f449339032e662079b0ac1ab53ebae51315c61ed0e62236ffa295770e`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2027-01-01 as managed `20270101111721` (`tour_tables_server_only`). **Do not replay.** The legacy preview database is not covered. Tour changes need the team or the `system.tours` permission (`api/_lib/tourAccess.js`).

- **Deleting a workspace with CPD records:** migration `supabase/migrations/202802090001_tenant_delete_cpd_records.sql` (SHA-256 `c1fe0a5d391fdce09fc056da08ee979dd6275c375a07743f5ea264a380c793cc`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-31 as managed `20261231100442` (`tenant_delete_cpd_records`). **Do not replay.**

- **Portal menu layout for new workspaces:** `shared/defaultPortalMenu.js`; group feature ids start `nav.v2.`, which is what switches on the Member/Admin switch, subheadings and page finder (`client/src/lib/portalNav.js`). Subheadings come from that file by group and page, not the database. Existing menus without the marker are unchanged; do not convert GFI, BNMS or GSF (owner instruction).

- **Aire app demonstration in new workspaces:** `api/_lib/libraryDemoConference.js` (both library and built-in pack seeding) registers the owner and three sample people on an upcoming conference, links a self-join delegate group and writes two chats with the owner; only for plans with conferences and groups. All of it is removed with sample content, except where someone has since added to it (for example a chat reply).

- **Carousel snapshot and Organisation Directory Name:** migration `supabase/migrations/202802070001_carousel_snapshot_directory_name.sql` is **not installed**: apply on DEST only after the release that lets `organizationCarouselSnapshot.js` accept `directory_name` (older code rejects the extra column), with owner approval. Any new column the carousel selects must be added to that adapter and to the snapshot function.

- **Payment records needing attention:** `/admin/payment-attention` and a daily counts-only email (`/api/cron/payment-attention-digest`); known human-action cases are counted as `review`, not run failures (`api/_lib/reconciliationReview.js`, see `guides/better-stack-cron-heartbeats.md`). Migration `supabase/migrations/202802030001_restart_superseded_term_expiry.sql` (lets a paid restart of a cancelled Direct Debit or card plan complete) is **not installed**: apply once on DEST after owner approval and a rolled-back rehearsal; the next GoCardless run then completes the waiting membership.

- **Never select team administrators by membership `role` alone:** on 2026-12-30 BNMS had 722 imported member links with `role='owner'`, `membership_type='member'`, which the /admin sign-in rule (`api/_lib/adminWorkspaces.js`) accepts as administrators. Unresolved; data not changed.

- **Event funnel invoicing unblock:** async Stripe capture now records the charge, invoices are not started without time to finish, and only provably unsent writes are released. Admins see unbilled checkout orders on the Event Registration Report. Migration `supabase/migrations/202802020001_event_funnel_invoice_unblock.sql` (SHA-256 `b40ff156007ab4647ae357e9f465ad6be5fa9a40c0dee60094a1aeaba7743dc2`) is **not installed**: apply once on DEST with owner approval and a rolled-back rehearsal. Its `event_funnel_invoice_reopen` and `event_funnel_invoice_add_charge_evidence` functions are operator-only; use them only for an owner-approved list after checking Xero (and Stripe for card orders), and never for cancelled orders.

- **New workspace portal menu:** platform-owned in `shared/defaultPortalMenu.js`, never copied from an organisation (the GFI snapshot and its reseed button are removed). Every administrator link there is also excluded from the default Member role, so give each new admin link its own permission. Existing workspaces are not changed.

- **Industry Content Library (stage 1):** Provisioning tab of `/platform/admin`; content types are defined once in `shared/industryContent.js`, server in `api/_lib/industryLibrary.js`. Master content only, never the entity API; the `industry` table is also the setup wizard's organisation-type list (built-in list until installed). Migration `supabase/migrations/202801310001_industry_content_library.sql` (SHA-256 `c7fdb955f61e7d89cc1b96632baae7374eab01e4567ebeca5c6fa42ed75c0081`) was owner-requested, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-30 as managed `20261230093821` (`industry_content_library`). **Do not replay.** Not installed on the legacy preview database. Tests: `api/_lib/industryLibrary*.test.mjs` (the Postgres one needs `--allow-local-postgres`).
- **Industry Content Library AI generation (stage 4):** story profile plus batched, browser-driven runs (`api/_lib/industryGeneration.js`); prompts and checks are built from the type registry, so new types need no generation code. Migration `supabase/migrations/202802010001_industry_content_generation.sql` (SHA-256 `e555c0aaa6548229879f56b797cd38823fb90bb819a26c151df2b931c0dcacfc`) was installed with it on DEST on 2026-12-30 as managed `20261230093823` (`industry_content_generation`). **Do not replay.** It also makes `ai_usage_event.tenant_id` nullable for platform usage. Text model and image model are set in `api/_lib/industryAi.js`; live provider output has not been verified. People's appearance (`libraryOnly` fields) is assigned in code (`api/_lib/industryPeople.js`), drives the photo prompt and is never copied to a workspace; photos already copied into workspaces do not change.
- **Provisioning from the library (stage 3):** setup copies the chosen industry's active items into a new workspace as a resumable job (`api/_lib/libraryProvisioner.js`, records built in `libraryPlan.js`; driven by the setup screen and `/api/cron/provision-sample-content`). Fallback order: chosen industry, then `general_membership`, then `other`, then the built-in persona packs; the packs are also used until the library, sample register and job tables all exist. Record ids are derived from workspace plus source (never random), web pages arrive as drafts, and every new seeded table needs a removal rule (`SAMPLE_TYPES` in `sampleContent.js`). Platform preview and test run: **Preview and test** on an industry. Migration `supabase/migrations/202802040001_sample_provision_job.sql` (SHA-256 `959b77fb719de695f0c454d7ff91310fe0b2bbb81b965bcc0c4b64b4def4ad80`) and `20261230_sample_register.sql` (SHA-256 `4e716b452bca9a3ff79657c77f00b4476113c2233366944aa7bd5700b80686fe`) were owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-30 as managed `20261230094010` (`sample_provision_job`) and `20261230094008` (`sample_register`, which listed 240 existing sample records in 4 workspaces). **Do not replay.** Tests: `npm run test:library-provisioning` (in-memory database; not yet run against a real one).
- **Library events, learning and community (stage 5):** records are built in `api/_lib/libraryPlanModules.js`. Rows that make up one conference, course or group are declared in `SAMPLE_PARTS` (`sampleReferences.js`): an added or edited part keeps the whole thing. Exhibitors are sponsors in an "Exhibitors" category and learning pathways are course prerequisites (neither has its own feature). Simulated history never calls a meeting provider, clears queued CPD awards and never writes the permanent CPD points ledger. Migration `supabase/migrations/202802050001_sample_content_modules.sql` (SHA-256 `548c0a87e9ef41cd9eb5ba6d22701a8ef1fadda1d595a47c330a21a434593dbd`) was owner-approved, rehearsed (rolled back) and installed on shared DEST on 2026-12-30 as managed `20261230094013` (`sample_content_modules`). **Do not replay.**
- **Library module types (stage 6):** types in `shared/industryModules.js`, records in `api/_lib/libraryModulePlan.js`, removal rules in `api/_lib/sampleModules.js` (a record is kept whole when it has unseeded or edited child rows). Everything is inert: workflows off, campaigns draft or a counted past send, surveys draft, opportunities in Silent mode. **Left out on purpose** because their records cannot be removed safely: award judging competitions, published surveys and survey responses, custom record types and records (recognition awards, draft surveys and nomination forms stand in). Sales and project boards need the workspace owner's sign-in identity.

- **Public buckets are written only by the server:** upload browser images with `uploadPublicImage` (`client/src/lib/tenantUpload.js`), never `supabase.storage` with the anon key. Migration `202801290001_public_assets_no_anonymous_writes.sql` (SHA-256 `cd0b36b09b2e08fa3aad1edf1e689891085b8d6827115aa0f5ecd434abc74bdc`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-29 as managed `20261229120727` (`public_assets_no_anonymous_writes`). **Do not replay.** `202801290002_image_buckets_no_anonymous_uploads.sql` (`images`, `member-photos`) is **not installed**: apply only after the app using server-issued links is published, with owner approval. The legacy preview database was not checked. `202801290003_public_buckets_no_anonymous_listing.sql` (SHA-256 `978b8a6e4777f67e2b0346d4460ca7081ebbcd8deb0367bf372dd64028658690`) was owner-approved, rehearsed (rolled back) and installed on shared DEST on 2026-12-29 as managed `20261229121522` (`public_buckets_no_anonymous_listing`): browser keys can no longer list `public-assets` or `images`; public addresses still work. **Do not replay.**

- **Private uploads are server-only:** browser keys have no access to the `private-uploads` bucket; read and write through the server or the signed links it issues, and never add browser-role policies. Migration `202801280001_private_uploads_service_only.sql` (SHA-256 `76155074737e9d1fb86361773d52c3549eb19c63169bbfc406f71870e094c690`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-29 as managed `20261229115639` (`private_uploads_service_only`). **Do not replay.** The legacy preview database was not checked.

- **Platform support (workspace administrators to isaasi):** `/admin/support` and the Support tab in `/platform/admin` (`api/_lib/platformSupport.js`; own tables `platform_support_ticket`/`_reply` and private bucket `platform-support`, never the entity API; separate from member `/support`). Migration `202801270001_platform_support.sql` (SHA-256 `f7ec1bcc30f30e707fece9bb2ff3c44cd3ca341e14681939dfa5b34420bd7b45`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-29 as managed `20261229114617` (`platform_support`). **Do not replay.** Not installed on the legacy database this workspace preview uses; the screens need publishing. `/admin/help` is the portal Help Center inside the admin frame.

- **Case study video side and order:** platform admin orders stories by drag (`case_study_reorder`); the public list shows every published story in full in that order, and `featured` is unused (column kept). Migration `supabase/migrations/202802060001_case_study_video_side_order.sql` (SHA-256 `705698622d89e1b4a79430469bc2f08ba6a57f14f558a1b03811fe2782567085`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-30 as managed `20261230084921` (`case_study_video_side_order`). **Do not replay.** The new screens need publishing.

- **Case studies:** `/iconnect/case-studies[/slug]`, managed in `/platform/admin` (`api/_lib/caseStudies.js`, `shared/caseStudies.js`); demo CTA is `/iconnect/book-demo` (stored with Signature enquiries, `CS-`). Migration `202801240001_case_studies.sql` (SHA-256 `1d2cc9124be03b2815f8a19057c23fa3391f3ad7faa28e2996dd2d7de7d3f0d5`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-28 as managed `20261228191125` (`case_studies`), publishing the GFI story. **Do not replay.**

- **iConnect Aire support page:** `/aire/support` on isaasi.co.uk and iconn.app is the App Store / Google Play support address (`shared/aireSupport.js`); keep it public and free of workspace lookups. Requests are only emailed to `hello@isaasi.co.uk` (nothing stored). Its privacy policy and terms are `/aire/privacy` and `/aire/terms` (`shared/aireLegal.js`), drafted for owner review from server behaviour; update them when the app collects anything new. App forum posts, connection messages and event chat are screened server-side (`api/_lib/contentModeration.js`) and can be reported (`api/_lib/contentReports.js`); the web forum's own check is still browser-only.

- **isaasi.co.uk analytics:** its GA4 ID is the platform setting `sales_analytics` (Platform Admin → Platform Defaults; `api/_lib/salesConsent.js`), loaded only after cookie consent. No workspace may resolve on that host (`api/_lib/tenantResolver.js`), so no workspace's GA4 can appear there.

- **isaasi.co.uk:** serves the same sales pages under its own address (`shared/salesHosts.js`); it is the canonical address, and `/admin`, `/signup-verify` and login forward to iconn.app. The signup form lives there: live `/signup` and `/register` on any other host (tenant domains included) redirect to it (`signupRedirect` in `shared/platformHost.js`, used by `middleware.js` and the app router); test copies serve it locally, and a signup begun on isaasi.co.uk counts as production iconn.app. It is not a tenant domain: never set it on the isaasi tenant. Needs a production release, the domain added in Vercel and DNS at UKFast (MX/TXT untouched).

- **One header under `/iconnect`:** every page there uses the black `components/landing/SiteHeader.jsx` (owner instruction). Pages: `/yourmembership-alternative` (wording `shared/ymMigration.js`; demo requests are stored with Signature enquiries, reference `YM-`; no Sage, PayPal, mentoring or grant claims as none exist), sales (its Platform cards are `FUNCTIONS` in `shared/salesSite.js`, one per sellable feature; `/platform` shows them on their own page), `/pricing`, `/solutions` (hard-coded; its enquiry buttons open the Signature form), `/signature`, `/launch-workshop`. Header menu and footer quick links are the one `NAV` list in `SiteHeader.jsx`, and every sales page there ends with `SalesFooter.jsx`.

- **No organisation's branding as a default:** unset colours follow the workspace's main colour (`client/src/lib/brandAccent.js`; `brandAccent.test.mjs` in the `test` suite fails on Graduate Futures' colours in shared screens). New workspaces get the neutral public menu (`api/_lib/defaultPublicNavigation.js`).

- **Never "tenant" in client-facing text:** say "workspace" (or "organisation") on portal screens, `/admin`, setup wizard, server messages and emails; `/platform` may say "Tenant". `scripts/adminWording.test.mjs` (in the `test` suite) enforces it. Database functions keep their "tenant" messages: the server rewords failed database responses (`api/_lib/workspaceWording.js`), so import `createClient` from `api/_lib/supabaseClient.js`, never the package (`/platform` excepted). Database error text stored in a column must be reworded where it is read.

- **iConnect company footer:** `components/landing/PlatformFooterDetails.jsx` (isaasi details) shows on every `/admin` page and `/iconnect` only. Never add it to tenant portals or websites (owner instruction).

- **Signature offering (renamed from Bespoke; code and tables keep the old name):** enquiry-only fourth card on `/iconnect` (form at `/iconnect/signature`), edited on the Packages tab (`api/_lib/bespoke.js`, `shared/bespoke.js`). Never a plan, checkout or subscription. Enquiry emails use the Workshop settings notification list. Migration `202801230001_bespoke_offering.sql` (SHA-256 `4bb303c63cb7ab7f14d74e7bfd6fe4e6d53428a73000e8ac1ca731241103784c`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-28 as managed `20261228112944` (`bespoke_offering`), then published with owner approval. **Do not replay.**

- **Plans on sale:** `plan.is_offered` (switch per plan on the Packages tab) hides a level from pricing, signup and upgrades; organisations on it keep it. Core was taken off sale on live data on 2026-12-28 at the owner's request.

- **Enquiry contact address** is `hello@isaasi.co.uk` (`ENQUIRY_EMAIL` in `shared/salesSite.js`, plus the Workshop settings contact and notification list). Migration `202801260001_contact_email_isaasi.sql` (SHA-256 `f421e73403f82893a11abd845d227cd49d93839d11cc01f81011a6eafd3f11a6`) was rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-29 as managed `20261229111628` (`contact_email_isaasi`) under the approved task. **Do not replay.**

- **Launch Discovery Workshop:** public booking at `/iconnect/launch-workshop` (iconn.app and test hosts), managed under Packages → Launch Partnership in `/platform/admin` (`api/_lib/launchWorkshop.js`, `shared/launchWorkshop.js`). Enquiry and scheduling only: never charge or invoice. Availability entries are events with a start and finish (`202801220001_launch_workshop_multi_day.sql`, SHA-256 `6d668e8dd18ede48084ae99dc327b2ff19f77d641c77e094ca956e1cf080f42d`, owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-28 as managed `20261228091235` (`launch_workshop_multi_day`). **Do not replay.**) Self-serve workspaces (`onboarding_data.getting_started`) book it from `/admin/plan-usage`; a workspace's booking is matched by any team member's email (no tenant column), and one open or completed request per email is allowed. Migration `202801210001_launch_workshops.sql` (SHA-256 `6b5f3bb209b5a5a704eec621726de23415e9cbfe594faea028f75e7709bb7300`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-28 as managed `20261228075259` (`launch_workshops`). **Do not replay.** Test: `launchWorkshop.postgres.test.mjs` with `--allow-local-postgres`.

- **Contract reminder and timeout crons are not scheduled:** `api/cron/send-contract-reminders.js` and `send-contract-timeout-notifications.js` are absent from `vercel.json` and have no run history. Do not switch them on without checking the backlog with the owner (GSF has hundreds awaiting signature). `/admin/scheduled-tasks` shows run history only.

- **Email logs are per sending domain:** `/admin/email-logs` reads the provider's domain-wide log, so it must only ever read a workspace's own verified domain (`api/_lib/ownSendingDomain.js`); never fall back to the shared `mail.iconn.app`, which carries every organisation's mail.

- **Zoho is being retired (owner decision, 2026-12-27):** do not build on it. `/admin/integrations` shows its card only to workspaces that already have it. Removal is not done: GSF still has Zoho CRM sync configured, so check with the owner before removing or disabling anything.

- **Team members:** `/admin/team` roles (Owner/Admin; Billing and Viewer are no longer granted, as they were never properly restricted) govern `/admin` only. Adding someone also links their member record by email, or creates one in the primary organisation with a chosen portal (RBAC) role, default Super Admin (`api/_lib/teamPortalMember.js`). Removing them from the team keeps the record and its role.

- **Admin frame:** every `/admin` page except login and the setup wizard renders inside `components/admin/AdminShell.jsx` (header, left menu from `adminSections.js`, scrolling content). Pages draw no header back link or log-out of their own; add new pages to `adminRoutes()` and `ADMIN_SECTIONS`. Several pages still use the old navy style.

- **Custom web domains:** Bare domains are registered with `www.` too (`webHosts`), and both must work. Vercel `verified` only proves ownership. `api/_lib/domainDnsStatus.js` also reads the DNS config, fails closed, and supplies the per-domain records both domain screens show.

- **Setup steps not needed:** connection steps can be marked Not needed (`tenant.settings.setup_not_needed`, defaulting to the wizard answer; rules in `shared/setupSteps.js`) and then leave the count.

- **Portal setup banner:** `SetupProgressBanner` shows administrators (tenant-user link), in the portal and at the top of every `/admin` page (`AdminShell`), the `/admin` step count until every step is done; only tenants with `onboarding_data.getting_started`, and not those with the guided workspace.

- **Never name the email provider to tenants:** no "Mailgun" in tenant-visible wording; pass server or stored messages through `withoutProviderName` (`shared/emailProviderWording.js`; the toaster already does, sonner does not). DNS record values (mailgun.org) must stay, tenants have to copy them. `/admin/*` pages being restyled use `components/admin/AdminPageShell.jsx`.

- **Admin home (`/admin/dashboard`):** iConnect light theme (`ICONNECT_BRAND`), grouped compact cards; individual `/admin/*` pages still use the old navy style. There is no `/admin/billing` route (billing is in Plan & usage). Portal pages must be opened with `openWorkspace({ landing })`, since on iconn.app they fall to the sales page.

- **Signup stays on its environment:** verification emails, portal redirects and the Admin Dashboard link take `dev.iconn.app` (and other test copies) from the request via `shared/platformHost.js`, not `APP_URL`/`APP_DOMAIN`. Cron emails (trial reminders) and password resets are not covered.

- **Duplicate session cookies:** a browser can send a host-only `iconnect.sid` beside the `.iconn.app` one; `getSession` uses the first live one and logout clears both. Always pass `{ req }` to `createSession`, or the cookie is host-only.

- **Admin login and signup passwords:** signup stores the password per organisation (`tenant_membership_credentials`), so `/api/auth/tenant-identity-login` without a tenant also tries those, granting only the matching organisations. `APP_URL` is `https://dev.iconn.app` while new portals are `<slug>.iconn.app`, which the production branch serves: until it is released, a test signup finishes on older live code.

- **Launch Partnership on the sales page:** shown (section, nav link, card blocks, details, FAQs; `client/src/components/landing/Partnership.jsx`, wording in `shared/salesSite.js`) only when the public feed has a published package; otherwise the page keeps the three-step section. The section also has its own page, `/iconnect/launch-partnership`. When Signature is published, the card beside Self-service there is the Signature plan card (owner instruction), with a small link to the Launch packages. The workshop button opens `/iconnect/launch-workshop`. `/signup` shows only the workshop link, which opens in a new tab so the form is kept. In-app touchpoints are not built.

- **Launch Partnership wording is per plan:** offering name, descriptions, services and workshop name, description and delivery options live on `launch_partnership_package`; the shared row is only the on/off switch (its old columns are unused). Site-wide mentions use the lowest published plan's wording and the services common to all published plans. Migration `202801250001_launch_partnership_per_plan.sql` (SHA-256 `981d3b1239a05f3adf1202ccca1416ef8852e22c382b231c63524bf5342b3502`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-29 as managed `20261229110704` (`launch_partnership_per_plan`). **Do not replay.** The released app uses the old shared columns until the next release.

- **Workshop terms per plan:** `launch_partnership_package.workshop_terms`, blank meaning the general terms in Workshop settings; the booking page asks for a plan (preselected by `?plan=`) only when a published plan has its own, and records it as the request's `plan_code`. Migration `202801260001_launch_partnership_workshop_terms.sql` (SHA-256 `8f80b1b84c24cb0c7af222d8e52b7cfc70b6529669b7dfa4f76e6a1fba10a3a9`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-29 as managed `20261229111441` (`launch_partnership_workshop_terms`). **Do not replay.**

- **Portal menu page picker:** `/PortalMenuManagement` offers only pages the plan includes (`client/src/lib/portalMenuPlan.js`, same answer as `usePackageAccess`, so unrestricted organisations see all), grouped by feature; existing links outside the plan are badged, never deleted. Organisation-built CMS pages are always offered. Do not add pages that need a record id or slug to `builtInPages`.

- **Workshop dates per plan:** each plan has its own availability calendar (`launch_workshop_date.plan_code`; `''` is the shared one, used only while no plan is published). The standard booking page uses Workshop settings' plan (`default_plan_code`). Calendars may overlap and requests close no dates; capacity and hold settings are unused (owner: lead generation, handled by hand). Migration `202801300001_launch_workshop_plan_dates.sql` (SHA-256 `65b3ea5b53092063e67984061042eca0565a6d5dcf240d6cf5760710b89caf8e`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-29 as managed `20261229124739` (`launch_workshop_plan_dates`). **Do not replay.**

- **Launch Partnership:** a paid implementation offer alongside the plans, set up on the Packages tab (`client/src/pages/platform/LaunchPartnershipPanel.jsx`; rules in `shared/launchPartnership.js`; published packages in `launchPartnership` on `/api/public/package-levels`). Information only: never invoice or charge it, and it takes no annual discount. Migration `202801200001_launch_partnership.sql` (SHA-256 `ac8cec4d350e8055eccf7f2f1aac9574eafc4c8c94d2a07102fccce2612031cb`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-27 as managed `20261227120703` (`launch_partnership`). **Do not replay.** Offering off and all packages draft at install.

- **Sales page (iconn.app front page):** `client/src/pages/admin/SaasLanding.jsx` with `client/src/components/landing/`; wording in `shared/salesSite.js` (also sent to search engines by `api/_lib/salesPrerender.js`); prices, allowances, trial terms and features come from `/api/public/package-levels`. The hero is a Mux video (public playback ID in `SaasLanding.jsx`); the Platform card pictures are illustrative HTML pending real screenshots. No unconfirmed app, testimonial or policy claims; the privacy policy is `client/src/pages/SalesPrivacy.jsx` at `/iconnect/privacy` (keep it true to what the sales site collects and loads); there is no Terms page. Preview it at `/iconnect` in the workspace preview or on dev.iconn.app; old `/saas` links redirect there.

- **Organisation details:** `/admin/organisation-details` saves legal name, address, company and VAT numbers in `tenant.settings.business_details` (`shared/organisationDetails.js`); sales quote PDFs print them, plan checkout uses name and address for a new Stripe customer, and the Getting started list asks for them. No database change. Country defaults to United Kingdom, where administrators can search by postcode (POST on the same endpoint, platform `IDEAL_POSTCODES_API_KEY`, no tenant integration needed; the key is not set in the workspace).

- **Self-serve signup page:** `/signup` shows the form and a trial panel, with no plan cards, prices or comparison (owner instruction); trial details and limits come from `/api/public/package-levels`, and no plan is chosen there. It has the sales pages' header and footer (`components/landing/SalesFooter.jsx`). Reserved workspace addresses are in `shared/reservedSlugs.js`.

- **Setup wizard layout:** each `/admin/onboarding` step is a component in `client/src/components/onboarding/` built on `StepLayout` (heading, choices, summary panel); platform colours and logo come from `client/src/lib/iconnectBrand.js`. Organisation types are `ONBOARDING_PERSONAS` in `shared/onboardingOptions.js` (they only choose sample content, `api/_lib/personaSeedPacks.js`).

- **Setup wizard priorities:** step 2 of `/admin/onboarding` asks for up to three things to try first (`ONBOARDING_PRIORITIES` in `shared/onboardingOptions.js`, filtered by the package); they head the dashboard Getting started list. Entries made with `extra` appear only after "Explore everything else". An item with a `table` is ticked once the tenant has a row there; without one it is an uncounted shortcut.

- **Public database functions closed:** migration `202801190002_close_public_functions.sql` (SHA-256 `852b54709352e1c9b12b83077c9b0a7ef031b00970c3df76ce24695482b2c7ca`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-27 as managed `20261227082721` (`close_public_functions`). **Do not replay.** The anon key is public in the web bundle, so every new `SECURITY DEFINER` function must `REVOKE ALL ... FROM PUBLIC, anon, authenticated` and grant only `service_role`. Bulk duplicate-member removal is withdrawn (the function worked across tenants); `/api/admin/members/dedupe` is admin-only, tenant-scoped, read-only.

- **Deleting a workspace with sent campaigns:** migration `supabase/migrations/202802080001_tenant_delete_sent_campaigns.sql` (SHA-256 `eb2d161196c0c659dc14fcff822285405c4fe77e7754d1a877a7dd6321855b75`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-30 as managed `20261230164821` (`tenant_delete_sent_campaigns`). **Do not replay.** A new trigger that blocks DELETE needs the same `app.deleting_tenant` exception, or workspaces holding its rows cannot be deleted.

- **Safe tenant deletion:** platform delete is lock → cancel payments → delete (`api/_routes/platform/tenants/delete.js`, `api/_lib/tenantDeletionPayments.js`). Only payment ids recorded on the tenant are cancelled; a new table that stores provider subscriptions, mandates or checkouts must be added there. Migration `202801190001_safe_tenant_deletion.sql` (SHA-256 `d1214d3a2776869b62a41cb9173f756a8f7c07affeb9b1da10169fb10a93febd`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-27 as managed `20261227082306` (`safe_tenant_deletion`). **Do not replay.** It also drops an old anon-callable `platform_delete_tenant(text)` and revokes public execute on the role-trigger switches. Tables whose triggers forbid DELETE make the whole deletion roll back by design.

- **Free trial limits:** billed organisations that have not yet paid are capped on email (total recipients for the trial) and storage (`api/_lib/trialLimits.js`; defaults 500 and 500 MB, owner-editable under Billing and trials). Limits lift only when money is taken (`tenant_billing.paid_at`), so the platform Stripe webhook also needs `invoice.paid`. Migration `202801180002_trial_limits.sql` (SHA-256 `cecccd44d9f0d9a2f53afb9857d0062eda5657e26b70aa3167f6508fbad8c4ee`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-27 as managed `20261227075731` (`trial_limits`). **Do not replay.** New platform Mailgun send paths must call `claimTrialEmails` and pass a tenant id.
- **Package billing and trials (Stage 6):** migration `202801180001_package_billing.sql` (SHA-256 `e9550e05b831d3263e61207698491d0caf2dea36324de272899515ff1d043467`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-24 as managed `20261224162206` (`package_billing`). **Do not replay.** Installed with billing off and no billed tenants. Billing is off until the owner enables it on the Packages tab, which needs `PLATFORM_STRIPE_SECRET_KEY` and `PLATFORM_STRIPE_PLAN_WEBHOOK_SECRET` (the platform's own Stripe; test keys first) on the deployment. Only organisations with a `tenant_billing` row are billed: their level is enforced even with package blocking off, and they are paused (writes refused, data kept) without a trial or paid subscription (`api/_lib/billing.js`, `packageGate.js`). Stripe is the authority: `syncSubscription` re-reads it, and `tenant.plan_code` changes only once paid. Stripe prices are created on demand from `plan.monthly_price_minor`. Full-access tenants are never billed. Webhook `/api/webhooks/stripe-plan` needs checkout.session.completed and customer.subscription.created/updated/deleted. With billing off, the Stage 5 request-and-approve flow applies; with it on, payment unlocks the level.

- **Package signup (Stage 5):** signup and `/admin/plan-usage` record a requested level in `tenant.settings.package_request` (`api/_lib/packageRequest.js`); it changes no access until the platform owner approves it on the Packages tab. New signups stay on `free` until then. No prices are shown (billing is Stage 6). The setup wizard offers only what the package includes (`shared/onboardingOptions.js`). No database change; needs publishing. The development database has no package tables, so `/api/public/package-levels` returns 500 there and signup shows no levels.

- **Event Funnels package feature (27, Pro, needs Standard Events):** existing orders are never blocked; new funnel setup, journeys and purchases are. The public entry check answers "no funnel" instead of refusing. Published funnels are also enforced by the database booking guard, so `event_funnel_package_available` (SQL) mirrors `api/_lib/packageGate.js`; change both together. Unlisted funnel events stay unlisted. Migration `202802040001_event_funnels_package_feature.sql` (SHA-256 `e9220d1946a2a684cd30af654da3f36c756dcee1f14385e1db70d570b7b04fe0`) was owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-30 as managed `20261230081403` (`event_funnels_package_feature`). **Do not replay.** Do not save the Pro level on the Packages tab until the matching code is published.

- **Role screen (package Stage 4):** the Access Control section of `/RoleManagement` groups permissions by package feature with Use / Manage switches (`client/src/lib/roleFeatureGroups.js`; `USE_PERMISSIONS` in `shared/featureCatalogue.js` decides Use vs Manage). It only changes layout: stored `excluded_features` and the permission tree are unchanged. A new member-facing permission must be added to `USE_PERMISSIONS`. Comparison evidence: `docs/package-features/stage-4-access-comparison.md`.

- **Tenant packages (Stage 2, `202801160001_tenant_packages.sql`):** owner-approved, rehearsed (rolled back) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-24 as `tenant_packages` (SHA-256 `a5a028bdf905411315eefac7bf75d2edb9aeab5adf43e4d2dfb50d958b0de9fb`). **Do not replay.** The matching app code requires publishing. Plan codes are stable identifiers (`starter`=Core, `growth`=Growth, `enterprise`=Pro, `unlimited`=full access, not offered). Effective features and limits come from `api/_lib/packageAccess.js` / `shared/packageAccess.js`; packages never change role settings and no feature is restricted until Stage 3. Stage 3 so far is report-only: the Packages tab shows what tenants would lose, using `api/_lib/packageUsage.js` (indicators only; unreadable counts are never zero). Superseded by blocking, built behind a master switch (default OFF): `shared/packageApiRules.js` says what each API path needs, `api/_lib/packageGate.js` enforces it (fails open), consolidated routers call it and standalone handlers export `packageGated(handler)`; `api/_lib/packageGate.test.mjs` fails for an unassigned or unwrapped endpoint. Tests that load handler source as text must also strip/replace the `export default packageGated(...)` line. Commitments (webhooks, collections, invoices, existing tickets) are never blocked. Body-dependent rules live in `bodyRequirements`; public token links name their organisation through `api/_lib/packageRecords.js` (add new token links there); scheduled work asks `packageGate.allows`; website widgets showing another feature's content are listed in `WIDGET_FEATURES` / `ELEMENT_FEATURES` and render through `PackageWidget`. Migration `202801170001_package_enforcement.sql` (SHA-256 `41b691117b51bc62cdd2577908f9cfb939c952ff69c0473fef266d2c3a8e16f0`) was owner-approved, rehearsed (rolled back) and installed OFF on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-24 as managed `20261224152542` (`package_enforcement`). **Do not replay.** Turning the switch on is the owner's action. Migration test: `node scripts/run-isolated-tests.mjs --allow-local-postgres --shell "node --import tsx --test api/_lib/packageAccess.postgres.test.mjs"`.

- **Package feature catalogue (Stage 1):** `shared/featureCatalogue.js` is the single list of sellable features (data only; restricts nothing yet). Any new web route, permission, cron, webhook or mobile destination must be assigned to a feature there, then run `node scripts/build-feature-catalogue-doc.mjs`; `scripts/featureCatalogueCoverage.test.mjs` (in the `test` suite) fails otherwise. Do not move items within the permission tree.

- **API route consolidation & build-time guardrails (31 domain routers):** Standard API handlers for consolidated domains (listed in `CONSOLIDATED_DOMAINS` in `scripts/sync-api-routers.mjs`, including `admin`, `public`, `sales`, `membership`, `reports`, `due-diligence`, `forms`, `events`, `event-funnels`, `awards`, `projects`, `auth`, `platform`, `zoom`, `functions`, `ai-compositions`, `article-briefs`, `contracts`, `dashboard`, `members`, `judging`, `tenant`, `audience-lists`, `quickbooks`, `resources`, `zoho-campaigns`, `dd-meeting-requests`, `fundraising`, `email-campaigns`, `member-campaigns`, `cpd-certificate-templates`) MUST be added under `api/_routes/<domain>/` rather than as standalone files under `api/<domain>/`, followed by `node scripts/sync-api-routers.mjs` and `node --test scripts/apiRouteConsolidation.test.mjs`. Only endpoints needing `export const config` (`bodyParser: false`, custom `sizeLimit`), custom `vercel.json` `functions` settings (`maxDuration`/`includeFiles`), `api/cron/`, or webhooks stay standalone — and any standalone file inside a consolidated domain MUST be excluded in that domain's `vercel.json` negative-lookahead rewrite (otherwise the rewrite shadows it). Never add non-handler `.js` helpers under `api/` without a leading `_` (use `api/_lib/` or `_`-prefixed files). Keep lightweight shared helpers (`api/_lib/tenantBaseUrl.js`, `api/_lib/checkinTokens.js`, `api/_lib/salesSettingsRead.js`) decoupled from modules importing heavy packages (`sharp`, `jsdom`, `pdf-lib`, `@mux/mux-node`) so Vercel `@vercel/nft` does not re-trace them across unrelated functions.

- **Form-Graph AI Membership Journey (`202801150020_form_ai_journey.sql`):** owner-approved `supabase/migrations/202801150020_form_ai_journey.sql` (SHA-256 `b6a21db5ef841fb5aba618deb8fb6a125cec8ffe67387c1d1eae0606528ee795`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-23 (`form_ai_journey`). **Do not replay.** Adds `public.form.ai_journey_settings` (`jsonb NOT NULL DEFAULT '{}'::jsonb`), private RLS table `public.form_ai_journey_usage_event` (`rls = true`, `service_role`-only grants, 0 invalid indexes), and `SECURITY DEFINER` function `public.claim_form_ai_journey_usage(uuid, uuid, text, boolean, text)` (`service_role`-only execute), with PostgREST schema reloaded. BNMS live membership journeys configured with AI Journey enabled on *Getting Started with BNMS*, *Continuing with BNMS*, and *Renewing with BNMS*, dedicated *Retired join* / *Retired join for existing member* / *Retired renew* forms bound to `2026-2027 Retired` (£47/yr), and Trainee forms fixed to stay on Trainee across UK and overseas applicants.

- **Event invoice settlement-mismatch review RPCs (`202801150019_event_invoice_recovery_settlement_review.sql`):** owner-approved `supabase/migrations/202801150019_event_invoice_recovery_settlement_review.sql` (SHA-256 `93b74296c1e9eea8b72bddf3b4fb682310c1273c6220dbdebce5ba301507f057`) was rollback-rehearsed under `service_role` and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-21 as managed `20261221121056` (`event_invoice_recovery_settlement_review`). **Do not replay.** Installs two `SECURITY DEFINER` (`search_path=public, pg_temp`, owner `postgres`, `PUBLIC`/`anon`/`authenticated` revoked, `service_role` execute only) functions: `public.event_invoice_recovery_release_settlement_review(uuid, uuid)` (MD5 `4205d517968b1146b2136a3637030a40`, strictly gated on `invoice_settlement_mismatch`, `invoice_id IS NOT NULL`, `payment_id IS NULL`, `payment_write_started_at IS NULL`) and `public.event_invoice_recovery_link_verified_paid_invoice(uuid, uuid, text, text, text)` (MD5 `1cab306ff4e68293547528e06bf7aacc`, strictly gated on `needs_review` with matching `invoice_id` and active verified Xero payment ID), 0 invalid indexes, PostgREST schema reloaded. No customer records modified; matching `stripePayoutDiagnosis.js`, `event-invoice-retry.js`, and `EventInvoiceRecoveryDialog.jsx` require app deployment.

- **Mobile Push Learning Topic (`202801150018_mobile_push_learning.sql`):** owner-approved `supabase/migrations/202801150018_mobile_push_learning.sql` (SHA-256 `d594aff8dfef8861d48cfdcf8a15e5842352d8874b68862c45ffdb4f3b02d53d`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-21 as managed `20261221120432` (`mobile_push_learning`). **Do not replay.** Adds `public.mobile_push_preference.learning` (`boolean NOT NULL DEFAULT true`), expands `mobile_push_cursor_source_key_check` to include `'learning_drip'` and `'learning_assessment'`, expands `mobile_push_delivery_topic_check` to include `'learning'`, 0 invalid indexes, and reloads PostgREST schema (HTTP 200 verified selecting `learning`). No customer records modified; matching `/api/mobile/learning`, `learning` destination in `/api/auth/mobile-access`, `topics.learning` in `/api/mobile/notifications` & `mobilePushWorker.js`, and `mobile/LEARNING.md` require app deployment.

- **Mobile Push Forum & Per-Thread Preferences (`202801150017_mobile_push_forum_threads.sql`):** owner-approved `supabase/migrations/202801150017_mobile_push_forum_threads.sql` (SHA-256 `b8603d5c85e5aba6995e1aa692769766d5ad5e48fe925e0445c6cfd39d6d41df`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-21 as managed `20261221105035` (`mobile_push_forum_threads`). **Do not replay.** Adds `public.mobile_push_preference.forums` (`boolean NOT NULL DEFAULT true`), expands `mobile_push_cursor_source_key_check` and `mobile_push_delivery_topic_check` to include `'forums'`, installs empty private RLS table `public.mobile_push_forum_thread_preference` (`rls = true`, `PUBLIC`/`anon`/`authenticated` revoked, `service_role`-only grants, 0 invalid indexes), and reloads PostgREST schema (HTTP 200 verified on both tables). No customer records modified; matching `/api/mobile/notifications` actions, inline `pushMuted`/`pushPreference` fields on mobile forum endpoints, `mobilePushWorker.js` forum dispatch, and `mobile/FORUM-THREAD-PUSH-NOTIFICATIONS.md` require app deployment.

- **Mobile Push Notifications (`202801150016_mobile_push_notifications.sql`):** owner-approved `supabase/migrations/202801150016_mobile_push_notifications.sql` (SHA-256 `bf304525c45437e3ff8c4964741c842c106d025c833a80aa691c39839890a85b`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-19 as managed `20261219132538` (`mobile_push_notifications`). **Do not replay.** Installs 4 empty private RLS tables (`public.mobile_push_device`, `public.mobile_push_preference`, `public.mobile_push_cursor`, `public.mobile_push_delivery` — `rls = true`, `PUBLIC`/`anon`/`authenticated` revoked, `service_role` SELECT/INSERT/UPDATE/DELETE only, 0 invalid indexes), installs `SECURITY DEFINER` function `public.mobile_push_active_devices(text, text)` (owner `postgres`, `search_path=pg_catalog, public`, body MD5 `40bb09856223e0ee4ceca50d527246ea`, `PUBLIC`/`anon`/`authenticated` revoked, `service_role` execute only), and reloads PostgREST schema. No customer records modified; matching `/api/mobile/notifications`, `/api/cron/mobile-push-notifications`, and `mobile/PUSH-NOTIFICATIONS.md` require app deployment.

- **Organisation Directory Name (`202801150015_organization_directory_name.sql`):** owner-approved `supabase/migrations/202801150015_organization_directory_name.sql` (SHA-256 `15e18eb503cd6ddd67983271b58d59ae529f1de52340246b6e6143c0968ab5a9`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-18 as managed `20261218201636` (`organization_directory_name`). **Do not replay.** Adds nullable `public.organization.directory_name` (`text`), reloads PostgREST schema, 0 invalid indexes, and preserves all 1,425 existing `public.organization` rows unchanged with `NULL`. Matching `organizationDisplayName` fallback across directories, iEdit/Canvas elements, Admin CRM, `/about-me`, `/MyOrganisation`, and `PATCH /api/my-organization` requires app deployment.

- **Event invoice payment-review release RPC (`202801150014_event_invoice_recovery_release_payment_review.sql`):** owner-approved `supabase/migrations/202801150014_event_invoice_recovery_release_payment_review.sql` (SHA-256 `29dc327e54e25910135b01af14a0e0fb2aacbc938b2ceee7f2d8d3f6708b25ae`) was rollback-rehearsed under `service_role` (confirming `payment_write_started_at` cleared while `invoice_id`/`invoice_number`/`invoice_write_started_at` remain preserved) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-18 as managed `20261218175735` (`event_invoice_recovery_release_payment_review`). **Do not replay.** Installs `public.event_invoice_recovery_release_payment_review(uuid, uuid)` (`SECURITY DEFINER`, `search_path=public, pg_temp`, owner `postgres`, MD5 `1413c7559ecf474e09f92f9d1931ff81`, `PUBLIC`/`anon`/`authenticated` revoked, `service_role` execute only), strictly gated on `status = 'needs_review'`, `reason_code = 'payment_creation_ambiguous'`, `invoice_id IS NOT NULL`, `payment_id IS NULL`, and `payment_write_started_at IS NOT NULL`, with PostgREST schema reloaded. No customer records modified; matching `stripePayoutDiagnosis.js`, `event-invoice-retry.js`, `EventInvoiceRecoveryDialog.jsx`, and `MemberActivityTimeline.jsx` require app deployment.

- **Sales invoice link PO number (`202801150013_sales_invoice_link_po_number.sql`):** owner-approved `supabase/migrations/202801150013_sales_invoice_link_po_number.sql` (SHA-256 `549f5cabcc3383ff57c600eef48140b22e8b0e2631564bc35ea74806ce6b86b6`) was rollback-rehearsed (including in-transaction `purchase_order_number` update and `provider_invoice_id` immutability rejection) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-18 as managed `20261218174141` (`sales_invoice_link_po_number`). **Do not replay.** Adds nullable `public.sales_accounting_invoice_link.purchase_order_number` (`text`), updates `public.guard_sales_accounting_invoice_link()` (MD5 `2559f3bea4c8387d3d29e1132cb08f8e`) to whitelist `purchase_order_number` while preserving source-field immutability, reloads PostgREST schema, 0 invalid indexes, and preserves both existing rows unchanged. Matching `pendingPoInvoice.js` Sales source support requires app deployment.

- **Member Group multi-forum role access (`202801150012_forum_category_allowed_group_roles.sql`):** owner-approved `supabase/migrations/202801150012_forum_category_allowed_group_roles.sql` (SHA-256 `ee3e4cccdab4860d0d151f854f39504298f2b9d010a63ccfb65fd4c177c0dbde`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-18 as managed `20261218164816` (`forum_category_allowed_group_roles`). **Do not replay.** Adds `public.forum_category.allowed_group_roles` (`text[] NOT NULL DEFAULT '{}'::text[]`), 0 invalid indexes, PostgREST schema reloaded, and all 26 existing `public.forum_category` rows preserved with `'{}'::text[]`. No customer records modified; matching `/api/member-groups/forums`, `memberGroupForumAccess.js`, `/MemberGroupDetail`, and `/Forum` UI require app deployment.

- **Member handle self-service activity (`202801150011_member_handle_activity.sql`):** owner-approved `supabase/migrations/202801150011_member_handle_activity.sql` (SHA-256 `e8b9ef37d39518ba0108c516b36cd1cf2c44dd205dda25d77bfc29647338f35f`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-18 as managed `20261218154334` (`member_handle_activity`). **Do not replay.** Installs empty private RLS table `public.member_profile_activity` (`rls = true`, `PUBLIC`/`anon`/`authenticated` revoked, `service_role` SELECT/INSERT only, 0 invalid indexes: `member_profile_activity_pkey` and `idx_member_profile_activity_tenant_member_created`), with PostgREST schema reloaded. No customer records modified; matching `/api/members/me/handle`, `/api/members/:memberId/activity`, `/about-me`, and `/members` Activity tab UI require app deployment.

- **Member lifecycle login-evidence history (`20261122_member_lifecycle_login_evidence.sql`):** owner-approved `supabase/migrations/20261122_member_lifecycle_login_evidence.sql` (SHA-256 `1f3d0ecacdd21504b7dc8403052dd98b9b49bb3778bb40e08854a494973319ee`) was rollback-rehearsed (including in-transaction web `password`, mobile `mobile_password`, replay idempotency, masquerade rejection, and non-`service_role` rejection checks) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-18 as managed `20261218131221` (`member_lifecycle_login_evidence`). **Do not replay.** Verified empty private RLS table `public.member_lifecycle_login_evidence` (`rls = true`, policy `member_lifecycle_login_service_read`, `service_role`-only `SELECT` grant, 0 invalid indexes, valid `member_lifecycle_login_evidence_pkey` and `member_lifecycle_login_evidence_latest`), `SECURITY DEFINER` function `public.capture_member_lifecycle_login()` (owner `postgres`, `search_path=pg_catalog, public`, body MD5 `3091917c39ece3fdb14ae48da3adff3c`, execute revoked from `PUBLIC`/`anon`/`authenticated`/`service_role`), enabled `BEFORE INSERT OR UPDATE` trigger `capture_member_lifecycle_login` on `public.session` alongside all 3 existing triggers, and PostgREST schema reload (HTTP 200). Forward-only; no historical backfill, Auto Archive enablement, or customer record modifications occurred.

- **Event invoice recovery review release RPC (`202801150010_event_invoice_recovery_release_review.sql`):** owner-approved `supabase/migrations/202801150010_event_invoice_recovery_release_review.sql` (SHA-256 `eb0ea2b6baa2a85c3494e5e9b96f4017fec4048e1d9e3892610bfd08b4a733dd`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-18 as managed `20261218102843` (`event_invoice_recovery_release_review`). **Do not replay.** Installs `public.event_invoice_recovery_release_review(uuid, uuid)` (owner `postgres`, `SECURITY DEFINER`, `search_path=public, pg_temp`, body MD5 `da80f13a5ef979311cce9f5fa2a73471`, `PUBLIC`/`anon`/`authenticated` revoked, `service_role` execute only) gated strictly on `status = 'needs_review'`, `reason_code IS DISTINCT FROM 'snapshot_unavailable'`, and `invoice_id`/`payment_id`/`invoice_write_started_at`/`payment_write_started_at` all `NULL`, with PostgREST schema reloaded. Verified all 345 existing `public.event_invoice_recovery` rows preserved unchanged; no customer records modified. Matching `/api/admin/event-invoice-diagnose`, `/api/admin/event-invoice-retry`, and `/EventRegistrationReport` UI require app deployment.

- **Member login & mobile activity timestamps (`202801150009_member_login_mobile_activity_timestamps.sql`):** owner-approved `supabase/migrations/202801150009_member_login_mobile_activity_timestamps.sql` (SHA-256 `ee4eb156664fadfece78c27192c90a3839907b89d96e1934e20f2d14e52d17f4`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-18 as managed `20261218082059` (`member_login_mobile_activity_timestamps`). **Do not replay.** Verified nullable `timestamptz` columns `last_login`, `last_mobile_login`, and `last_mobile_activity` on `public.member`, 0 invalid indexes, PostgREST schema reload (HTTP 200 selecting all three columns), and all 11,554 `public.member` rows / 3,780 `last_activity` values preserved unchanged (MD5 `43d03491975e4ce9437d9c0f9e5137d8`). `public.member_lifecycle_login_evidence` is not installed on DEST, so the conditional backfill cleanly no-opped (0 rows updated; forward-only login/activity timestamps populate as members authenticate once matching backend/mobile code is deployed).

- **Member Group connection controls (`connectionControlsV1`):** owner-approved `supabase/migrations/202801150008_member_group_connection_controls.sql` (SHA-256 `c5f5647a77d10c3456d0615d705c1243b601380bea8fc3a21c015e8ae70855fa`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-18 as managed `20261218080846` (`member_group_connection_controls`). **Do not replay.** Verified `public.member_group_connection.disconnected_at` (`timestamptz`), updated `member_group_connection_status_check` allowing `'disconnected'` (all 2 existing rows preserved), empty private RLS tables `public.member_group_connection_block` and `public.member_group_connection_preference` (`rls = true`, `service_role`-only grants, 0 invalid indexes), and PostgREST schema reload. Matching `/api/mobile/member-groups` handlers require app deployment.

- **Event Announcements read/unread actions (`announcementReadActionsV1`):** owner-approved `supabase/migrations/202801150007_event_announcement_read_actions.sql` (SHA-256 `8565aa215c95fcee22f4f964af7ffa475f45a02ebbf3fee85919b9053c1f907f`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-17 as managed `20261217160619` (`event_announcement_read_actions`). **Do not replay.** Verified valid/ready index `event_announcement_read_user_announcement` on `public.event_announcement_read(user_id, announcement_id)`, `public.event_announcement_store` updated (owner `postgres`, `SECURITY DEFINER`, `search_path=pg_catalog, public`, body MD5 `d588dad46302a12a0f0c67e0189d143b`, `service_role`-only execute ACL), live `ready` check returning `readActionsV1: true` and `richContentV1: true`, PostgREST schema reload, and all existing rows preserved (10 announcements, 5 reads; no customer records modified). Matching API handler in `api/_lib/eventAnnouncementsApi.js` requires app deployment.

- **Campaign trigger `NEW.status` nesting fix (`guard_campaign_work`):** `supabase/migrations/202801150006_guard_campaign_work_nest_status_check.sql` (SHA-256 `af773edfd041238e820a041c710dab749e0f807927a33672aab074d7e2a2e570`) was rollback-rehearsed (including a rolled-back `UPDATE public.campaign_preparation` trigger test) and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-17 as managed `20261217140602` (`guard_campaign_work_nest_status_check`). **Do not replay.** Nests `IF TG_OP = 'UPDATE' AND NEW.status NOT IN ('pending', 'processing', 'sending')` inside `IF TG_TABLE_NAME = 'email_campaign_recipient' THEN` in `public.guard_campaign_work()` (owner `postgres`, `SECURITY DEFINER`, `search_path=pg_catalog, public`, body MD5 `701942d41616a57a5fa305f49f0f57d0`) so PL/pgSQL never resolves `NEW.status` when triggered on `public.campaign_preparation` (which has no `status` column). Verified all 3 attached triggers enabled; no customer records modified.

- **Link-click hot-row lock fix (`count_iconnect_link_request`):** owner-approved `supabase/migrations/202801150005_count_iconnect_link_request_no_campaign_lock.sql` (SHA-256 `63a7d8f1cc7a36f9acfa32f7fc2202d585ede78e4e92a3dc37e585016b784e3d`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-17 as managed `20261217131438` (`count_iconnect_link_request_no_campaign_lock`). **Do not replay.** Removes the synchronous `UPDATE public.email_campaign` inside `public.count_iconnect_link_request()` (owner `postgres`, `SECURITY DEFINER`, `search_path=pg_catalog, public`, body MD5 `3d1a017407e07ced2aba5f496ebd8e42`) so concurrent link clicks never contend on or deadlock with `public.email_campaign`; atomic per-recipient `click_count`/`clicked_at`/`delivered_at`/`status` updates and mismatch checks remain unchanged, and `enrichCampaignCounts` rolls up campaign-level `clicked_count`/`delivered_count`. Verified trigger `count_iconnect_link_request` enabled on `public.email_link_click`; no customer records modified.

- **Campaign recipient hot-path composite indexes:** owner-approved `supabase/migrations/202801150004_email_campaign_recipient_hot_indexes.sql` applied `CONCURRENTLY` (non-blocking) on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-17, followed by `ANALYZE public.email_campaign_recipient`. **Do not replay.** Verified both indexes valid and ready (`indisvalid = true`, `indisready = true`): `idx_email_campaign_recipient_campaign_status (campaign_id, status)` and `idx_email_campaign_recipient_campaign_email_lower (campaign_id, lower(email))`. Eliminates 4,800-row heap scans during Mailgun webhook lookups, batch claims, and campaign progress polls. No customer records modified.

- **Campaign tracking hot-row lock fix (`guard_campaign_work`):** owner-approved `supabase/migrations/202801150003_guard_campaign_work_skip_tracking_lock.sql` (SHA-256 `3964b84e11d18932d4eafd34f1513d2bffdf2c4e6607d3bfb7ca1eea7a7e2cc2`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-17 as managed `20261217104159` (`guard_campaign_work_skip_tracking_lock`). **Do not replay.** Short-circuits `public.guard_campaign_work()` (owner `postgres`, `SECURITY DEFINER`, `search_path=pg_catalog, public`, body MD5 `1a395818f49f5158936becf2b6760eb4`) on `email_campaign_recipient` `UPDATE`s when `campaign_id` is unchanged and `NEW.status NOT IN ('pending', 'processing', 'sending')` so post-send delivery/open/click/bounce tracking never takes a `FOR UPDATE` lock on `public.email_campaign`. Verified all 3 attached triggers enabled (`campaign_recipient_lifecycle_guard`, `campaign_preparation_lifecycle_guard`, `campaign_survey_lifecycle_guard`); no customer records modified.

- **Event Announcements rich content:** owner-approved `supabase/migrations/202801150002_event_announcement_rich_content.sql` (SHA-256 `71de66e174cd89645dad1897ea8e04adeee322304bc04a2a9195fdbc7448854d`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-17 as managed `20261217093129` (`event_announcement_rich_content`). **Do not replay.** Verified `cover_image`, `links`, and `attachments` JSONB columns and all 3 validated CHECK constraints on `public.event_announcement` (all 10 existing rows preserved), `public.event_announcement_store` updated (`SECURITY DEFINER`, `search_path=pg_catalog, public`, body MD5 `30a8d13338d7002e982599202b1f4b64`, `service_role`-only execute ACL), and PostgREST schema reload. No customer records modified; mobile handoff at `mobile/EVENT-ANNOUNCEMENTS-RICH-CONTENT.md`.

- **Member Group connections & 1-to-1 chat:** owner-approved `supabase/migrations/202801150001_member_group_connections.sql` (SHA-256 `ce9eb074fd7c8b3c49b56e54f2ff22a13b675c4b38fa3521491baed2ffa9aa80`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-17 as managed `20261217083756` (`member_group_connections`). **Do not replay.** Verified both empty private RLS tables `public.member_group_connection` and `public.member_group_connection_message` (`service_role`-only grants, 0 invalid indexes), both enabled triggers (`member_group_connection_scope_guard`, `member_group_connection_message_scope_guard`) with functions pinned to `search_path=pg_catalog, public`, and PostgREST schema reload. No customer records modified; mobile handoff at `mobile/MEMBER-GROUP-CONNECTIONS.md`.

- **Member Group sponsors:** owner-approved `supabase/migrations/202801120001_member_group_sponsors.sql` (SHA-256 `0f3aa914083240a4b093e7cc092f7302942d95aa1aa43229a1d075f867a20486`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-17 as managed `20261217073142` (`member_group_sponsors`). **Do not replay.** Verified both empty private RLS tables `public.member_group_sponsor_category` and `public.member_group_sponsor_assignment` (`service_role`-only grants, 0 invalid indexes), 3 enabled triggers (`member_group_sponsor_category_scope_guard`, `member_group_sponsor_assignment_scope_guard`, `member_group_sponsor_category_clear_assignments`), both trigger functions pinned to `search_path=pg_catalog, public`, and PostgREST schema reload. No customer records modified.

- **Complex event session intentions ("My Agenda"):** owner-approved `supabase/migrations/202801140001_complex_event_session_intentions.sql` (SHA-256 `4cbcf253c5b0e4f4c79ed310c83ef618b738061c506d828d5cbb011506232fdb`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-17 as managed `20261217064906` (`complex_event_session_intentions`). **Do not replay.** Verified empty private RLS table `public.complex_event_session_intention` (`service_role`-only grants, 0 invalid indexes, 4 valid indexes: `complex_event_session_intention_pkey`, `complex_event_session_intention_unique`, `idx_cesi_tenant_event_email`, `idx_cesi_tenant_event_session`), enabled trigger `complex_event_session_intention_scope_guard`, trigger function `guard_complex_event_session_intention_scope` with `search_path=pg_catalog, public`, and PostgREST schema reload. No customer records modified; mobile handoff at `mobile/PERSONAL-AGENDA.md`.

- **Voucher usage event attribution:** owner-approved `supabase/migrations/202801130002_voucher_usage_event_attribution.sql` (SHA-256 `fd4e719b792b1355767e4f1fdbecef4ada99d57a16b0f44606d003602317442a`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-16 as managed `20261216180008` (`voucher_usage_event_attribution`). **Do not replay.** Installs private `SECURITY DEFINER` helper `public.stamp_voucher_transaction_event_attribution` (MD5 `df360a87ca186ac3aa165308b4b9676d`, `search_path=pg_catalog, public`, revoked from `PUBLIC`/`anon`/`authenticated`/`service_role`) and patches `booking_credit_finalize`, `unified_booking_finalize_core`, `booking_credit_reverse`, `event_funnel_voucher_transition`, and `voucher_credit_refund_booking` to stamp `event_id`, `event_title`, and delegate `member_email` onto `booking_usage` and `cancellation_refund` ledger rows while preserving existing signatures and grants. Backfilled 28 existing GFI event-booking `voucher_transaction` rows (1 BNMS membership settlement row intentionally untouched) and recomputed GFI closed-month snapshots for `2026-10` and `2026-11` preserving original `generated_at` timestamps; post-recompute reconciliation passed with 0 differences and 0 carry-forward breaks across all closed months.

- **Member Group `access_closes_at` & linked events:** owner-approved `supabase/migrations/202801120003_member_group_access_closes_at.sql` (SHA-256 `630f9834faa3eaa713c28842da2ae4ddac95bbf8f8ec776af77479a25fb182f4`) and `supabase/migrations/202801120004_member_group_linked_events.sql` (SHA-256 `9db2cdc78d2f13fc19bcdad1612f25cd247457d25091f2971daf8b3d3a582300`) were rollback-rehearsed and installed sequentially on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-16 as managed `20261216200252` (`member_group_access_closes_at`) and `20261216200254` (`member_group_linked_events`). **Do not replay.** Verified `public.member_group.access_closes_at` (`timestamp with time zone`, nullable; all 66 existing rows preserved with `NULL`), empty private RLS table `public.member_group_linked_event` (`service_role`-only grants, 0 invalid indexes, 4 valid indexes), 3 enabled triggers (`member_group_linked_event_scope_guard`, `cleanup_member_group_linked_events_standard`, `cleanup_member_group_linked_events_complex`), both trigger functions with `search_path=pg_catalog, public`, and PostgREST schema reload. No customer records modified.

- **Accounting queue review release RPC:** owner-approved `supabase/migrations/202801120002_accounting_request_release_review.sql` (SHA-256 `0f31e8c9b7ecd88be36b0f28c7bc6966f8d26f2510eff5d5c9a9e245c64c0afd`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-16 as managed `20261216080657` (`accounting_request_release_review`). **Do not replay.** Installs `public.accounting_request_release_review(uuid, uuid)` (MD5 `a10932bcfde45534697c63a205262a21`, `SECURITY DEFINER`, `search_path=public, pg_temp`, `anon`/`authenticated` revoked, `service_role` execute only) gated strictly on `state = 'review'` with `preparation_status`, `invoice_status`, `payment_status`, and `link_status` all `'pending'`, with PostgREST schema reloaded. No customer records modified.

- **Automatic membership event-registration triggers:** owner-approved `supabase/migrations/202801120001_automatic_membership_event_registration_sources.sql` (SHA-256 `a3293b6e3ed4631f37666e477ad310ac8d7577388627a37a9565a74d697b9d78`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-15 as managed `20261215211414` (`automatic_membership_event_registration_sources`). **Do not replay.** Installs 3 `SECURITY DEFINER` (`search_path=public, pg_temp`, `anon`/`authenticated` revoked) functions (`queue_automatic_memberships_for_event_registration_sources` MD5 `ed0140512362500c51e67ce3235b92f8`, `trg_queue_auto_memberships_from_event_sources` MD5 `56e7d19f1b4075d7521cea52f15949d4`, `trg_queue_auto_memberships_from_attendance_outcomes` MD5 `6e4c6a3325babb8b1cc32ef5030a6f57`) and 16 statement-level transition-table triggers across `member`, `booking`, `complex_event_booking`, `complex_event_session_checkin`, `attendance_target`, and `attendance_current_outcome`, with PostgREST schema reloaded. No customer records modified.

- **Follow-up known-attendees option:** owner-approved `supabase/migrations/202801110001_event_email_follow_up_attendees_only.sql` (SHA-256 `626f01c7b3bec5d6ec1cccc4687d30c21357c43a1e25f1197880b3cb9a560cf4`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-15 as managed `20261215195842` (`event_email_follow_up_attendees_only`). **Do not replay.** Adds `public.event_email.follow_up_attendees_only` (`boolean NOT NULL DEFAULT false`) and reloads PostgREST schema; all 391 existing `event_email` rows preserved with `false`.

- **Form payment reconciliation `membership: null` fix:** `supabase/migrations/202801100001_form_payment_reconciliation_membership_null.sql` (SHA-256 `ad3ca1657eaa3dd14e384309abee92b4851e883c34191e50ea2985fb77f384a9`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-15 as managed `20261215125757` (`form_payment_reconciliation_membership_null`). **Do not replay.** Replaces `s.payment_meta ? 'membership'` with `COALESCE(jsonb_typeof(s.payment_meta->'membership') = 'object', FALSE)` in `public.claim_form_payment_reconciliation_work()` (MD5 `c6b43b79558166ebfcf7773ba3c9cf3b`) and `public.claim_form_stripe_address_mapping_retries(INTEGER)` (MD5 `078a6a7486cac6addba0ff1a64604f61`), enforces the same eligibility guard in `address_due`/`due`, keeps both `SECURITY DEFINER` (`search_path=public, pg_temp`, owner `postgres`, service-role-only execute), reloads PostgREST schema, and removes the 3 false-positive `form_stripe_address_mapping_retry` rows (`a9756239-a0d5-4be7-8935-e188d24615cf`, `7a2dee15-efe2-4ee4-922b-1b0de7c36072`, `26c13a1f-4d47-4529-b63f-74c1f7f36128`).

- **Speaker certificate timing & automatic delivery:** owner-approved `supabase/migrations/202801090001_speaker_certificate_timing_and_auto_delivery.sql` (SHA-256 `9a479dae23bceccdf6d21d9c296bf9efec3821e2ee080d23dddb70035bc0f5be`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-15 as managed `20261215110542` (`speaker_certificate_timing_and_auto_delivery`). **Do not replay.** Adds `speaker_recognition_policy.auto_email_starts_at` (`2026-12-15T11:05:42.474968+00:00`, preventing retroactive emailing of historical certificates) and updates `sync_legacy_speaker_recognition` (MD5 `60fa61909c72699080e7208e4456adcc`, `SECURITY DEFINER`, `search_path=public`) and `sync_training_speaker_recognition` (MD5 `f82054754beec04123b18d6d2a78ddc6`, `SECURITY DEFINER`, `search_path=pg_catalog, public`), both verified service-role-only execute with PostgREST schema reloaded. No customer records modified; matching app code (`SpeakerAwardsSection.jsx`, `speakerAwardsConfig.js`, `speakerAwards.js`, `automaticSpeakerCertificate.js`, `speakerRecognition.js`) requires app deployment.

- **Date-membership trigger owner-role guards:** owner-approved `supabase/migrations/202801080005_member_date_terms_owner_role_guards.sql` (SHA-256 `c76c3bdc11d6979d9c947466ebe447c2641ce5457b7fae0cd8d076aceb2b1867`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-14 as managed `20261214102409` (`member_date_terms_owner_role_guards`). **Do not replay.** Permits trusted database-owner roles (`postgres`, `supabase_admin`) alongside `service_role` and superusers in `guard_member_date_schedule` (MD5 `015665ee4a06fcba75d70e683474c0a5`), `guard_member_date_history` (MD5 `75b2d546f48cc8b1158576c38b647d21`, preserving `member_date_saved_renewal_policy_v1`), `guard_form_date_membership_config` (MD5 `402ada3cdaf93d590e96419f4a696dd5`), and `complete_form_date_membership` (MD5 `ed8d913e014fa4b94f4009e2e4be6698`), while keeping `anon` and `authenticated` blocked. Completed owner-approved scoped recovery of the 8 affected BNMS Student join submissions from 1–14 December (communication preferences finalized, Due Diligence records initialized in `new`, and the 7 pending delayed submission emails marked `skipped` per owner confirmation; 1 December submission `5f3675f1-6e51-4396-a76e-1a1ee51cf2f6` kept `sent`). Matching retry fix in `api/public/form-submission.js` requires app deployment.

- **Speaker certificate email delivery ledger:** owner-approved `supabase/migrations/202801070001_speaker_certificate_delivery.sql` (SHA-256 `71eb47a9b3557d19ade4981a8ee164ccaa97aa6513a305f0cb5b1583f1d230d4`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-11 as managed `20261211085419` (`speaker_certificate_delivery`). **Do not replay.** Verified empty private RLS table `public.speaker_certificate_delivery` with 4 valid indexes, narrow `service_role` UPDATE grants (`error`, `provider_message_id`, `rendered_email`, `status`, `updated_at`), service-only `SECURITY DEFINER` RPC `public.claim_speaker_certificate_delivery` (MD5 `01d1fa2b654e16167de65f9c14469f5a`, `search_path=public, pg_temp`), and PostgREST schema reload. No customer records modified; matching `/eventregistrationreport` Speakers section and `/api/reports/speaker-*` routes require app deployment.

- **BNMS alpha Xero contact override:** owner-approved `supabase/migrations/202801060001_bnms_dd_alpha_contact_override.sql` (SHA-256 `4dd6ac168df664bb5504c5ea85d617a94290e31f634af8973cff76c93a18995b`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-11 as managed `20261211075400` (`bnms_dd_alpha_contact_override`). **Do not replay.** Adds immutable private RLS table `public.bnms_dd_alpha_contact_override` (service-role SELECT only, immutable update/delete trigger, release-contact owner guard) and updates `public.bnms_alpha_claim_invoice` (MD5 `e32e9b3e5af5e859e351cd62658abb62`, `SECURITY DEFINER`, `search_path=public, pg_temp`, service-only execute ACL) to accept the override contact ID. Recorded 1 owner-approved override row (`248a0742-0c51-4d5d-bddc-3817e4ee77cf`) replacing archived Xero contact `6c918857-1a6b-4566-a42f-ae9347e6c084` with active contact `cd9b77a3-f9a6-4f83-8922-831a56b17cbb` (`segaran06@hotmail.com`) for Gopinth Gnanasegaran (`17d78f07-1181-442f-8381-a1f71a9aff25`). Matching app resolver updated in `api/_lib/bnmsAlphaAccounting.js` and verified read-only against live DEST.

- **Platform Mux Video Service & LMS schema:** owner-approved `202712310002_platform_mux_video_service.sql` (SHA-256 `2a994624fc1867898591fa8f04af05a2fe5785f699e5bf86cee75e8528c2ff17`), `202801020001_lms_core_schema.sql` (SHA-256 `9e192ade795bcef6e48d486ed1e6e299b013883e2cd34300827b7aae7545e0ba`), `202801030001_lms_assessments_blocks.sql` (SHA-256 `fac40c26bf0b387d5ea992a2b1f817d11c3283a95c784322c8ad46928817d963`), `202801030001_lms_access_enrolment_payments.sql` (SHA-256 `f9b71f0c1f122c1d7a87bfdd371eadc28a993e16c900645082da6616ba557fd2`), and `202801040001_lms_completion_cpd_drip.sql` (SHA-256 `ebe8b5f1e91e100f5406ab8ea3c9186cc92b5857d431067bfece84d88aa1aeec`) were rollback-rehearsed together and installed sequentially on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-10 as managed versions `20261210153128`, `20261210153131`, `20261210153134`, `20261210153137`, and `20261210153140`. **Do not replay.** Verified all 21 new `video_*` / `lms_*` tables exist with RLS enabled on all 21, 0 invalid indexes, and PostgREST schema reloaded. No customer data modified.

- **Member Start expired legacy history fix:** owner-approved `supabase/migrations/202712310002_member_start_expired_legacy_history.sql` (SHA-256 `a0374d8260f2b6dc4627ea2f8483c5038f8506725f156b503cd4de48bce03b77`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-10 as managed `20261210140042` (`member_start_expired_legacy_history`). **Do not replay.** Allows `public.member_start_state` to unblock Start / Renew when a member's historical row is paid and strictly expired (`term_end_date < today`) even if `term_start_date` is null (imported legacy rows), while preserving all blockers for unpaid, missing-end-date, current, and future rows. Verified body MD5 `aaeb02ff30d3321149af329c4b7cf858`, `SECURITY DEFINER`, `search_path=public, pg_temp`, owner `postgres`, service-only execute ACL, and `blockers: []` for Luigi Aloj (`944a6fdd-6fb9-4134-a431-45f54ea4929c`). No customer records were modified; matching overlap guard added in `api/_lib/memberStart.js`.

- **Custom Object cascade archive:** owner-approved `supabase/migrations/202612030002_custom_object_record_cascade_archive.sql` (SHA-256 `1910b776dad90ec57ece60048886f407b872e0224117a94f5ee2b30de7249576`) was rollback-rehearsed and installed on verified shared DEST (`lvmzliemqnieeoruhkik`, `iconn-multi-tenant`) on 2026-12-10 as managed `20261210095222` (`custom_object_record_cascade_archive`). **Do not replay.** Verified empty private RLS table `public.custom_object_record_archive_cascade` with three valid indexes and no public/anon/authenticated privileges, both `SECURITY DEFINER` (`search_path=public`, owner `postgres`) service-only RPCs (`custom_object_record_archive_dependents` MD5 `2a1787dd39f84bcea1a775ea4bed2306`, `archive_custom_object_record_cascade` MD5 `0eda843fd0f50105efcbae545073bae8`), PostgREST schema reload, and live service-role PostgREST HTTP 200 for Department "Radiology based Nuclear Medicine" (`0b6f3187-973b-4c53-9dc0-5cb548721700`, 6 active required dependents, 0 blockers, fingerprint `3f3b99ef3d28bdf77d4d4c04478562a2`). No customer records were archived or modified (baseline 9,676 active records and 12,281 active edges preserved); signed-in UI archive confirmation from the record page remains for the user once matching app code is live.

- **Zoom Webinars Plus schema:** owner-approved `202712310001_zoom_webinars_plus.sql` (SHA-256 `d26c18edbc06eece972c70817ab6b105aeba02bf22ab208c4698742e82c7d3cb`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-10 as managed `20261210104604` (`zoom_webinars_plus`). **Do not replay.** Adds `webinar_mode` (default `'standard'`, CHECK `('standard', 'webinars_plus')`), `zoom_events_event_id`, `zoom_events_hub_id`, `zoom_events_ticket_type_id`, `zoom_events_status`, and partial index `idx_zoom_webinar_tenant_zoom_events_event_id` on `public.zoom_webinar`. Verified all 5 columns, validated check constraint, valid partial index, and all 52 existing rows unchanged (`standard`). No customer records modified; matching app deployment and Zoom Marketplace `zoom_events_*` OAuth scopes remain required for live Webinars Plus provisioning.

- **Voided admin-start fence fix:** owner-approved `202712300001_member_start_voided_fence_fix.sql` (SHA-256 `3dd8d06f416e794454be4b12349cd2bbb44c8a7e11a858a47e5a6e082d34f7e8`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-08 as managed `20261208081949` (`member_start_voided_fence_fix`). **Do not replay.** Gates the `term_end_date` overlap branch in `public.member_start_owner_fence()` on `r.payment_status IS DISTINCT FROM 'voided'` so voided admin-start purchases (after Admin unpaid membership cancellation) no longer block replacement Direct Debit / payment setups. Verified patched body MD5 `bcd372265f711b3ee3c365eb3fd4cae0`, `SECURITY DEFINER`, `search_path=public, pg_temp`, owner `postgres`, service-only ACL, and all six attached triggers enabled. No customer records modified and no app deployment required.

- **Manual meetings and Organisation EMS Communications:** owner-approved `202712280001_member_meetings.sql` and `20261207120000_organisation_communications_read.sql` were rollback-rehearsed and installed atomically on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-07 as managed `20261207184928` (`member_meetings_and_organisation_communications`). **Do not replay either migration or the historical chain.** Verified three empty private RLS tables, immutable triggers, five valid supporting indexes, five source-matching function bodies, service-only RPC execution and actual browser-role denials. Existing unrelated functions and source-table grants/owners/RLS were preserved. Nineteen isolated database checks passed. No customer records, emails, project tasks, backfills, SOURCE changes or application deployment occurred; matching deployed authenticated API/UI acceptance remains unverified. Evidence: `docs/crm-meetings-communications-dest-installation.md`.

- **Shared native session survey contract:** `native-session-surveys/2.0.0`, profile `static-session-feedback/1.0.0`, rules `survey-rules/1.0.0` have source implementation. Authenticated assignment GET adds whole-questionnaire/internal-config assessment, immutable snapshot UUID/opaque guard hash and separate attempt readiness. Explicit opt-in POST uses shared validation, atomic snapshot enforcement and private context/payload-bound receipts; `/api/mobile/survey-attempt` returns coarse recovery without response IDs. Unsupported dependencies are explicitly rejected, never silently skipped. Owner-approved `202712270001_native_survey_contract.sql` (SHA-256 `d38e357e9b7c5adedee0a77bdc97a2bede59c44bdc6305ef75a7aea16b0439d4`) was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-06 as managed `20261206184025` (`native_survey_contract`). **Do not replay it or installed session-survey prerequisites.** Verified empty private RLS table, both indexes, four source-matching service-only RPCs, real role denials, SQL native/session readiness true, and original-row fingerprints across six survey tables plus eight prerequisite function definitions/metadata. No customer writes, SOURCE changes, application deployment or native build ran. Matching backend/web and daily receipt-scrub cron rollout remain required; hosted/native positive acceptance is unverified. Handoff: `mobile/NATIVE-SESSION-SURVEYS-V2.md`; guide: `guides/native-session-surveys-v2.md`; evidence: `docs/native-session-survey-verification.md`; offline guarded payload: `scripts/native-survey-contract-release.mjs`; isolated suite: `node scripts/run-regression-suite.mjs native-session-surveys` (88 passing). This supersedes the historical audit below.

- **Native survey contract audit:** owner now wants native questionnaire controls rather than an embedded web responder. `mobile/NATIVE-SESSION-SURVEYS.md` links the versioned contract in `guides/native-session-surveys-v1.md` and synthetic per-type/submission/error fixtures in `mobile/contracts/native-session-surveys-v1/`. This is documentation/test work only: no endpoint, migration, deployment, Expo or native build change. `sessionSurveysV1` is NOT native-renderer readiness; existing APIs lack a compatibility manifest, atomic expected-version acceptance and a privacy-safe uncertain-submission status API. Dynamic controls/unsupported rules must not be silently skipped. The installed DEST migration and recorded Preview readiness remain as documented below; no positive questionnaire/native acceptance is claimed. Contract/scoring/privacy checks: 27 passed using `scripts/native-survey-contract.test.mjs`, `api/_lib/surveyScoring.test.mjs`, `api/_lib/surveyCompletionBoundary.test.mjs` through the isolated runner.

- **Session surveys:** owner-approved `supabase/migrations/202712260001_session_surveys.sql` was rollback-rehearsed and installed on shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-06 as managed `20261206171840` (`session_surveys`), SHA-256 `3873020e50c6eddba225b62b7df1c48f26631473f9f101b6d8fd38d125717550`. All 12 existing assignments and 4,212 submissions retained original-column fingerprints; new service-only RPC permissions, constraints, triggers and REST readiness passed. SOURCE was untouched; no historical migration was replayed and no invitations, assignments or responses were created. **Do not replay.** Matching Preview revision `91d33bc9e734c5448b74f812bf685c5679a7275e` was verified READY at `dev.iconn.app`; the separately approved temporary member login returned agenda 200, literal capability true, 37 entries and empty survey actions; guest/removed-login requests returned 401 and a missing survey token returned 404. The temporary login was removed. No positive questionnaire, rendered signed-in UI or independent native acceptance is claimed. Evidence: `docs/session-surveys-dest-rollout.md`; offline guarded payload: `scripts/session-surveys-release.mjs`; read-only hosted verifier: `scripts/verify-session-surveys-preview.mjs`; handoff: `mobile/SESSION-SURVEYS.md`; guide: `guides/session-surveys.md`; regression: `node scripts/run-regression-suite.mjs session-surveys` (259 passing), plus four release/verifier safety tests.

- **Event announcements:** source adds `/EventAnnouncements`, explicitly granted `events.announcements` sending, a scoped `/api/mobile/announcements` inbox/read/device contract and a durable generic Expo sender/receipt worker. Owner-approved `202712250001_event_announcements.sql` (SHA-256 `c3199d0926977efa038e0c86d111d91f6cf17f5a3f37202a5370fc4e98197dec`) was rollback-rehearsed and installed on verified shared DEST (`lvmzliemqnieeoruhkik`) on 2026-12-06 as managed `20261206153023` (`event_announcements`). **Do not replay.** Verified five empty private RLS tables, ten source-matching function bodies, service-only RPC access, no direct application-role table/column access, twelve valid indexes, six validated foreign keys and three enabled triggers. All 50 roles remain excluded; no senders were granted. Existing sessions, permission rows, function/trigger metadata and unrelated table access were preserved; roles gained only the new exclusion. Actual service-role readiness returned `ready: true`, `pushWorkerReady: false`. Fixed the source/fixture to avoid assuming a live unique constraint on `role_access_item.item_key`; 19 checks passed. Preview and Production share DEST under existing approval. No credentials, notifications, application deployment, SOURCE changes or native builds occurred; the user's concurrent Preview deployment is unverified. Push remains off pending separately approved configuration and physical-device acceptance. Mobile handoff: `mobile/EVENT-ANNOUNCEMENTS.md`; rollout/security: `docs/event-announcements.md`.
- **Mobile UP NEXT browsing:** authenticated Conference home adds `upNextV1: true` and a complete/non-paginated `upNext` list of current/upcoming owned event cards and canonically entitled agenda entries. Stable event/session IDs deduplicate multiple tickets; explicit `initialItemId` matches unchanged legacy `next` when non-null, otherwise the first browsable item. Date-only items retain null clocks; no QR preparation is required. Ownership, confirmed status, permissions and per-ticket track/day allocation remain server-owned. No migration or database write. Requires matching backend deployment: verified dev alias still served READY `dpl_EeAPeERCsxcnTUeb1NZnf2441e61`, `mobapp` commit `319b68c2de1b73dda0e7d79f285e931cf9e6ec0b`, without this feed. No application deployment or authenticated hosted verification ran. Mobile contract: `mobile/CONFERENCE-UP-NEXT.md`.
- **Event messaging End chat:** `202712230001_event_messaging_end_chat.sql` (SHA-256 `b246e2437b7a5b28a8710fbd1cd9e1f49d8366a67214ae41fa5455f40e1a6362`) was owner-approved, rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`, `iconn-multi-tenant`) on 2026-12-06 as managed version `20261206134010` (`event_messaging_end_chat`). Verified empty private RLS receipt table, two valid indexes, two validated cascade foreign keys, enabled immutable trigger, no direct application-role table/column access, and service-only SECURITY DEFINER RPC with pinned path (body MD5 `c9323afea82fa081ce11fdbdf5be5a51`). Actual service-role readiness returned `endChatV1: true`; existing chat/read/signal/saved-answer row fingerprints and existing function metadata/unrelated bodies were preserved. **Do not replay.** No chats were closed, messages sent, SOURCE changes, application deployment or native build occurred. Matching backend/web deployment is still required; signed-in hosted behaviour remains unverified. The action resolves only the observed delegate turn without changing unread state; a new delegate message reopens Needs reply. See `guides/event-messaging.md#end-chat-without-replying`.
- **Agenda All tracks label:** private agenda entries now include `isAllTracks` in source. Complex sessions are compared with the complete tenant/event-scoped authored track set, not just delegate-visible tracks. Multi-track common sessions with no assignments are true; partial assignments, simple events and zero/one-track events are false. Existing entitlement, visible tracks, QR associations and duplicate-session handling are unchanged. No migration, live data write, deployment or native build ran. Matching backend rollout is required; native handoff: `mobile/CONFERENCE-ALL-TRACKS.md`. Hosted authenticated/native behaviour remains unverified.
- **Event chat avatars:** backend/web source now adds current, nullable `sender.avatarUrl` to message/history/send responses and `member.avatarUrl` to thread surfaces. Photo lookups are tenant-scoped and batched; global team identities require an active tenant link, and any fallback member photo requires a unique explicit link. Optional profile failures return null without failing confirmed sends. Existing DEST profile columns were verified read-only, so **no migration is required**. No live data writes, deployment or native build occurred. Matching backend/web rollout and separate mobile work remain required; handoff: `mobile/EVENT-MESSAGING-AVATARS.md`. Local authenticated hosted UI remains unverified due to the existing tenant-not-found preview configuration.
- **Event messaging saved answers:** `202712220002_event_messaging_saved_answers.sql` (SHA-256 `eea60d6a14b64e6df33b6473a46fbe2dc10a8ad3205867684b56e242d4c05601`) was owner-approved, rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`, `iconn-multi-tenant`) on 2026-12-06 as managed version `20261206130553` (`event_messaging_saved_answers`). Verified empty RLS table, no direct application-role table/column access, two valid indexes, three validated cascade foreign keys, two generated parent IDs, service-only SECURITY DEFINER RPC with pinned path (body MD5 `32774d1bd7d968b2560fcc68b3a8e21e`) and actual service-role empty-list response. Existing chats/read states/signals, messaging RPC definitions/ACLs and non-internal parent triggers retained matching transaction fingerprints. **Do not replay.** No customer answers/messages, application deployment, SOURCE changes or native build occurred. Matching application must still be deployed; signed-in hosted UI remains unverified. Named messaging suite (28 checks) and desktop/mobile intercepted browser flow passed before installation. See `guides/event-messaging.md#shared-saved-answers`.
- **Judging panel dashboard repair:** `202712200001_assessment_panel_dashboard_alias.sql` (SHA-256 `a4e5993e31d09f313f69ccec4e0e589565485f31ac34a8f815ab5be2ba05a42b`) was explicitly owner-approved, rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-05 as managed `20261205121129` (`assessment_panel_dashboard_alias`). The existing dashboard's local `j` variable collided with its SQL alias (`42702`); only that variable and its references changed. Same live service-role REST read now returns the valid empty panel catalog. Body MD5 `615891b28d42ebde2090a83b7ff13a3b`; OID/owner/grants/security/defaults, nine dependencies, assignments and assessment revisions unchanged. **Do not replay or roll out the historical awards chain.** No customer writes, messages, provider actions or deployment ran. Signed-in tenant UI remains unverified, local preview has the separate tenant-not-found state, and production build crashed at Vite transformation. Matching application diagnostics need normal reviewed rollout. See `docs/judging-panel-access-repair.md`.
- **Attendee corrections and manual badges:** `202712170001_attendee_badges.sql` (SHA-256 `99c810ccdd5fc0f250faeb5865e5be639332cd52cd4761b2e78d08b7b629645a`) was owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`, `iconn-multi-tenant`) on 2026-12-04 as managed migration `20261204214150` (`attendee_badges`), after a rollback-only rehearsal. Verified both empty RLS tables with service SELECT only, four service-only SECURITY DEFINER RPCs with pinned paths, readiness true as service_role, two valid indexes, immutable receipts and the widened manual-badge print identity. Existing print-job triggers and five prerequisite function fingerprints were preserved. **Do not replay.** No customer edits, manual badge creation, print jobs, app deployment or native release ran. Backend deployment and signed-in capability checks remain separate; mobile must require literal `attendeeBadgesV1` and `canManage` true. See `guides/attendee-badges.md` and `mobile/ATTENDEE-BADGES.md`.
- **Mobile check-in analytics backend:** On 2026-12-04, independently verified Vercel deployment `dpl_Ahr8Vvdt839vjRvL4a6zyACb1fkc` as the active READY production target at analytics commit `2966d446b47d1ae1da9559d180dfd97abc1a1af5`. DEST already has migration `20261204092645` (`event_checkin_analytics`), both expected indexes, matching function-body MD5 `8606f072aced18168ed45cdf19934342`, and service-only execution. **Do not replay.** Live service-role RPCs passed for simple/complex attendance; production API denies absent/invalid auth with private/no-store. No backend enable flag exists. The separate native project owns foreground polling/UI and TestFlight updates; successful signed-in production API and native UI were not verified here. See `guides/event-checkin-analytics.md`.
- **PostgREST business-conflict codes:** `202712160001_postgrest_business_conflicts.sql` (SHA-256 `5af1e923a570aaa29ff22809b3a7b4c290261688e25c343ff0a29aac62e278e7`) was installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-03 as managed migration `20261203184138` (`postgrest_business_conflicts`), after a rolled-back rehearsal that confirmed owner, grants, SECURITY DEFINER and settings were unchanged for all 81 functions. It rewrote every explicit `ERRCODE='40001'` raise (163 raises) in live public functions to `PT409`, keeping bodies otherwise identical. Cause: PostgREST retries 40001 forever; `issue_sales_quote` (one session since 2026-12-02 14:43 UTC) and the `member_start_owner_fence` trigger (four `membership_billing_agreements` inserts) were looping at ~60 errors/minute. The loops stopped by themselves at 18:41 UTC when the new definitions took effect; no backend had to be terminated. A stale `issue_sales_quote` through real PostgREST now returns HTTP 409 `PT409` in under a second. Idempotent (a re-run converts nothing), but there is no reason to replay it. API adapters accept `PT409` alongside `40001`. Guard: `node --test scripts/migrationConflictCodes.test.mjs` (in the `test` suite) rejects new migrations raising 40001; historical files are listed in `scripts/migration-retryable-conflict-allowlist.json` and must not grow.
- **BNMS beta/pilot Xero recovery:** `202712140001_bnms_beta_invoice_operations.sql` (SHA-256 `a4544db36ce021147d5f7a7a7ebeca678b809ee1d29221fabd30f525e8810ed1`) was owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-03 as managed migration `bnms_beta_invoice_operations`, after a rolled-back rehearsal. It adds an immutable, operator-only per-payment clearance (post-queue Xero scan evidence) and a single-owner, non-reclaimable invoice ledger for the beta and pilot import cohorts. 21 clearances were recorded under owner approval; 18 of the 21 payments (£210.60) were posted and verified in Xero (one invoice and one payment each, PAID). Held: 2 payments need a Xero contact identity decision (name collision), and 1 payment's invoice outcome is uncertain (claim taken, no invoice found in Xero; never re-POST without owner review). **Do not replay.** The matching code in `api/_lib/accountingBnmsOctoberRecovery.js` needs deploying (as of 2026-12-03 production still serves `funnel2` @ `e31c5b80`, which lacks it); until then the live cron parks new beta/pilot collections as `GC_IMPORTED_RECOVERY_OUT_OF_SCOPE`. After deployment every new beta/pilot collection is still held as `GC_IMPORTED_CLEARANCE_REQUIRED` until an owner-approved post-queue Xero scan clearance is recorded for it. Tests: `node --test api/_lib/accountingBnmsOctoberRecovery.test.mjs`; `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/202712140001_bnms_beta_invoice_operations.test.mjs`.
- **Independent speaker award timings:** `202712130001_independent_speaker_award_timings.sql` (SHA-256 `80367540a52d158024916b7c59b447be642f01c0187ef3033761971fc6378868`) was owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-03 as managed migration `20261203142134` (`independent_speaker_award_timings`), after a rolled-back rehearsal (pooler password still rejected, 28P01). Coordinated rollout: one stale unfinished zoom-speaker-sync operation (old preview, 2026-12-01) was closed as failed, rollout set draining (managed `20261203142102`), paused inside the guarded install (advisory lock, no-replay check, md5 drift checks of the 5 patched/replaced functions), verified, then reopened at generation 6 (managed `speaker_rollout_reopen_after_award_timings`); pause lasted ~80s. Verified: 20 grant columns, `speaker_reward_states` check, event/complex-event/agenda lifecycle-version columns, both triggers, 3 indexes, `speaker_award_live_scope` (RLS, service_role SELECT only, 64 still-future scopes pinned), new RPCs service_role-only, legacy removal helper revoked, recognition/reactivation patches applied; grant (42), recognition (38), speaker voucher and speaker badge fingerprints unchanged. PostgREST serves the admin grants projection. **Do not replay.** Owner chose to reopen before production carries the new code: production keeps its older workers (compatible with current start/assignment-only settings) until the next release; the preview has the new code. Signed-in Speaker Awards UI not verified here. Run `npm run test:speaker-award-timings` separately. See `docs/speaker-award-timings.md`.
- **Manual Zoom attendance links:** `202712120001_attendance_manual_match.sql` (SHA-256 `a5fa4a4f7e52b355d1ae272d90e44cad9c497d32098d00956240ad67cf5057ce`) adds service-only, immutable admin links from unmatched Zoom participants to bookings (undo is recorded, never deleted). Owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-03 as managed migrations `20261203100413` (`attendance_manual_match`) plus `attendance_manual_match_service_grants` (revokes hosted default DELETE/TRUNCATE from service_role; folded into the source file), after a rolled-back rehearsal. Verified RLS on, 2 enabled triggers, service_role SELECT/INSERT/UPDATE only, 0 rows. **Do not replay** (guarded). Linking needs the matching app code deployed; no live recompute has run. Outcomes are rebuilt from stored Zoom facts through `replace_attendance_report_snapshot` (CPD awarded as usual, owner decision). See `docs/zoom-manual-attendance-links.md`.
- **Guest waiting-list sign-up:** `202712120001_guest_waiting_list_signup.sql` (SHA-256 `ba417de1a312b5671be56deaf233bfff70dc4040dfd60ab383e887233d0ec62d`) adds the `guest_self` registration source, hashed removal tokens, a 5-minute confirmation-delivery lease (retries never rotate a delivered or in-flight link) and service-only guest RPCs. Owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-03 as managed migration `20261203112529` (`guest_waiting_list_signup`), after a rolled-back rehearsal (guarded by an advisory lock, no-replay check and the prior `guard_waiting_entry_owner` md5). Verified: 6 new columns, widened source check, 2 unique indexes, 5 RPCs executable by service_role only, all 128 existing registrations/entries unchanged. **Do not replay.** Guest captcha uses the provider widget when `VITE_CAPTCHA_PROVIDER`/`VITE_CAPTCHA_SITE_KEY` match the server `CAPTCHA_PROVIDER`. Test: `npm run test:guest-waiting-list`.
- **Category organisation email policy:** `202712110001_category_organization_email_policy.sql` (SHA-256 `095f80c1b2ac0c1e727c0bd23195a0cb8a406e49216af0a2c014d2c2683cc1af`) was owner-approved and installed once on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-02 as managed migration `20261202200657`, after a rolled-back rehearsal (pooler password still rejected, 28P01). All 18 categories default enabled; eligibility functions are service-only; the preparation function is patched. No category, campaign or email changes. Do not replay. See `docs/category-organization-email-policy.md`.
- **Send Survey personal links:** `202612310051_registrant_survey_invitations.sql` (SHA-256 `29ec2ca489441b03f6b2e6bbf06aec3dff56429ab62f400ec8c2c7025aa712c5`) was owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-01 as managed migration `20261201104831` (`registrant_survey_invitations`), after a rolled-back rehearsal. The pinned pooler password was still rejected (28P01), so managed access was used. Verified: `certificate_survey_credential.registrant_delivery_id`, the three-way one-delivery constraint, delivery guard trigger, registrant branch in the delivery view and the 3 redemption functions, service-only grants; 1,744 existing credentials unchanged. Send Survey no longer fails closed for the missing column. Do not replay.
- **Campaign claim exit release:** `202712040001_campaign_claim_exit_release.sql` (SHA-256 `f15b49d745338ab9d8a196dd5032bac63991aeafd5c94ec0b1015de4743a08af`) was owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-01 as managed migration `campaign_claim_exit_release`, after a rolled-back rehearsal. It releases unsubmitted claims when a recipient leaves processing (trigger), restricts unsubmitted recovery to still-processing recipients, raises acceptance candidates to 100, and released 1,683 stale claims. Verified: trigger enabled, service-only grants, zero stale claims. Matching 5-way concurrent acceptance checks in `api/_lib/campaignAcceptanceRecovery.js` need the next deployment. Test: `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/202712040001_campaign_claim_exit_release.test.mjs`. Do not replay the cleanup expecting changes.
- **Badge templates, Print Stations and revoked-hub guard:** `202712010001_badge_templates.sql` (SHA-256 `8d4561b2…c6dbc2`), `202712020001_print_stations.sql` (SHA-256 `d6ed5bfc…6e62ad`) and `202712020002_print_station_assign_hub_active_credential.sql` (SHA-256 `1071d47a…18bcbe1b`) were owner-approved and installed together on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-11-30 as managed migration `20261130102840` (`print_stations_badge_templates_and_hub_guard`), after a rolled-back rehearsal. Owner approved amending Print Stations so the `GRANT print_hub TO supabase_realtime_admin` step is skipped with a notice (hosted Supabase reserves that role). The notice's "wake-ups unavailable" wording is wrong: hosted Realtime connects as superuser `supabase_admin`, so the grant is unnecessary; a live probe on 2026-11-30 joined `print_hub_job_signal` postgres_changes with a minted `print_hub` token ("Subscribed to PostgreSQL"), and the workspace `SUPABASE_JWT_SECRET` verifies on DEST. With owner approval, `SUPABASE_JWT_SECRET` was added (encrypted) to the Vercel Production and Preview environments on 2026-11-30; it takes effect from the next deployment, before which realtime-token returns 503 and hubs reconcile every 60s. Verified: tables/RLS, realtime publication, service-only guarded `print_station_assign_hub`, Role Access items hidden on all 43 non-Super Admin roles. The pinned pooler password was rejected, so managed access was used. Do not replay. `202712030001_print_staff_realtime.sql` (SHA-256 `13635f62…b333648`), amended to skip the same reserved-role grant with a notice, was owner-approved and installed on DEST on 2026-11-30 as managed migration `20261130103915` (`print_staff_realtime`) after a rolled-back rehearsal; verified role, RLS/policy, 4 triggers, publication and no anon/authenticated access. Do not replay.
- **Complex ticket Valid days:** `202712010001_complex_ticket_valid_days.sql` (SHA-256 `cc5d2f8d1e1aa55665399a979ec47e68f83ed61625ad41845a6aa3b798ff329c`) adds `all_days` (default true) and `valid_days` (local YYYY-MM-DD dates) to `complex_event_ticket_class`. **Applied to DEST on 2026-11-30** with owner approval (Supabase migration history name `complex_ticket_valid_days`, after a rolled-back rehearsal); verified columns/defaults/array check, all 31 existing tickets unchanged (all days), and PostgREST exposes both columns. NOT applied to SOURCE. Reads still tolerate the columns being absent. The single ticket→session rule (tracks AND days) lives in `shared/complexTicketSessionScope.js`; every consumer must use it. Tests: `node --test shared/complexTicketSessionScope.test.mjs`; `node scripts/run-isolated-tests.mjs node --test api/_lib/complexTicketDays.regression.test.mjs api/complex-event-sessions/publicTrackLinks.test.mjs`. Check-in admits a session token only while the ticket currently covers that session; earlier attendance is kept.
- **Admin unpaid membership cancellation:** `202702070001_admin_unpaid_membership_cancellation.sql` was owner-approved, rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-11-26. Service-only cancellation functions, the invoice-void receipt guard, three auxiliary triggers and retired-aware year/overlap protections were verified. The reported member and purchase retained matching before/after hashes; no cancellation, accounting request, email or app deployment ran. SOURCE was untouched. Do not replay this non-idempotent migration. Matching application code is required for the Membership-tab action; 30 isolated tests passed, but the production build exited with a segmentation fault and the signed-in deployed UI remains unverified.
- **Event email delivery tracking:** `202702010001_event_email_delivery.sql` was owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-11-26 via managed migration `20261126121412`, SHA-256 `1bebb5412ea8bf34a6ba4bc437fa7de22c10159c9cb9ba3f0175450914aec563`. Tracking started `2026-11-26T12:14:12.132632+00:00`. RLS, grants, indexes, source-matching RPCs, service-role stats and read-only PostgREST application-helper checks passed for the reported BNMS event. Event/settings/bookings/schedules retained matching before/after hashes; no emails, jobs or deployment ran. Authenticated endpoint/editor not verified without an authorized session. Separate `202702010002_event_email_resend_claim.sql` remains NOT applied and needs its own approval. Do not replay the ledger migration. See `docs/event-email-delivery-installation.md`.
- **Event funnel follow-up installation and activation:** The membership-entitlement and controlled-activation additions were explicitly approved, rollback-rehearsed against verified DEST and committed together on 2026-11-26 as managed version `20261126113157`. Do not replay either addition or the original 45-file release. At the owner's explicit "Activate with recorded waiver" approval, production release `1e06d6b14c72e6a7f85e1e4c6cc02759e04b4d65` was pinned with reader/worker versions `1`; both actual scheduled workers reported before and after worker enablement, then purchasing was enabled at `2026-11-26T21:10:23.623Z`. Independent SQL confirmed purchasing/workers/health true, no blocking reason, zero funnel orders and zero published entries. The unperformed authenticated sandbox checkout is recorded as `waived_not_tested`, not a passed test; no draft funnels were published or synthetic provider operations initiated. Worker authentication and release/health safeguards remain enforced. Future production releases need matching rollout verification or heartbeat expiry pauses checkout. The membership-offer runtime flag was later enabled with owner approval on 2026-12-01 (Production + Preview; same verified commit redeployed, so no rollout re-verification); see the activation doc. See `docs/event-funnel-activation-rollout.md` for evidence, source hashes and purchasing-only backout.
- **Guided workspace after onboarding:** `supabase/migrations/202712310003_getting_started_guide.sql` (two additive service-only tables) is written and tested on disposable PostgreSQL but NOT applied to DEST; it needs explicit owner approval. Until it is applied the banner stays hidden. Only tenants whose setup wizard finishes on the new code are enrolled (`tenant.onboarding_data.getting_started`). Sample removal is fail-closed: a new table that references sample events, members, organisations, resources or articles must be added to `DEPENDENCIES` in `api/_lib/sampleContent.js`. Check: `npm run test:getting-started`.
- **Signed agreement PDF reformat:** `202702040001_sales_agreement_final_pdf_history.sql` is written and tested on disposable PostgreSQL but NOT applied to DEST; it needs explicit owner approval. Quote/proposal PDFs already use the new layout on every render. Retained signed agreement PDFs switch only after the migration is applied and `scripts/reformat-signed-sales-agreements.mjs --target dest --apply` is run (dry-run against DEST found 1 agreement). Originals are never deleted. See `docs/sales-agreement-pdf-reformat.md`.
- **Opportunity task choice at creation:** `202702020001_sales_opportunity_task_choice.sql` (SHA-256 `020a51419c4e364764558887dc98d934ed123e44ec90990c15009b5a8cc19d5f`) is written and tested on disposable PostgreSQL but NOT applied to DEST; it needs explicit owner approval. Until applied, standard-task creation works and the lock is enforced by the API, but creating/linking a board from the New opportunity modal returns 503. See `docs/sales-opportunity-task-choice-rollout.md`.
- **Organisation membership year Replace:** `202701300001_organisation_membership_replacement.sql` was owner-approved and installed once on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-11-25 via managed migration access, deployment version `20261125140602`, SHA-256 `c4b1767f3ff0d557f79a8a33db51472ea09e8246c1bd52bb9a86423951f6c7b8`, after a rolled-back rehearsal. Lineage columns, the service-only journal and RPC, the guard trigger and the replaced-aware index/overlap predicates were verified, and no rows changed. The sandbox Xero/QuickBooks end-to-end Replace was not run (no sandbox tenant provided). Replace fails safely for 19 annual rows on `start_mode='immediate'` structures. Do not replay the source file. See `docs/organisation-membership-replacement-rollout.md`.
- **Cancelled card-plan Restart:** `202701290001_cancelled_card_plan_restart.sql` was owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-11-25 via managed migration access, deployment version `20261125090100`, source SHA-256 `82185266007176a852bb14ca7caf17b734df0d7653f44039f6250996e24c6a68`, after a rolled-back rehearsal (nothing persisted). Its Direct Debit prerequisite was confirmed installed by definitions, not replayed. Verified: provider/Stripe-subscription columns and provider check, card-aware evidence and linked-agreement functions, unique-anchor finalizer patch, service-only evidence grant. Read-only evidence: 5 of 16 Stripe-confirmed cancelled individual monthly card histories qualify; the other 11 lack term dates and fail closed (same rule as Direct Debit). No member, payment, invoice, agreement, email or Stripe action occurred; the signed-in Restart button was not verified. Do not replay the source file.
- **Project discussions schema:** `202701260001_project_discussions.sql` was owner-approved, rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-11-24 via managed migration access, deployment version `20261124170540`, SHA-256 `27b07b45a5f6f9c2dab193f4fade22681a6ad72f9bcfd3172a6d6830ca45ca7a`. Owner confirmed two-minute PITR; no separate backup or restore test was run. Service-only signatures, RLS, original data preservation and read-only PostgREST discovery passed. Do not replay the source file or historical prerequisites: installed definitions, not original filename versions, established their presence. No app deployment or customer/provider action occurred; the exact reported-board request and signed-in UI remain unverified. See `docs/project-discussions-schema-rollout.md`.
- **Event funnel schema:** All 45 funnel migrations were owner-approved, rollback-rehearsed against verified DEST and committed atomically on 2026-11-23 via managed Supabase migration access. Deployment versions are `20270123120001`–`20270123120045`; combined reviewed hash `ea07ea80966f064028e6ad5aa0555b2953791ab558d8e2781bcf3f4439306527`. Do not replay the source files or generic migration directory. Authoring/schema discovery and service-only/RLS checks passed; purchasing remains false and the application publishing blocker remains. This is not full feature activation. No live payment/email/worker was exercised. See `docs/event-funnel-rollout-preflight.md`. Direct pooler authentication still failed; managed access completed the installation without exposing credentials. The owner waived backup restore rehearsal; transactional DDL rollback was verified.
- **Unified booking invoices:** `202701220001_unified_booking_contract.sql` was approved and applied to verified DEST on 2026-11-19 using `scripts/apply-unified-booking-contract.mjs`, SHA-256 `6ef29240623d9f8f84fc73e95dbc2a400858f3cd23460290d840f9300ee3529a`. Actual-target rollback rehearsal and post-commit service-only/RLS verification passed; legacy attempt/billing row hashes and finalizer were preserved. SOURCE and live bookings/payments/invoices/emails were untouched. The normalized email unique index is ready, but rollout remains disabled with reader/worker versions 0. Verify compatible deployed readers/workers before separately approved activation; do not blindly replay this non-idempotent migration. See `docs/unified-booking-invoice-flow-audit.md`.
- **BNMS membership entry routing:** `202701210004_membership_post_grace_journey.sql` and the scoped configuration were applied to verified DEST on 2026-11-10 using `scripts/configure-bnms-membership-entry.mjs`, after a rolled-back rehearsal. Joining and post-grace destinations point to authenticated Continuing; ordinary renewal retains Renewing and public Getting Started is unchanged. Four authenticated paid-category copies now use saved history-aware schedule mappings; questions and due diligence remain unchanged. Student and Contact Us were not modified. Recoverable before/after evidence is retained in the service-only configuration audit table. Matching application rollout is still required for the separate post-grace route; local fixtures are not live authenticated verification. See `docs/bnms-membership-entry-routing-preflight.md`.
- **Corrected-booker creation fence:** Follow-on `202701050002_public_po_corrected_member_guard.sql` is also applied to verified DEST (2026-11-05), SHA256 `de3da3544651a6f73e78bc5ab66c5460d99ef873e616c3476d0c07755a6adb73`, via the correction runner's `--member-guard` mode. Legacy/stale purchaser-account creation now acquires the same group lock and rejects corrected groups before any member insert. Disposable SQL verified both booking types reject old and corrected-email creation while approved invoice generation still succeeds; production read-only checks confirmed the guard and corrected preview. No member, booking, invoice, payment or email writes occurred during this follow-on.
- **Audited public-PO booker corrections:** `202701050001_public_po_booker_correction.sql` was owner-approved and applied to verified DEST on 2026-11-05 with `scripts/apply-public-po-booker-correction.mjs`, SHA256 `57b5062dbb4fc4c8829466ada3d563ef2cd48a83ca7088d088ba000d616996cf`. No pending schema application for this feature. One separately approved correction was recorded without modifying its booking/member/payment records; no invoice or email was generated. Matching application code still needs merge/rollout; this task did not deploy. Original purchaser evidence remains immutable, correction and invoice approval share a lock, and older mail workers cannot claim corrected invoices. Verification: `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/publicPoBookerCorrection.test.mjs`; `node scripts/run-isolated-tests.mjs node --test api/_lib/publicInvoicePoBilling.test.mjs api/_lib/publicPoInvoiceEmail.test.mjs api/_lib/eventRegistrationMember.test.mjs client/src/components/events/PublicInvoicePoBilling.mounted.test.mjs`. Production read-only billing preview confirmed the corrected existing-member match and eligibility. Local signed-in UI cannot be verified against the legacy SOURCE tenant configuration.
- **iEdit knowledge indexing:** `202612310007_iedit_member_content.sql` was explicitly approved and applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-10-19 with `scripts/apply-iedit-member-content.mjs`; SHA256 `07d6a0b82bb7e26eb145f93a9899b5593d772c6bc388a87471d57f9ea1a93aee`. GFI's existing knowledge-source list gained only `iedit_page`, as approved. SOURCE was untouched; no migrations for this feature remain pending. Matching application release, provider-backed GFI-first backfill and deployed direct-board/original CEO-follow-up checks remain pending. Exact function guards, service-only grants and 33 triggers were verified; read-only GFI extraction yields 35 chunks at `/our-people`. See `docs/member-content-iedit-rollout.md` for evidence and rollout boundaries.
- **Unified Sales agreements:** `202610190001_sales_agreements.sql` applied to verified DEST (`lvmzliemqnieeoruhkik`) with `scripts/apply-sales-agreements.mjs`; SHA256 `40f0ca0e8cae41e913956d258975a3be10faffe659fcc8f93772c6ef7220c9c9`. SOURCE untouched; historical quote totals unchanged. Four service-only RLS tables and private `sales-agreements` bucket verified. No backfill, real signature, or live email test performed. Matching API/UI code still needs deployment. Signature evidence is version-bound; OTP proof is browser-held rather than a bearer-wide unlock.
- **CPD points recovery:** `20261123_event_cpd_points_safe_reprocessing.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) using `scripts/apply-event-cpd-points-reprocessing.mjs` on 2026-09-28. Service-only preview/confirmation/results RPC grants were verified. SOURCE was untouched, no replay was run, and no migration remains outstanding for this feature. Report UI uses a read-only preview before explicit confirmation; confirmed runs use the existing points outbox and ledger. Browser verification used intercepted fixtures, not live awarding.
- **Role Member Group Limits:** `supabase/migrations/20261209_role_member_group_limits.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-10-07 using `scripts/apply-role-member-group-limits.mjs` with reviewed SHA `dfa14fb96fcbeebc9604b68f0e3c1739a9c29bc6822a92be9fa37efc24a2f848`. SOURCE untouched; no migration pending. Existing roles remain unlimited. Deploy matching API/UI code; live membership actions were not exercised. The local preview uses legacy SOURCE and returns “Tenant not found”; isolated browser fixtures and disposable PostgreSQL checks are separate from live tenant verification.
- **Guest registration Organisation Groups:** `20261029120000_event_registration_member_groups.sql` applied and verified on pinned DEST (`lvmzliemqnieeoruhkik`) using `scripts/apply-event-registration-member-groups.mjs` on 2026-10-29 (SHA256 `40f351a635912e9d31768d606486c51077d9168f0f4ab261920a1fecd17ae5f6`). Single defaulted RPC signature and service-only grants verified; SOURCE and customer rows untouched. Matching UI/API awaits merge/release. API, mounted-modal and disposable PostgreSQL tests passed; signed-in live UI was not verified because workspace preview still uses stale SOURCE.

- **Membership structure handover:** `202701220001_membership_structure_handover.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-11-19 using `scripts/apply-membership-structure-handover.mjs`, combined reviewed hash `ce23c1dc57a056bc089563f69085cdad0062fdb94b78419188a108033b41a343`. GFI had three University versions, not two; after clarification the owner approved the oldest version ending 2026-07-31. That single end-date correction was rehearsed, audited and applied; the middle version still ends 2026-11-18 and the newest starts 2026-11-19. All other config fields/rows were verified unchanged; SOURCE, purchased terms and financial records were untouched. Atomic service-only saves and date guards are installed; merge/release the matching API/UI separately. `npm run test:membership-structure-handover` uses isolated fixtures, not live purchases; local authenticated UI remains unverified due to the legacy tenant-not-found preview. See `docs/membership-structure-handover.md`.

- **Simple-event total capacity:** `202701220001_simple_event_total_capacity.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-11-19 using `scripts/apply-simple-event-total-capacity.mjs`, SHA-256 `9cf03ac9d3c76c44db45be64b6d7cdf558c3d61299af718bb71c93fcda92f102`, after rollback-only rehearsal. Exact schema/function/trigger/grant checks and fresh PostgREST discovery/read-only capacity queries passed. All 200 existing events retained their capacity settings and row versions, receiving only legacy/null defaults; Leadership Conference 2027 was not converted. SOURCE was untouched; no live booking/payment/refund/message writers or deployment ran. Matching application rollout remains separate. This migration is **non-idempotent**: use its runner to verify a complete installation, never blindly replay it. See `docs/simple-event-total-capacity.md`.

- **Event support messaging:** `202712210001_event_messaging.sql` (SHA-256 `6cc56879059dc50558812e2dcae7027479a9b06806fed6cd0c90822266e4e863`) was owner-approved, rollback-rehearsed and installed once on verified DEST (`lvmzliemqnieeoruhkik`, `iconn-multi-tenant`) on 2026-12-06 as managed version `20261206025138` (`event_messaging`). Verified four private RLS tables, four service-only RPCs, five enabled triggers, valid indexes, ids-only signal publication and no `authenticator` membership in the dedicated signal role. Actual service-role readiness returns both flags true; existing parent trigger definitions preserved and all four new tables empty. **Do not replay.** No application deployment, customer messages, import, provider send or native build occurred. Matching deployed API/web and authenticated hosted realtime checks remain separate. Speaker agenda enrichment is implemented using existing fields; all required speaker columns were verified on DEST and no speaker migration is needed. See `guides/event-messaging.md`, `mobile/EVENT-MESSAGING.md` and `mobile/CONFERENCE.md`.

- **Single-ticket conference QR:** `supabase/migrations/202712220001_complex_booking_qr.sql` (SHA-256 `da4f1b83ecad77c0187ee5636b732d0d5a80029ac43f3e30ad9a45e6014aa468`) was owner-approved, rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`, `iconn-multi-tenant`) on 2026-12-06 as managed version `20261206101028` (`complex_booking_qr`). Preflight corrected extension qualification and the text-to-UUID ticket-class comparison; the updated disposable PostgreSQL fixture passed. Verified empty private identity table, RLS, four valid indexes, enabled immutable guard, three service-only SECURITY DEFINER RPCs with pinned paths, actual service-role readiness true and SELECT-only direct table access. Transactional before/after hashes preserved all 77 bookings, 603 legacy session-code/attendance rows and parent triggers. **Do not replay.** SOURCE, attendance, print jobs and providers untouched; no application deployment or native build ran. Matching deployed backend/web, signed-in capability and native/physical badge verification remain separate. Clients require literal `bookingQrV1`; see `mobile/SINGLE-TICKET-QR.md` and `guides/single-ticket-qr.md`.

# Membership Management Platform

- **Delegate Conference API:** `/api/mobile/conference` provides own attendee registrations, today's QR cards, scoped simple/complex agendas and the next timed item. Existing My Tickets access applies, independently of desk permission. GET never prepares QR identities; POST `prepare-ticket` reuses strict existing admission identity helpers and rechecks ownership/settings/scope. No new migration, customer-data mutation, deployment or native build was performed. Native implementation remains in the separate mobile project; contract: `mobile/CONFERENCE.md`; reference: `guides/delegate-conference.md`; isolated regression: `node scripts/run-regression-suite.mjs delegate-conference`.

- **Mobile Check-In Desk RBAC:** `events.mobile-checkin-desk` and fresh `GET /api/auth/mobile-access` discovery are implemented. All bearer requests to `/api/admin/event-checkin` additionally require the dedicated permission before dispatch; existing web/action/event checks remain. Owner-approved migration `202712190001_mobile_checkin_desk_access.sql` (SHA-256 `94614720e102e37b671400f984d5d791e2de0f7f2673d2424de41afb2f88dfaf`) was installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-05 as managed `20261205115236` (`mobile_checkin_desk_access`), after rollback-only rehearsal. Verified active Events child, 43 ordinary roles denied by default, all 7 Super Admin records unchanged, enabled future-role trigger, pinned invoker helper with no anon/authenticated/service execution. Unrelated role fields/exclusions, existing tree and prior role triggers/security were preserved. **Do not replay.** Intended staff need explicit grants through existing Role Access before backend rollout; no staff grants, deployment or native build ran. No role-name bypass for member-role administrators; validated tenant-user admin authority is unchanged. Mobile-agent contract: `mobile/MOBILE-ACCESS.md`; main reference: `guides/mobile-checkin-access.md`; regression: `node scripts/run-regression-suite.mjs mobile-checkin-access`. Native chooser/Conference placeholder/route guards/cache clearing remain the separate mobile project's responsibility.

- **Complex-event multi-ticket identity and review holds:** Owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-05 as managed migration `20261205105038`, `complex_ticket_identity_with_order_review_holds`, atomically combining `202712180001_complex_event_ticket_identity.sql` (SHA-256 `c4f93bb2bbf4155262427c66b8ba39d8e7bcaff8180d5fb2a8a86209dee4ea64`) and `202712180002_event_funnel_order_review_holds.sql` (`a0ad83511727902b2ef4035d7aae166a15c190fd6ce439efbec88840817a1252`). Rollback-only rehearsal and independent post-commit verification passed: all 67 booking rows unchanged, new unique index valid, three guards enabled, RLS and service SELECT-only review receipts; Sales security and original finalizer/worker fingerprints preserved. Owner explicitly chose to hold three existing payable account orders (£733 total); snapshots/amounts/states remain unchanged, retry schedules are held, and both worker and browser-driven finalization are blocked. Global workers/purchasing remain enabled. **Do not replay or automatically release the holds.** Application deployment and explicit review/release remain separate; no bookings, invoices, confirmations or deployment were created. See `guides/complex-event-ticket-identity.md`; suites `complex-event-ticket-identity` and `event-funnel-order-review-holds`.

- **Complimentary Membership report:** page `/ComplimentaryMembershipReport` (same gate as Event Registration Report: admin + `events.event-report`; selectable in Portal Menu Management) lists every event-funnel complimentary membership. `202712100001_event_funnel_membership_revocation.sql` (SHA-256 `652ac281b51dad99e6a476c973049974ba399a495d562813fe0ccbcfc45a3650`) adds the service-only report context RPC (events, booker, funnel) and administrator revocation (withdrawal reason `admin_revoked` plus an immutable who/when/why record; redeemed, reserved or already-withdrawn benefits are refused). Owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-02 as managed migration `20261202151735` (`event_funnel_membership_revocation`), after a rolled-back rehearsal on DEST. Verified: widened reason check, RLS on, immutable trigger enabled, service_role SELECT only, RPCs not executable by anon/authenticated, 0 revocations, the 1 existing entitlement unchanged (row hash matched), report RPC returns events/booker/funnel through PostgREST. **Do not replay** (guarded). The page and Revoke need the matching app code deployed. Tests: `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/202712100001_event_funnel_membership_revocation.test.mjs`; `node --test api/reports/complimentary-memberships.test.mjs tests/complimentary-membership-report.browser.test.mjs`.

- **Funnel membership email ledger:** `202712090001_event_funnel_membership_email_ledger.sql` lets signed-out bookers (and attendees without a single member record) accept an individual-tier complimentary membership recorded against their email; the matching member claims it once when a period is reserved or created. No member records are created. Organisation tiers still need a signed-in member. Owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-02 as managed migration `20261202125809` (`event_funnel_membership_email_ledger`), SHA-256 `d95f49ff19897b7057a2420c142455bc9e7809e8d6f8fbe2e1041fc7188c8ad2`, after a rolled-back rehearsal on DEST. Verified: readiness true (service_role only), both columns, constraints and indexes, claim function not executable by service_role/anon/authenticated, the 1 existing entitlement unchanged. **Do not replay** (guarded). Takes effect for guests once matching app code is deployed. Test: `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/202712090001_event_funnel_membership_email_ledger.test.mjs`.

- **Funnel per-checkout cancellation view:** `202712080001_event_funnel_session_orders.sql` (SHA-256 `a60be44ab8cc429145f01c3b08085a5ff608862cf46ed3b3320630dc5f1ce13d`) adds a read-only, service-only `event_funnel_session_orders` listing of every checkout in a journey for the admin registration report and cancellation review. Written and tested on disposable PostgreSQL, **NOT applied to DEST**; needs owner approval. Until installed, admin views fall back to the single-checkout display. Refunds/cancellations were already per order. See `docs/event-funnel-staged-checkout-rollout.md`.
- **Cancellation ticket swap:** `202712130001_cancellation_ticket_swap.sql` (SHA-256 `8843b5830afbe8c64a282e0900690c53f80611193cd52af4cb306d65cfe201ea`) adds 8 `swapped` outcome columns on `booking_cancellation_request` and the service-only, locked `swap_cancellation_request_ticket` RPC (same base price, shared commercial capacity, funnel/allocation bookings rejected, no financial changes). Owner-approved, rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-03 as managed migration `20261203114807` (`cancellation_ticket_swap`). Explicit anon/authenticated revokes for the price helper were added to counter hosted default grants and tested with matching default privileges. Verified all 8 columns, both functions executable by service_role only, unchanged capacity function, matching before/after hashes for all 223 requests, 6,054 standard bookings and 60 complex bookings; PostgREST reload notified. All 11 isolated swap/API/PostgreSQL tests passed. SOURCE untouched; no live swaps, emails, payments or provider changes ran. **Do not replay** (installation used an advisory lock, no-replay and prerequisite-drift guards). The original readiness check is database-only; the purchase-verification follow-up below needs matching application code. Signed-in live UI was not exercised.
- **Swap purchase verification:** `202712130002_cancellation_ticket_swap_purchase_context.sql` (SHA-256 `67a18e75eb8e86af2a86478040cd715db59ba75f90279650bc55298c855b5751`) was owner-approved, rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-03 as managed migration `20261203115840` (`cancellation_ticket_swap_purchase_context`). Adds one STABLE SECURITY DEFINER function returning only two purchase-provenance booleans for a tenant-scoped cancellation request, executable by service_role only; no table permissions were widened. The protected `event_funnel_order_booking` table is intentionally unreadable by service_role: use this function, never direct reads or a permission-error fallback. Updated `api/_lib/cancellationTicketSwap.js` uses it for options and execution preflight; **deploy the updated application to activate the fix**. Live read-only service-role call succeeded for the reported request; request/booking hashes, protected-table ACL and original locked swap function were unchanged. All 13 isolated API/PostgreSQL checks passed, covering private table reads, cross-tenant/source isolation, role grants, missing/malformed RPC results and preserved exclusions. SOURCE untouched; no real swap, email, payment or provider action ran. PostgREST reload notified. **Do not replay** (guarded install); signed-in deployed Swap UI remains unverified.

- **Funnel mid-journey checkout steps:** `202712070001_event_funnel_staged_checkout.sql` (SHA-256 `f6d1bed94cc3df8e5d530f1a53b7bb629e52a49c1bd5a0ff69dd302024649e03`) was owner-approved and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-01 as managed migration `20261201173824` (`event_funnel_staged_checkout`), after a rolled-back rehearsal on DEST (all 9 pre-install function md5s restored afterwards). Install was guarded by an advisory lock, a no-replay check and exact-md5 drift checks of the 9 patched functions. Verified read-only: `event_funnel_settled_line` (RLS on, no anon/authenticated/service_role grants, immutable trigger enabled), `event_funnel_staged_checkout_ready()` returns true (service_role only), finalizer wrapper service-only with the renamed unstaged finalizer internal only, and both new unique indexes. 32 sessions/5 orders unchanged, 0 settled lines. SOURCE untouched; no bookings, payments or emails. Publishing funnels with a Checkout step no longer fails with 409 once matching app code is deployed. **Do not replay** this migration (it is non-idempotent and its guards refuse a second run). See `docs/event-funnel-staged-checkout-rollout.md`.

- **Funnel automatic release adoption:** `202712060001_event_funnel_release_adoption.sql` (SHA-256 `9bcac7498ed66172a51bc8ef338ef0a4ea2ef2424598d713b665064adcd3db7a`) was owner-approved, rollback-rehearsed and installed on verified DEST on 2026-12-01 as managed migration `20261201155554`. Production deploys no longer need manual `verified_release` updates: the authenticated production funnel workers adopt their own commit when workers are enabled, versions are 1 and the schema is complete; a release replaced within 10 minutes is not re-adopted. Each adoption is logged in `verification_evidence.releaseUpdates`. See `docs/event-funnel-release-adoption.md`. Do not replay.

- **Funnel Archive/Delete:** `202712050001_event_funnel_lifecycle.sql` (SHA-256 `1b86e74dcdf6d50bf0099a7ac39dcd2cdffd8426949e6cd4a803e6428165ef1d`) was owner-approved, rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-01, packaged version `20271205120001` / provider version `20261201142112` (`event_funnel_lifecycle`). SOURCE untouched; no funnel was archived/deleted. All 8 definitions, 14 versions and 3 event links retained pre-install hashes; session/order counts remained 32/5. Nullable archive column, enabled delete guard, service-only grants and read-only REST column/RPC discovery passed. Archive is library-only by owner choice; published routing, dependencies and booking history remain unchanged. Restore is in Archived; Delete allows only unused, never-published drafts. Matching app code still needs publishing; signed-in UI unverified. See `docs/event-funnel-lifecycle-rollout.md`. Do not replay this migration or the historical base batch.

- **Opportunity owner identity compatibility:** `supabase/migrations/202701240001_opportunity_owner_identity.sql` is prepared, **not applied to DEST or SOURCE**. Both the API and deployed guard were confirmed to reject unified staff IDs without a legacy user row; the exact reported GFI session was not inspected. The fix preserves principal kinds/IDs, customer contacts, permissions and collaborator scope. Use the offline-default, DEST-pinned `scripts/rehearse-opportunity-owner-identity.mjs` for reviewed preflight/rehearsal/verification; it has no commit mode. Live schema installation requires separate approval before releasing dependent code. See `docs/opportunity-owner-identity-rollout.md`. No customer writes, messages, payments or deployment were performed.

- **BNMS organisation domains:** Restored the absent optional `verified_domains` organisation List field in verified DEST on 2026-11-12 using `scripts/restore-bnms-verified-domains.mjs`. Exactly one active BNMS definition was confirmed read-only afterward; no domain values or layout settings were written. Admin maintenance: CRM → Organisations → organisation → Overview → Edit → Custom Fields → Verified Domains. See `docs/bnms-verified-domains-restoration.md` for evidence and isolated-test boundaries.

- **Optional form invoice checkout:** `202701200006_form_invoice_orders.sql` was applied to pinned DEST (`lvmzliemqnieeoruhkik`) on 2026-11-11, SHA256 `c5232602f77eed5aefcf79e6b2a9079a5aa4eb20ffbf08374a87f16238f6e0c0`. Readiness version 1, service-only access, enabled triggers, preserved cart grants and unchanged card-payment/release protections were verified before commit. SOURCE and existing form settings were untouched; no live orders, invoices or emails were created. Deploy matching application code before enabling Pay by invoice on a Payment field. This ordinary-order Xero flow confirms stock immediately but remains unpaid; membership schedule payment rules are unchanged.

- **CPD merge lifecycle follow-on:** `202701190003_cpd_transferred_lifecycle.sql` was also applied to verified DEST on 2026-11-11. The current three-file runner hash is `2aa09970769e2d05fb2306d7b8adeabf6026d8864bb120103d5884f116637302`. This aligns linked corrections/manual awards with organisation-based tenancy and preserves replay for third-party-booker awards after source anonymisation. No live merges or ledger rewrites were performed.

- **Member merge CPD ownership:** `202701190001_member_cpd_ownership.sql` and `202701190002_cpd_organization_tenant_scope.sql` were applied to verified DEST on 2026-11-11 using `scripts/apply-member-cpd-ownership.mjs --apply --review-sha256=e7f373a0e1f82d6d2edf7b093bc81f22268e12f1c6f6cebcb2cd5bb5613dbafb`. Service-only grants were verified; no live member merges or ledger rewrites were performed. SOURCE is unchanged. Matching application code still requires merge/rollout. Verify with `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/memberCpdOwnership.test.mjs api/admin/members/merge.test.mjs` and `node --test tests/member-merge.browser.test.mjs` (synthetic browser APIs only). The workspace root preview has an existing tenant-not-found error; it does not establish signed-in live verification.

- **Public complex-event ticket loading:** `202612310005_ticket_selected_member_audience.sql` was owner-approved and applied to verified DEST on 2026-11-10, SHA256 `1df3da1ce2fe2d94a69fb15cfd09c01137532f2c183f5f2e7e7db5d65c05ff33`. Missing audience columns caused GSF list/detail 503s; both live endpoints returned 200 after schema installation. Existing settings were not backfilled; SOURCE untouched. Retryable-error UI/API changes require merge. No live registrations, payments or emails were attempted.

- **Form bundle stock:** `202701200001_form_bundle_stock.sql` applied to verified DEST on 2026-11-06, SHA256 `62a10142ef34e6401925746e319bf7199c9b11b7a2e8cb1bbecdd7425d9ddfc7`; SOURCE untouched. Matching code awaits merge. See `docs/form-bundle-stock-implementation-status.md` for semantics, verification and provider-test limitations.

- **CPD signature images:** Image and draft-cleanup migrations `202701190002` / `202701190003` applied to verified DEST on 2026-11-06; SOURCE and existing template content unchanged. Matching code awaits merge/release. See `docs/cpd-certificate-signature-images.md` for exact hashes, retention policy and isolated/deployed verification boundaries.

- **Per-ticket guest accounts:** `202612090013_ticket_guest_accounts.sql` was approved and applied to pinned DEST (`lvmzliemqnieeoruhkik`) on 2026-10-30 using `scripts/apply-ticket-guest-accounts.mjs`, SHA256 `8e927a6ffadc3180a01ef71c6ddc8a18336c1f15d5a4f3f5df155fcd30b85332`. Default-off column, exact provisioning-function changes, retained service-only grants, purchase RLS, unchanged existing ticket/purchase records, and API schema readiness were verified. SOURCE was untouched. No accounts/bookings were created and no emails were sent. No migration remains pending for this feature; matching application deployment and live signed-in UI verification remain separate.

- **Exhibition inventory:** `202610260001_sales_exhibition_inventory.sql` applied to verified DEST `lvmzliemqnieeoruhkik` using `scripts/apply-sales-exhibition.mjs`, SHA256 `a79ca77d4c1a14621d7e6ca00adf2ecbf0b84c7c46fafa2c5b6669f3569388ab`. Historical quote totals unchanged, service-only mutation checks passed, SOURCE untouched. No pending feature migration. Matching application code needs merge/release; no live sales, notifications or deployment performed. See `docs/sales-exhibition-integration-contract.md` for verification boundaries.

- **Campaign archive/delete rollout:** `supabase/migrations/202612310006_campaign_lifecycle.sql` was applied to pinned DEST (`lvmzliemqnieeoruhkik`) on 2026-10-19 using `scripts/apply-campaign-lifecycle.mjs`, reviewed SHA `f4be05d8b3dd50d78883982f25084424e1bc9800b6b456b79bddac64c7457ec8`. Live REST readiness and summary were verified. No campaigns were archived, restored, deleted or sent; SOURCE was untouched. Disposable PostgreSQL, API and UI fixtures are separate from signed-in deployed verification. See `docs/campaign-lifecycle-rollout.md` for retention rules, test commands and rollout order.

- **Form Submission Email Alerts:** `supabase/migrations/20261210_form_submission_alerts.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-10-07 using `scripts/apply-form-submission-alerts.mjs`, SHA `1c79528853230000ceb2a677f41dc1849ab9711158be0689c0594e8a50dfb476`; private grants/RLS verified, SOURCE untouched. No migration remains pending for this feature. Settings default off and live separately from Form copies/versions and template-driven Emails. Delivery is a service-private transactional queue processed by `/api/cron/form-submission-alerts` using fail-closed CRON_SECRET authentication. Provider ambiguity is terminal `attention`, not automatic resend. Capability tokens are fragments, sent to the reader in a header, hashed in storage and valid only after recorded delivery. Files without exact submission-scoped private ownership are unavailable; tenant-wide legacy upload references are not ownership evidence. Verification uses isolated database/API/browser fixtures, not live email or authenticated production UI. Production deployment still requires confirmation.

- **Historic CPD certificates:** `20261208_historic_cpd_certificate.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) using `scripts/apply-historic-cpd-certificate.mjs` on 2026-10-06. SOURCE was untouched; service-only grants and an empty initial designation table were verified. No template was automatically selected and no feature migration remains pending. Deploy matching code; administrators can then designate an active template. Local PostgreSQL concurrency checks and isolated browser fixtures verified member/admin PDF preview and downloaded text. The unmodified local preview reports “Tenant not found”; this is not authenticated live-tenant verification.

- **Resumable campaign preparation (production schema repair):** `migrations/20261001_campaign_preparation.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) with `scripts/apply-campaign-preparation.mjs --apply --review-sha256=623d843dda5530847d78ab2464d83883931d44f422af46ff382262e202a51784`. The runner verified all 112 existing campaign rows and row versions unchanged. PostgREST schema was reloaded; read-only catalog and OpenAPI checks confirmed the exact seven-argument `campaign_preparation_begin` contract, step/read RPCs, five RLS staging tables, indexes and promotion guard. Data-access RPCs are service-only. `20260901_campaign_event_survey_context.sql` columns already existed and were not reapplied. No migration remains outstanding for this preparation repair; SOURCE was untouched and no begin/resume/process/send or cron was invoked. This is schema verification, not an end-to-end send test. External DEST migrations are not installed by Vercel deployment or automatically by the current post-merge script: review the matching runner's offline SHA output and explicitly apply before deploying dependent code; never substitute the workspace SOURCE database.

- **DD field-mapping recovery:** `20260901_workflow_log_delivery_key.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-09-30; SOURCE untouched. Deploy matching workflow-log correlation and completed-claim reconciliation code. The incident-specific `scripts/reconcile-gsf-dd-fanout-15e1c506.mjs` was applied after its guarded dry run: acknowledged 21 already-satisfied DB-only outcomes without workflow replay, leaving the application Approved and all 28 mapping outboxes completed. This is reconciliation, not proof of uninterrupted original execution. The separate `registered_all_countries` boolean mapping mismatch was not changed.

- **Anonymous survey completion:** `20261127_anonymous_survey_completion.sql`, `20261128_survey_response_policy_lock.sql` and `20261129_survey_completion_member_tenancy.sql` were applied to verified DEST (`lvmzliemqnieeoruhkik`) using `scripts/apply-anonymous-survey-completion.mjs` (follow-ons use `--policy-lock` and `--member-tenancy`) on 2026-09-30. SOURCE was untouched; no live survey settings, historical entitlements or responses were rewritten. Completion and retries are service-private and contain no response linkage; enhanced invitation completion leaves `response_id` null. Database row locks fence acceptance against first-response policy edits/publication, and published snapshots are immutable. Member tenancy matches session resolution: direct tenant takes precedence, otherwise organisation tenancy is checked under lock. Disposable PostgreSQL tests exercise real nested answer insertion, rollback, concurrent retries, acceptance-versus-policy/publication races and inherited/cross-tenant membership. Deploy matching code; none of these migrations remains outstanding.

- **Form archiving:** `20261126_form_archive.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-09-30. Forms can be archived without deleting submission history and restored as inactive. SOURCE was untouched; no forms were archived or restored during implementation. Deploy matching code. Focused API tests and fixture-based browser archive/restore checks passed.

- **Public application-link compatibility:** `20261125_legacy_public_application_links.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-09-29. It restores record-ID-link applications for seven reviewed public GFI forms (Partner Full Application, University Full Application, Freelancer membership, PoC Join, Individual, Partner Individual Join, HoS Join). SOURCE was untouched. Deploy matching code; existing submissions were not replayed or rewritten. Login-required forms and account-security fields remain protected.

- **Campaign attendee survey invitations:** `20261122_campaign_survey_delivery.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-09-29. The campaign delivery ledger, shared invitation delivery view and service-only submission privileges were verified. SOURCE was untouched. Deploy matching code and send a new campaign/test email to obtain attendee-authorised links; previously sent ordinary assignment URLs remain unchanged. No emails or survey responses were created during verification.

- **Speaker award records:** `20261124_speaker_recognition.sql` and `20261124_speaker_recognition_history.sql` were applied atomically to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-09-29 using `scripts/apply-speaker-recognition.mjs`. Service-only RPC/history privileges and the private certificate bucket were verified. SOURCE was untouched; no awards, PDFs or emails were issued during migration, and no feature migration remains outstanding. Certificate issuance excludes events already started at migration time. Browser verification used isolated fixtures with real PDF bytes; the local tenant preview still reports “Tenant not found,” so this is not authenticated deployed verification. The attendee CPD history certificate feature remains separate.
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## BNMS alpha import: historical invoices are mandatory
- The future alpha import must include verified existing historical Xero invoice links for every imported historical GoCardless payment. Missing or ambiguous matches block completion; never skip them silently or describe a provider-only import as complete.
- Alpha tooling must call `assertHistoricalInvoicesComplete` in `scripts/bnms-dd-beta-invoices.mjs` against the **full** historical-payment set. The gate requires exact history/member/tenant/payment identity coverage and unique invoice/payment identities, not just equal counts.
- Alpha-specific read-only discovery and held-adoption runners now exist: `scripts/run-bnms-dd-alpha-review.mjs` and `scripts/run-bnms-dd-alpha-adoption.mjs`. The latter requires separately reviewed schema/data hashes; it never releases collections. The user approved the FUTURE held 2026-10-01–2027-09-30 term: unknown prior entitlement stays explicitly unknown and unchanged, not inferred and not a blocker to this separate unpaid future term. Invoice lookup verifies exact payment reference, contact ownership, amount, currency and period; invoice numbers alone are not unique. Preserve immutable source evidence and collection holds. Run discovery through its DEST bootstrap, not the implementation module directly.

## Embedded GoCardless regression checks
- `node --test client/src/lib/formEmbedRuntime.test.mjs client/src/components/canvas/blocks/formEmbedResize.test.mjs client/src/components/gocardless/goCardlessDropin*.test.mjs` checks intrinsic sizing, payment reservations, Canvas reflow, and handler/script cleanup.
- `npx tsx --test client/src/components/gocardless/GoCardlessDropinFlow.test.jsx` checks the mounted wrapper, including StrictMode, failure/retry, delayed load cancellation, and flow replacement.
- `npx playwright test --config=playwright.task-4517.config.mjs` exercises the real Canvas renderer and embedded form using provider-shaped browser fixtures. Provider requests and all unexpected writes are blocked; it does not verify a live or sandbox mandate. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` if the configured browser is unavailable.

## Run & Operate
- **Guest association multi-value filters:** `supabase/migrations/202612090014_registration_association_multi_values.sql` was owner-approved, rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-11-27 via managed migration `20261127130444`, SHA-256 `e5653bea10799ba958a3aa871df49d39ee967b73ca1fdca47ca8da5214eed49d`. Exact prerequisite definitions through `202612090011`, service-only grants and actual role execution were verified; existing provisioning/booking functions were preserved. SOURCE, event settings, registrations and accounts were untouched; no checkout, payments, messages or deployment ran. The owner explicitly waived event discovery/search checks and will verify manually. No feature migration remains pending; matching editor/API release is separate. Do not replay this migration or the initial-only `apply-registration-association-migrations.mjs`. Offline hash/approval-guarded payload builder: `scripts/registration-association-multi-values-release.mjs`. Evidence and isolated test commands: `docs/registration-association-multi-values-installation.md`.
- **Self-service publication imports:** Required `supabase/migrations/20261125_publication_import.sql` is prepared, **not applied to DEST or SOURCE**. It was verified only in disposable local PostgreSQL. After explicit approval, use the offline-default `scripts/apply-publication-import-migration.mjs` and its reviewed hash against verified DEST before releasing the matching API/UI. No production deployment/import/email was performed. See `docs/self-service-publication-imports.md` for limits, recovery, testing and rollout.
- **Certificate survey invitations:** `20261121_certificate_survey_grants.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) using the hash-pinned runner on 2026-09-28; SOURCE was untouched. Service-only tables and submission RPC grants were verified. Deploy the matching code, save the event-wide certificate email selection, and insert `{{event_survey_list}}` in the selected template to use attendee-specific no-login survey invitations. No emails, invitations, or survey responses were created during setup.
- **Outlook OAuth repair:** `20261121_outlook_health_columns_repair.sql` was approved and applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-09-23 with `scripts/apply-outlook-health-columns-repair-migration.mjs`. All three health columns and the constraint were verified; six existing connections remain. SOURCE was untouched. No repair migration remains pending; deployed callback/UI rollout and interactive GSF OAuth/status verification remain separate. See `docs/outlook-oauth-repair-verification.md`.
- **Demo Print Stations:** Owner-approved migration `202712240001_demo_print_stations.sql` (SHA-256 `48b9c47b2ad9158bc510e0ee1e16e91aaeb13ecacd9a8f81719d0941a97e6a8c`) was rollback-rehearsed and installed on verified DEST (`lvmzliemqnieeoruhkik`) on 2026-12-06 as managed `20261206145023` (`demo_print_stations`). **Do not replay.** Both safety triggers are enabled; trigger helper execution is denied to application roles and service-only readiness returns true. Mode is immutable; Demo stations never receive hardware or print jobs/printed receipts. Existing station/job row hashes, print functions/ACLs and original triggers were preserved. SOURCE was untouched; no Demo station, deployment, attendance or print request was created. Matching web/backend release remains required. See `docs/demo-print-stations.md`.
-   **Run Dev Server:** `npm run dev`
-   **Startup is application-only:** Run / the default `Project` workflow starts only `Start application`. Regression suites are deliberate separate workflows. The production relationship check is never an automatic validation.
-   **Testing modes:** see [guides/testing-modes.md](guides/testing-modes.md) for isolated logic tests, disposable PostgreSQL integration tests, and explicitly opted-in read-only production smoke checks. Use guarded `npm test`, `npm run test:form-processing`, or the named `test:*` workflows; raw legacy test examples below do not establish isolation. Credentials never authorize live writes or provider effects.
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Member CPD access:** `scripts/seed-member-cpd-role-access.mjs --apply` seeded `cpd.member_cpd` under CPD in verified DEST on 2026-09-21; no schema changes, role-exclusion changes, or automatic portal menu inserts. SOURCE was untouched. Seed replay/preservation tests run with `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test scripts/seed-member-cpd-role-access.test.mjs`. Menu select/save/reopen fixtures run with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=$(command -v chromium) npx playwright test --config=tests/portal-menu-cpd-persistence.config.mjs`; these use mocked data, not authenticated deployed verification.
-   **Migrations:** target `DEST_DATABASE_URL` (pooler) only. Do not assume SQL is idempotent: the simple-event total-capacity migration is explicitly non-idempotent. Most migrations have a matching `node scripts/apply-*.mjs` runner; inspect its state/hash guards before applying anything by hand.
-   **Member Group dashboard history:** `20261115_member_group_membership_history.sql` was applied to verified DEST (`lvmzliemqnieeoruhkik`) using `scripts/apply-member-group-membership-history.mjs` on 2026-09-21. Authoritative coverage begins at `2026-09-21 13:26:17.939509+00`; earlier totals are unavailable and baseline memberships are not joins. Post-commit verification found 3,939 baseline intervals and 65 retained groups, with source consistency confirmed. SOURCE was untouched; the runner does not insert a Supabase CLI migration-history row. Historical member filters use current attributes, not historical attribute snapshots. Run isolated database tests with `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/memberGroupMembershipHistory.test.mjs`.
-   **Audience preview/category safety:** `202609200001_delete_communication_category_preserve_campaigns.sql` was explicitly approved and applied to verified DEST on 2026-09-20 using `scripts/apply-delete-communication-category-preserve-campaigns-migration.mjs` (SHA-256 `b0e8c67d6e0227aafd32a8061c18757105152c4ee880d5d18e83a53969d26b48`). This supersedes the SQL file's original pending-approval comment; SOURCE was untouched. All eight columns and both service-role-only functions were checked after commit. The runner does not insert a Supabase CLI migration-history row: use its read-only `--preflight` and actual schema, not history alone. No categories were deleted or campaigns sent. Isolated preview checks: `node scripts/run-isolated-tests.mjs node --test api/audience-lists/preview.test.mjs api/email-campaigns/categoryDeletionSafety.test.mjs`; disposable SQL checks: `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/deleteCommunicationCategoryPreserveCampaigns.test.mjs scripts/apply-delete-communication-category-preserve-campaigns-migration.test.mjs`. Browser fixtures use `tests/audience-list-preview.config.mjs`; fixtures are not authenticated deployed verification.
-   **Public Invoice / PO:** `202607200001_public_invoice_po.sql` must be applied before deploying the matching booking/report code. It is prepared, not live-applied in this implementation. Run `node scripts/apply-public-invoice-po-migration.mjs` for the review hash; its explicit `--apply --review-sha256=<hash>` mode is pinned to DEST with verified TLS. All events remain default-off. Isolated API checks: `node scripts/run-isolated-tests.mjs --shell "node --test api/_lib/publicInvoicePo.test.mjs api/public/public-invoice-po.handlers.test.mjs api/reports/public-invoice-po.test.mjs client/src/lib/publicInvoicePo.test.mjs"`. Disposable PostgreSQL/capacity checks: `node --test supabase/migrations/publicInvoicePoMigration.test.mjs`. Fixture browser checks: `npx playwright test --config=playwright.task4575.config.mjs`.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Inclusive relationship reports:** `node scripts/apply-inclusive-relationship-reports.mjs --apply` installs the V2 paging/count helpers and separate BNMS Organisation department summary using `DEST_DATABASE_URL` only. `node scripts/verify-bnms-organisation-department-summary.mjs` verifies saved preview results read-only; `--reference-only` checks source totals before setup. Existing V1 reports are not upgraded.
-   **Deleted-member relationship reads:** `20261107_custom_object_relationship_deleted_members.sql` was applied to DEST on 2026-09-18; no member or relationship history was changed. Its destination-pinned runner is `scripts/apply-custom-object-relationship-deleted-members-migration.mjs` (offline dry-run by default; application requires `--apply --review-sha256=<dry-run hash>`). Deploy the matching service code to complete rollout; local fixtures do not establish deployed BNMS record results.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).
-   **Rolling membership commitments:** deploy the `20260919_form_membership_payment_quote.sql`, `20260920_rolling_membership_commitments.sql`, and both `20260921_rolling_*.sql` migrations before enabling the new payment code. They do not reprice subscriptions or automatically backfill legacy records. Review tenant-scoped evidence with `node scripts/recover-rolling-membership-commitments.mjs evidence.json --tenant <uuid>`; only an explicit `--apply` performs locked, evidence-checked recovery. Never use account creation dates or year labels to guess an anniversary.
-   **Rolling membership verification:** `npm run test:rolling-memberships` uses mocked providers and a disposable local PostgreSQL cluster; `npm run test:rolling-memberships:browser` uses isolated Member Detail route fixtures against the running development app. Neither command makes real charges or sends reminders.

## Database connection (read this before any DB work from this workspace)

Private (unlisted) events use `supabase/migrations/202701310001_private_event_listing.sql`, applied to DEST (`lvmzliemqnieeoruhkik`) on 2026-11-25 through the Supabase connection with owner approval (the pooler password was rejected). It only adds `is_private boolean NOT NULL DEFAULT false` to `event` and `complex_event`; no rows were changed. `scripts/apply-private-event-listing.mjs` is the read-only/`--apply` runner.

"Members can register others" uses `supabase/migrations/202711270001_event_members_can_register_others.sql`, applied to DEST (`lvmzliemqnieeoruhkik`) on 2026-11-27 through the Supabase connection (pooler password rejected). It only adds `members_can_register_others boolean NOT NULL DEFAULT true` to `event` and `complex_event`; no rows were changed. Runner: `scripts/apply-event-members-register-others.mjs`. Tests: `node --test shared/eventRegisterOthers.test.mjs api/_lib/eventFunnelCommercial.test.mjs` and `node --test --test-name-pattern="register|bypass|link-mode" api/eventPaymentPolicy.handlers.test.mjs` (real handlers).

Directory Carousel public consent uses `supabase/migrations/202610190001_directory_carousel_public_consent.sql`, prepared but **not applied**. A 2026-10-19 read-only preflight verified DEST `lvmzliemqnieeoruhkik` and found the new column/index/guards absent. Apply only after approval using the DEST-pinned `scripts/apply-directory-carousel-consent.mjs` and its reviewed hash, then release matching client/server code. SOURCE was untouched; no directory was opted in. Rollout and test boundaries: `docs/directory-carousel-sources-rollout.md`.
Survey invitation attendee confirmation uses `supabase/migrations/20261125_survey_invitation_attendee.sql`, applied to verified DEST only on 2026-09-29 with `scripts/apply-survey-invitation-attendee.mjs`. SOURCE was not migrated. The service-only association requires explicit attendee confirmation; no historical identity backfill was performed. Deploy matching application code before using the feature. Local verification: `node scripts/test-survey-invitation-attendee-sql.mjs` (disposable PostgreSQL) and `npx playwright test --config=tests/task-4847-invitation-confirmation.config.mjs` (isolated browser fixtures).

Manual attendee CPD certificate delivery uses `supabase/migrations/20261120_attendee_cpd_certificate_delivery.sql`, applied to verified DEST (`lvmzliemqnieeoruhkik`) on 2026-09-28 with `scripts/apply-attendee-cpd-certificate-migration.mjs`. RLS, restricted audit writes, claim RPC grants, request uniqueness and unresolved-send fencing were verified. SOURCE was not migrated. This is report-driven delivery only, not proof of attendance or CPD issuance. Deploy matching code before using the report actions.

Post-booking Credits reporting uses `migrations/20260720_booking_reversal_evidence.sql`, applied to verified DEST only on 2026-09-24. The source workspace database was not migrated. Credits now use successful local monetary records only: no record is zero, legacy references without amounts remain explicit, and verification history is not consulted. The old report discovery endpoint returns 410. The five-minute scheduled worker is retained solely to complete known pending financial operations, not discover historical credits. No new migration is needed for the local-recorded report change.

There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing

- **Campaign test-mode inbox exclusion:** `supabase/migrations/20261018_campaign_inbox_delivery_mode.sql` was applied to DEST `lvmzliemqnieeoruhkik` on 2026-10-18 after the operator confirmed a sending freeze and fresh preflight found zero active campaigns. SOURCE was untouched. Schema/grants/REST, test exclusion and sampled unread summaries passed, but the recipient full-row checksum excluding provenance changed; the existing all-UPDATE delivery-status trigger may have normalized other fields. Campaign and inbox-state checksums match. Keep sending frozen pending evidence-based reconciliation, matching production/worker release verification and signed-in inbox checks. Do not rerun the migration or claim full history preservation. Details: `docs/campaign-inbox-delivery-mode-rollout.md`.
- **Organisation Year 2 estimates:** absent go-live dates use the same explicitly disclosed today assumption as unrecorded Year 1, only for tab estimates with empty history. See `docs/year-two-preview-diagnosis.md` for read-only DEST reproduction and rollout limits. No migration is required. Isolated regressions include `api/_lib/membershipSimulationCore.rollover.test.mjs`, `api/membership/org-membership.preview.test.mjs`, and `client/src/components/OrgMembershipTab.previewWarnings.test.jsx`.
- **Organisation administrative invoicing:** manual processing and Invoice Now are independent of individual renewal opening/grace windows, but retain successor-date, approval, duplicate and recurring-plan protections. Individual policy is unchanged. Evidence and isolated verification: `docs/gfi-renewal-rejection-diagnosis.md`; endpoint tests: `api/membership/org-membership-invoicing.task4858.test.mjs`. No migration or production data change is required or applied.
- **Registration credit verification:** `node scripts/run-isolated-tests.mjs node --test api/reports/credits.test.mjs api/_lib/invoiceCreditDiscovery.test.mjs scripts/apply-booking-reversal-evidence-migration.test.mjs client/src/lib/eventRegistrationCredits.test.mjs client/src/lib/bookingCreditRefresh.test.mjs` checks scoped evidence, complete-empty coverage, provider pagination and visible totals; `npx playwright test --config=tests/event-registration-credits.config.mjs` uses intercepted browser fixtures, not live login. Migration `migrations/20260722_booking_credit_verification.sql` was applied to pinned DEST `lvmzliemqnieeoruhkik` on 2026-09-25, with RLS/grants and schema verified; SOURCE was untouched. Actual provider lookup and event-only evidence recovery findings are in `docs/registration-credit-destination-findings.md`. Exact-domain authenticated verification and source rollout remain separate from those results.
- **Direct Debit plan totals:** total plans and exact membership-display buckets share console eligibility; operational exceptions are separate overlapping metrics. `node scripts/run-isolated-tests.mjs node --test api/_lib/directDebitMembershipPresentation.test.mjs client/src/pages/DirectDebitAdmin.visibility.test.mjs` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=$(command -v chromium) npx playwright test --config=playwright.task4687.config.mjs` cover the 249/11 reconciliation and drill-downs. Read-only DEST and exact-host evidence is recorded in `docs/task-4699-dd-plan-total-evidence.md`; authenticated deployed verification remains unavailable. No schema migration is required or applied for this change.
- **Form role save/copy:** `node scripts/run-isolated-tests.mjs node --import tsx --test api/_lib/formMemberRoleAssignment.test.mjs api/entities/formRoleValidationBoundary.test.mjs client/src/lib/formRoleValidationError.test.mjs client/src/pages/FormBuilder.memberRoleValidation.test.jsx` covers tenant-scoped active roles, inactive legacy fixed roles, field-only saves, lookup failures and unavailable editor selections. Production DEST was inspected read-only on 2026-09-21: form `855009a5-13f9-4f3c-8595-42595c6bf8d1` references missing role `c8e4f12f-6ac3-4be7-9222-1f20bf0e4f8a` only in its inactive legacy fixed setting; both active answer-mapped roles belong to its tenant. No migration or data repair is required or applied. The copy regression is an authorized isolated handler fixture, not a live production insert; no submissions or member side effects were triggered.
- **Repository vault deletion:** `node scripts/run-isolated-tests.mjs node --import tsx --test api/_lib/fileRepositoryDelete.test.mjs client/src/pages/FileManagement.delete.test.jsx scripts/remove-authorized-gfi-vault-document.test.mjs` covers storage-first deletion, tenant/URL guards, retries, shared references, confirmation and unchanged folder semantics. No schema migration is needed. The authorized GFI CoP Leadership Team Expression of Interest document was removed from DEST `public-assets` on 2026-09-21 using the exact-target Storage API runner `scripts/remove-authorized-gfi-vault-document.mjs`. Authenticated storage and both origin/original vault URLs confirmed object absence; public responses were HTTP 400 with embedded 404/NoSuchKey JSON and cache BYPASS, not document content. Only that pinned object was removed. Source-code implementation still requires normal Vercel deployment; local checks do not prove public rollout.
- **Mobile header height:** `npm run test:mobile-header-height` checks 64–200px validation, JSON save/reset and microsite inheritance without database access. `npm run test:mobile-header-height:browser` uses intercepted fixtures against the development app for responsive public-header behavior. The tenant setting lives in existing `header_config`; no migration is required. Desktop sizing/shrink and the drawer remain independent.
- **Secondary organisation assignment retirement:** `node scripts/run-isolated-tests.mjs node --test api/_lib/customObjectService.test.mjs client/src/pages/customObjects/RelatedRecordsPanel.test.mjs` covers permission-aware required-link conflicts. `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test api/_lib/customObjectMigration.integration.test.mjs` verifies archive cascades/history and atomic rollback on a disposable database. `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=$(command -v chromium) npx playwright test --config=tests/secondary-organisation-archive.config.mjs` exercises member-panel confirmation, permissions and refresh using intercepted fixtures only. No new migration is required; existing DEST archive/required-edge triggers were confirmed enabled read-only. Authenticated deployed verification remains separate from these local tests.
-   **Deleted-member Custom Object relationships:** service regressions run with `node scripts/run-isolated-tests.mjs node --test api/_lib/customObjectService.test.mjs`. SQL and migration safety checks: `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test supabase/migrations/20261107_custom_object_relationship_deleted_members.test.mjs scripts/apply-custom-object-relationship-deleted-members-migration.test.mjs api/_lib/customObjectRelationshipDeletedMembers.postgres.test.mjs`. Browser fixtures: `npx playwright test --config=tests/hide-deleted-member-relationships.config.mjs` against the running application; all application API responses are intercepted, not live data.
-   **Form payment choices:** `node scripts/run-isolated-tests.mjs node --import tsx --test client/src/components/forms/FormPaymentSubmit.choices.test.jsx client/src/components/forms/FormPaymentSubmit.caching.test.jsx client/src/lib/formPaymentQuote.test.mjs client/src/lib/directDebitConsentSummary.test.mjs` covers neutral choices, validation/disabled/zero-payment gates, provider state and quote contracts. The new choice component tests also run in `npm test`. With the app running, `npx playwright test --config=tests/form-payment-choices.config.mjs` checks hosted and iframe layouts and mocked provider launches; all payment/data requests are intercepted and no real payments, mandates, or submissions are created. Before-state reference: `attached_assets/Screenshot_2026-09-18_at_08.40.49_1789713823649.png`; browser evidence is written to `/tmp/form-payment-choices-results`.
-   **Form membership invoice completion:** `node --test api/_lib/formMembershipFinalize.behavior.test.mjs api/_lib/formStripeInvoiceSettlement.test.mjs api/_lib/formStripeProviderSettlement.test.mjs api/_lib/formMembershipProgressCas.postgres.test.mjs` exercises invoice creation, provider-company validation, linked-invoice retries, separate settlement, and atomic progress claims using fixtures/temporary PostgreSQL only. It does not repair existing submissions or call live accounting providers.
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.
-   **Organisation Directory filters:** `npm run test:directory-object-fields` covers schema projections, safe diagnostics, exact source-value selection, permission revocation, and population pagination; `npx playwright test tests/directory-object-fields.smoke.spec.mjs` covers mounted directory controls and card behaviour. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when using a system Chromium.
-   **Destination directory verification (read-only):** `node scripts/verify-directory-source-values-destination.mjs` checks the configured BNMS Department Name source against DEST without changing settings or records. `npx playwright test --config=tests/task-4360-destination-harness.config.mjs` renders the local app with fixture sign-in/chrome and real destination-backed directory service responses. This harness is not a deployed-login/authentication test; `scripts/verify-task-4360-preview.mjs` separately supports normal authenticated preview verification with an ephemeral `PLAYWRIGHT_STORAGE_STATE`.
-   **Repeatable Custom Object source verification (read-only):** `node scripts/verify-form-row-choice-sources.mjs --parent-object=<uuid> --related-object=<uuid> --value-field=<name>` checks record → distinct scalar → filtered record options and submission eligibility against DEST using an in-memory form. It does not save forms, submissions, or catalogue records.

## Private member ticket verification

Selected-member ticket audiences use isolated tests only; do not run live payments, notifications, or deployment as part of verification.

- API/policy/read/write checks: `node scripts/run-isolated-tests.mjs node --test api/_lib/privateTicketAccess.test.mjs api/_lib/ticketAudienceRead.test.mjs api/_lib/ticketAudienceWrite.test.mjs api/entities/ticketAudienceReads.test.mjs api/entities/ticketReleaseWrites.test.mjs api/events/ticket-members.test.mjs api/public/ticket-release.handlers.test.mjs api/public/ticketReleaseSerializers.test.mjs api/public/complex-event-private-discount.test.mjs api/_lib/allocationInvitation.test.mjs api/public/event-allocation/context/context.test.mjs tests/public-group-booking.test.mjs scripts/apply-ticket-selected-member-audience-migration.test.mjs`.
- Database guard checks: `node scripts/run-isolated-tests.mjs --allow-local-postgres node --test api/_lib/ticketAudienceWrite.postgres.test.mjs` uses only a temporary UNIX-socket PostgreSQL cluster.
- Browser fixtures: `npx playwright test --config=client/src/components/events/selectedMembers.task5178.config.mjs` bundles actual editors/detail components with intercepted data/provider requests; it is not live signed-in verification.
- Rollout: `docs/task-5178-ticket-audience-rollout.md` records the pending `202612310005_ticket_selected_member_audience.sql` migration and strict DEST-only application/verification commands. Apply and verify the schema before deploying dependent code. No live migration was applied during implementation.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Ticket release scheduling:** Simple ticket JSON and complex ticket rows use nullable `release_at` (absolute ISO instant) and `release_timezone` (saved IANA display timezone). Unset means immediate, equality is released, and malformed schedules fail closed. Release does not change audience visibility or price calculation; validated purchased allocations retain their entitlement. `shared/ticketRelease.js` is the shared rule. Migration `20261001_ticket_release_schedule.sql` was applied to current production DEST only using `scripts/apply-ticket-release-migration.mjs` with verified TLS and the reviewed SQL hash; SOURCE was not changed. Local fixture tests do not prove deployed frontend rollout.
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).
-   **Dashboard widget result cache:** saved Dashboard and Canvas widgets read last-known-good results from service-only PostgreSQL cache state instead of rerunning every aggregation. `api/dashboard/_lib/resultCache.js` coordinates 15-minute freshness, fenced 90-second leases, bounded retries, fair tenant scheduling, and active-personal-widget prewarming; `/api/cron/refresh-dashboard-widgets` runs every minute under `CRON_SECRET`. Authorization is always checked before cache access, while builder previews and drilldowns remain live. Apply `migrations/dashboard_widget_result_cache.sql` to pinned DEST with `scripts/apply-dashboard-widget-result-cache.mjs` before deploying the cache-dependent API. Full contract and runbook: `guides/dashboard-widget-cache.md`.

## Gotchas
-   **Sales grouped billing:** Keep new issuance disabled until the three grouped-billing migrations, central accounting queue ownership and worker wiring are approved. Never migrate the legacy workspace SOURCE or enable live invoices/emails as a test. See `guides/sales-grouped-billing.md` for the offline-first DEST rollout and isolated verification.
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **Manual CRM meetings:** `docs/member-meetings-rollout.md`; install only the separately approved `202712280001_member_meetings.sql`, never replay history. Staff CRM only; recorder is not an automatic attendee; Projects conversion never shares private notes or grants attendee board access. Isolated checks: `npm run test:member-meetings` and `npm run test:member-meetings:browser`.
- **Catalogue identifier visibility and duplication:** DEST migration status and isolated/live verification boundaries are in `docs/sales-catalogue-visibility-rollout.md`. Settings changes share one scoped discovery/version; preserve installed settings RPC fields during merges.
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).
-   **Dashboard widget cache migration:** `node scripts/apply-dashboard-widget-result-cache.mjs` is offline/hash-only by default. After reviewing that exact SQL, apply only with `--apply --review-sha256=<printed-hash>`; the runner hard-pins DEST project `lvmzliemqnieeoruhkik`, uses verified TLS, and never falls back to SOURCE or the workspace runtime database.

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **Dashboard widget cache tests:** `node --test api/dashboard/widgets/cache.test.mjs api/dashboard/widgets/embed.test.mjs` and the isolated-Postgres suite `node --test api/dashboard/_lib/resultCache.postgres.test.mjs`, plus `npx vitest run client/src/components/dashboard/WidgetCard.test.jsx`, cover cache states/claims, fail-closed cron auth, tenant/owner/Canvas boundaries, SQL fencing/fairness, and card refresh state. The task #610 migration was applied to verified DEST, but these tests and that database apply do not prove the public code or production Vercel schedule was deployed; follow `guides/dashboard-widget-cache.md`.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Inclusive relationship reports:** `node scripts/apply-inclusive-relationship-reports.mjs --apply` installs the V2 paging/count helpers and separate BNMS Organisation department summary using `DEST_DATABASE_URL` only. `node scripts/verify-bnms-organisation-department-summary.mjs` verifies saved preview results read-only; `--reference-only` checks source totals before setup. Existing V1 reports are not upgraded.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.
-   **Organisation Directory filters:** `npm run test:directory-object-fields` covers schema projections, safe diagnostics, exact source-value selection, permission revocation, and population pagination; `npx playwright test tests/directory-object-fields.smoke.spec.mjs` covers mounted directory controls and card behaviour. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when using a system Chromium.
-   **Destination directory verification (read-only):** `node scripts/verify-directory-source-values-destination.mjs` checks the configured BNMS Department Name source against DEST without changing settings or records. `npx playwright test --config=tests/task-4360-destination-harness.config.mjs` renders the local app with fixture sign-in/chrome and real destination-backed directory service responses. This harness is not a deployed-login/authentication test; `scripts/verify-task-4360-preview.mjs` separately supports normal authenticated preview verification with an ephemeral `PLAYWRIGHT_STORAGE_STATE`.
-   **Repeatable Custom Object source verification (read-only):** `node scripts/verify-form-row-choice-sources.mjs --parent-object=<uuid> --related-object=<uuid> --value-field=<name>` checks record → distinct scalar → filtered record options and submission eligibility against DEST using an in-memory form. It does not save forms, submissions, or catalogue records.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Inclusive relationship reports:** `node scripts/apply-inclusive-relationship-reports.mjs --apply` installs the V2 paging/count helpers and separate BNMS Organisation department summary using `DEST_DATABASE_URL` only. `node scripts/verify-bnms-organisation-department-summary.mjs` verifies saved preview results read-only; `--reference-only` checks source totals before setup. Existing V1 reports are not upgraded.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.
-   **Organisation Directory filters:** `npm run test:directory-object-fields` covers schema projections, safe diagnostics, exact source-value selection, permission revocation, and population pagination; `npx playwright test tests/directory-object-fields.smoke.spec.mjs` covers mounted directory controls and card behaviour. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when using a system Chromium.
-   **Destination directory verification (read-only):** `node scripts/verify-directory-source-values-destination.mjs` checks the configured BNMS Department Name source against DEST without changing settings or records. `npx playwright test --config=tests/task-4360-destination-harness.config.mjs` renders the local app with fixture sign-in/chrome and real destination-backed directory service responses. This harness is not a deployed-login/authentication test; `scripts/verify-task-4360-preview.mjs` separately supports normal authenticated preview verification with an ephemeral `PLAYWRIGHT_STORAGE_STATE`.
-   **Repeatable Custom Object source verification (read-only):** `node scripts/verify-form-row-choice-sources.mjs --parent-object=<uuid> --related-object=<uuid> --value-field=<name>` checks record → distinct scalar → filtered record options and submission eligibility against DEST using an in-memory form. It does not save forms, submissions, or catalogue records.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Inclusive relationship reports:** `node scripts/apply-inclusive-relationship-reports.mjs --apply` installs the V2 paging/count helpers and separate BNMS Organisation department summary using `DEST_DATABASE_URL` only. `node scripts/verify-bnms-organisation-department-summary.mjs` verifies saved preview results read-only; `--reference-only` checks source totals before setup. Existing V1 reports are not upgraded.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.
-   **Organisation Directory filters:** `npm run test:directory-object-fields` covers schema projections, safe diagnostics, exact source-value selection, permission revocation, and population pagination; `npx playwright test tests/directory-object-fields.smoke.spec.mjs` covers mounted directory controls and card behaviour. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when using a system Chromium.
-   **Destination directory verification (read-only):** `node scripts/verify-directory-source-values-destination.mjs` checks the configured BNMS Department Name source against DEST without changing settings or records. `npx playwright test --config=tests/task-4360-destination-harness.config.mjs` renders the local app with fixture sign-in/chrome and real destination-backed directory service responses. This harness is not a deployed-login/authentication test; `scripts/verify-task-4360-preview.mjs` separately supports normal authenticated preview verification with an ephemeral `PLAYWRIGHT_STORAGE_STATE`.
-   **Repeatable Custom Object source verification (read-only):** `node scripts/verify-form-row-choice-sources.mjs --parent-object=<uuid> --related-object=<uuid> --value-field=<name>` checks record → distinct scalar → filtered record options and submission eligibility against DEST using an in-memory form. It does not save forms, submissions, or catalogue records.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Inclusive relationship reports:** `node scripts/apply-inclusive-relationship-reports.mjs --apply` installs the V2 paging/count helpers and separate BNMS Organisation department summary using `DEST_DATABASE_URL` only. `node scripts/verify-bnms-organisation-department-summary.mjs` verifies saved preview results read-only; `--reference-only` checks source totals before setup. Existing V1 reports are not upgraded.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.
-   **Organisation Directory filters:** `npm run test:directory-object-fields` covers schema projections, safe diagnostics, exact source-value selection, permission revocation, and population pagination; `npx playwright test tests/directory-object-fields.smoke.spec.mjs` covers mounted directory controls and card behaviour. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when using a system Chromium.
-   **Destination directory verification (read-only):** `node scripts/verify-directory-source-values-destination.mjs` checks the configured BNMS Department Name source against DEST without changing settings or records. `npx playwright test --config=tests/task-4360-destination-harness.config.mjs` renders the local app with fixture sign-in/chrome and real destination-backed directory service responses. This harness is not a deployed-login/authentication test; `scripts/verify-task-4360-preview.mjs` separately supports normal authenticated preview verification with an ephemeral `PLAYWRIGHT_STORAGE_STATE`.
-   **Repeatable Custom Object source verification (read-only):** `node scripts/verify-form-row-choice-sources.mjs --parent-object=<uuid> --related-object=<uuid> --value-field=<name>` checks record → distinct scalar → filtered record options and submission eligibility against DEST using an in-memory form. It does not save forms, submissions, or catalogue records.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Inclusive relationship reports:** `node scripts/apply-inclusive-relationship-reports.mjs --apply` installs the V2 paging/count helpers and separate BNMS Organisation department summary using `DEST_DATABASE_URL` only. `node scripts/verify-bnms-organisation-department-summary.mjs` verifies saved preview results read-only; `--reference-only` checks source totals before setup. Existing V1 reports are not upgraded.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.
-   **Organisation Directory filters:** `npm run test:directory-object-fields` covers schema projections, safe diagnostics, exact source-value selection, permission revocation, and population pagination; `npx playwright test tests/directory-object-fields.smoke.spec.mjs` covers mounted directory controls and card behaviour. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when using a system Chromium.
-   **Destination directory verification (read-only):** `node scripts/verify-directory-source-values-destination.mjs` checks the configured BNMS Department Name source against DEST without changing settings or records. `npx playwright test --config=tests/task-4360-destination-harness.config.mjs` renders the local app with fixture sign-in/chrome and real destination-backed directory service responses. This harness is not a deployed-login/authentication test; `scripts/verify-task-4360-preview.mjs` separately supports normal authenticated preview verification with an ephemeral `PLAYWRIGHT_STORAGE_STATE`.
-   **Repeatable Custom Object source verification (read-only):** `node scripts/verify-form-row-choice-sources.mjs --parent-object=<uuid> --related-object=<uuid> --value-field=<name>` checks record → distinct scalar → filtered record options and submission eligibility against DEST using an in-memory form. It does not save forms, submissions, or catalogue records.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Inclusive relationship reports:** `node scripts/apply-inclusive-relationship-reports.mjs --apply` installs the V2 paging/count helpers and separate BNMS Organisation department summary using `DEST_DATABASE_URL` only. `node scripts/verify-bnms-organisation-department-summary.mjs` verifies saved preview results read-only; `--reference-only` checks source totals before setup. Existing V1 reports are not upgraded.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.
-   **Organisation Directory filters:** `npm run test:directory-object-fields` covers schema projections, safe diagnostics, exact source-value selection, permission revocation, and population pagination; `npx playwright test tests/directory-object-fields.smoke.spec.mjs` covers mounted directory controls and card behaviour. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when using a system Chromium.
-   **Destination directory verification (read-only):** `node scripts/verify-directory-source-values-destination.mjs` checks the configured BNMS Department Name source against DEST without changing settings or records. `npx playwright test --config=tests/task-4360-destination-harness.config.mjs` renders the local app with fixture sign-in/chrome and real destination-backed directory service responses. This harness is not a deployed-login/authentication test; `scripts/verify-task-4360-preview.mjs` separately supports normal authenticated preview verification with an ephemeral `PLAYWRIGHT_STORAGE_STATE`.
-   **Repeatable Custom Object source verification (read-only):** `node scripts/verify-form-row-choice-sources.mjs --parent-object=<uuid> --related-object=<uuid> --value-field=<name>` checks record → distinct scalar → filtered record options and submission eligibility against DEST using an in-memory form. It does not save forms, submissions, or catalogue records.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Inclusive relationship reports:** `node scripts/apply-inclusive-relationship-reports.mjs --apply` installs the V2 paging/count helpers and separate BNMS Organisation department summary using `DEST_DATABASE_URL` only. `node scripts/verify-bnms-organisation-department-summary.mjs` verifies saved preview results read-only; `--reference-only` checks source totals before setup. Existing V1 reports are not upgraded.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.
-   **Organisation Directory filters:** `npm run test:directory-object-fields` covers schema projections, safe diagnostics, exact source-value selection, permission revocation, and population pagination; `npx playwright test tests/directory-object-fields.smoke.spec.mjs` covers mounted directory controls and card behaviour. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` when using a system Chromium.
-   **Destination directory verification (read-only):** `node scripts/verify-directory-source-values-destination.mjs` checks the configured BNMS Department Name source against DEST without changing settings or records. `npx playwright test --config=tests/task-4360-destination-harness.config.mjs` renders the local app with fixture sign-in/chrome and real destination-backed directory service responses. This harness is not a deployed-login/authentication test; `scripts/verify-task-4360-preview.mjs` separately supports normal authenticated preview verification with an ephemeral `PLAYWRIGHT_STORAGE_STATE`.
-   **Repeatable Custom Object source verification (read-only):** `node scripts/verify-form-row-choice-sources.mjs --parent-object=<uuid> --related-object=<uuid> --value-field=<name>` checks record → distinct scalar → filtered record options and submission eligibility against DEST using an in-memory form. It does not save forms, submissions, or catalogue records.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`
# Membership Management Platform
A multi-tenant SaaS platform unifying member, event, booking, resource, and blog post management for organizations.

## Run & Operate
-   **Run Dev Server:** `npm run dev`
-   **Build:** `npm run build` · **Typecheck:** `npm run typecheck` · **Codegen:** `npm run codegen`
-   **DB Push:** `npx drizzle-kit push:pg` (or `npm run db:push`) — only works from environments with IPv6 outbound; **not from this Replit workspace** (see "Database connection").
-   **Migrations:** every `.sql` in `supabase/migrations/` is idempotent and applied against `DEST_DATABASE_URL` (pooler). Most migrations have a matching `node scripts/apply-*.mjs` runner; check `scripts/` before applying anything by hand.
-   **One-off scripts (backfills, CSV imports, tenant seeds):** live in `scripts/` (e.g. `recompute-tenant-storage.mjs`, `backfill-*.mjs`, `import-*.mjs`, `seed-*.mjs`). They are idempotent, default to dry-run unless an `--apply` flag is passed, and many are hard-pinned to a single tenant. Read the script header before running; each documents its own flags and scope.
-   **Storage usage reconcile:** `node scripts/recompute-tenant-storage.mjs [--dry-run] [--tenant=<uuid>]`, or trust the nightly cron at `/api/cron/recompute-tenant-storage` (03:00 UTC, `CRON_SECRET`-guarded).

## Database connection (read this before any DB work from this workspace)
There are two Supabase projects this codebase talks to:

| Role | What it is | URL secret | Postgres URL secret | Service-role key secret |
| ---- | ---------- | ---------- | ------------------- | ----------------------- |
| **Destination (current prod)** | Multi-tenant iConnect DB | `DEST_SUPABASE_URL` (`https://lvmzliemqnieeoruhkik.supabase.co`) | `DEST_DATABASE_URL` | `DEST_SUPABASE_KEY` |
| **Source (legacy)** | Pre-multi-tenancy single-tenant snapshot, used by migration scripts | `SOURCE_SUPABASE_URL` | `SOURCE_DATABASE_URL` | `SOURCE_SUPABASE_KEY` |

**The Supabase direct host (`db.<project>.supabase.co`) is unreachable from this Replit workspace** — it publishes only IPv6 (AAAA) DNS and the Replit container has no IPv6 outbound route, so `psql`, `execute_sql_tool`, `drizzle-kit push`, and any raw `pg`/Drizzle client pointed at the direct host fail with `ENOTFOUND` / `ENETUNREACH`. Those tools work from Vercel functions, the user's laptop, and CI — just not from here against the direct host.

**The Supabase Pooler hostname IS IPv4-reachable from this workspace** (`aws-1-eu-central-1.pooler.supabase.com:5432`, which is what `DEST_DATABASE_URL` already points to). `pg` clients using `DEST_DATABASE_URL` (transaction-pooler mode) work from Replit for read/write queries and DDL such as `CREATE INDEX`. Prefer `@supabase/supabase-js` for ordinary CRUD (REST endpoint is also IPv4-reachable, more ergonomic); reach for `pg` via `DEST_DATABASE_URL` only when you need raw SQL / DDL the REST API can't do.

For any DB access from this workspace (scripts, ad-hoc debugging, one-off data fixes), use **`@supabase/supabase-js`** with the service-role key. Working reference: `scripts/debug-tenant.mjs`.

```js
import { createClient } from '@supabase/supabase-js';
const supabase = createClient(
  process.env.DEST_SUPABASE_URL,
  process.env.DEST_SUPABASE_KEY
);
```

Quick one-off from bash (env vars ARE available in the shell):

```bash
node -e "
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.DEST_SUPABASE_URL, process.env.DEST_SUPABASE_KEY, { auth: { persistSession: false } });
(async () => {
  const { data, error } = await sb.from('tenant').select('id, slug, name').limit(5);
  console.log({ data, error });
})();
"
```

## Testing
-   **AI assistant tests** (registered as the `ai-assistant-tests` validation step, runs automatically on task completion): `node --test api/_lib/*.test.mjs api/dashboard/_lib/*.test.mjs client/src/components/canvas/autoHeightBake.test.mjs client/src/components/canvas/useAutoHeightBake.test.mjs client/src/lib/canvasA11y.test.mjs client/src/lib/aiCompositionRender.test.mjs` — member-AI visibility (security boundary), ranking, indexer, help-chunker, dashboard aggregation/LMIC operators, Canvas auto-height bake guards, `useAutoHeightBake` runtime gates (jsdom), and Canvas auto reading-order suites.
-   **GoCardless tests:** `node --test api/_lib/gocardless*.test.mjs` — webhook signature/idempotency/status-transition suites, per-tenant credential resolution (tenant_integrations → env fallback, env/token mismatch guards), org DD billing-contact invitations (token format, expiry clamp 1-90 via `dd_invite_expiry_days`, validate/supersede/single-use/revoke, recipient dedupe), Phase 5 renewal decisions (`gocardlessDdRenewals.test.mjs`), and migration invite/funnel (`gocardlessDdMigration.test.mjs`).
-   **GoCardless sandbox proof:** `node scripts/gocardless-sandbox-proof.mjs [runId]` — billing request + hosted flow creation and idempotent-retry behaviour against the GC sandbox (requires `GOCARDLESS_ACCESS_TOKEN`; refuses to run against live).
-   **Pending-PO report tests:** `node --test api/_lib/pendingPoInvoice.test.mjs` — PO reference extraction/blacklist and cross-record membership PO propagation helpers.

## Env vars (current canonical set)
Resolve secrets defensively in scripts — some legacy ones use `DEV_*` / `SUPABASE_*` names; prefer the `DEST_*` names below for new code.

| Var | Purpose |
| --- | ------- |
| `DEST_SUPABASE_URL` / `DEST_SUPABASE_KEY` / `DEST_DATABASE_URL` | Destination (prod) Supabase. See "Database connection". |
| `SOURCE_SUPABASE_URL` / `SOURCE_SUPABASE_KEY` / `SOURCE_DATABASE_URL` | Legacy single-tenant snapshot — only used by migration scripts. |
| `DATABASE_URL` | Direct host (IPv6 only) — used by Vercel / Drizzle push, not this workspace. |
| `MAILGUN_API_KEY`, `MAILGUN_REGION` (default `eu`), `MAILGUN_FROM_EMAIL`, `APP_DOMAIN` (default `iconn.app`) | Email sending. `MAILGUN_FROM_EMAIL` is the non-system default From; system emails are pinned to `noreply@mail.${APP_DOMAIN}` regardless. |
| `STRIPE_SECRET_KEY` | Tenant Stripe AND platform-side paid-plan upgrade Checkout. |
| `STRIPE_PLAN_WEBHOOK_SECRET` | Verifies `/api/webhooks/stripe-plan` from the platform Stripe account. Configure dashboard to deliver `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`. |
| `GOCARDLESS_ENVIRONMENT` | `sandbox` (default) or `live`. Platform-level FALLBACK only — tenants connect their own GoCardless account via `tenant_integrations` (`integration_type='gocardless'`, resolved by `api/_lib/gocardlessCredentials.js`). |
| `GOCARDLESS_ACCESS_TOKEN` | Platform-fallback GoCardless API access token (sandbox tokens start `sandbox_`, live `live_`; env/token mismatch is rejected at call time). |
| `GOCARDLESS_WEBHOOK_SECRET` | Platform-fallback secret verifying `Webhook-Signature` (HMAC-SHA256 of raw body) on `/api/webhooks/gocardless`. Tenant-connected accounts register the URL with `?tenant=<uuid>` and are verified against their own stored secret. |
| `GOCARDLESS_REDIRECT_BASE_URL` | Base URL for Billing Request Flow redirect/exit URIs (e.g. `https://iconn.app`). |
| `GOCARDLESS_CREDITOR_ID` (opt) | Pins billing requests to one creditor on multi-creditor GC accounts. |
| `GOOGLE_FONTS_API_KEY` | Server-side key for the Google Fonts Developer API. Powers live font search in the `/InstalledFonts` add dialog via `api/public/google-fonts.js`. If unset, the picker falls back to the curated `POPULAR_GOOGLE_FONTS` list. |
| `XERO_CLIENT_ID` | Xero OAuth. |
| `QUICKBOOKS_REDIRECT_URI` (opt) | Overrides default `${origin}/api/quickbooks/callback` for stable QBO OAuth redirect. |
| `BROWSERLESS_API_TOKEN`, `BROWSERLESS_BASE_URL` (opt), `BROWSERLESS_AUDIT_TIMEOUT_MS` (opt) | Accessibility audits via browserless.io. |
| `VITE_APP_URL` | Frontend-known app URL. |
| `CAPTCHA_PROVIDER`, `CAPTCHA_SECRET_KEY` (opt) | Self-serve signup captcha (hCaptcha/Turnstile/reCAPTCHA). Bypassed when not production. |
| `SIGNUP_RATE_IP_PER_HOUR`, `SIGNUP_RATE_EMAIL_PER_DAY` (opt) | Self-serve signup rate limits. |
| `CRON_SECRET` | Guards all `/api/cron/*` endpoints. |
| `ICONNECT_HEALTH_CHECK_TOKEN` | Required secret for `/api/health`; Better Stack must send it as the `X-Health-Token` request header. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_RENEWALS_URL` | Optional Better Stack heartbeat URL for membership renewals. |
| `BETTERSTACK_HEARTBEAT_MEMBERSHIP_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for membership-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_GOCARDLESS_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for GoCardless reconciliation. |
| `BETTERSTACK_HEARTBEAT_STRIPE_CARD_PLAN_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for Stripe card-plan reconciliation. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_WORKFLOWS_URL` | Optional Better Stack heartbeat URL for scheduled workflows. |
| `BETTERSTACK_HEARTBEAT_SCHEDULED_CAMPAIGNS_URL` | Optional Better Stack heartbeat URL for scheduled campaigns. |
| `BETTERSTACK_HEARTBEAT_DATABASE_BACKUP_URL` | Optional Better Stack heartbeat URL for database backup to R2. |
| `BETTERSTACK_HEARTBEAT_STORAGE_BACKUP_URL` | Optional Better Stack heartbeat URL for storage backup to R2. |
| `BETTERSTACK_HEARTBEAT_FORM_PAYMENT_RECONCILIATION_URL` | Optional Better Stack heartbeat URL for form-payment reconciliation. |
| `BETTERSTACK_HEARTBEAT_AUTOMATIC_MEMBERSHIP_PROCESSING_URL` | Optional Better Stack heartbeat URL for automatic membership processing. |
| `ENABLE_RESET_DEBUG` (opt, `'true'`) | Temporary diagnostic: `/api/auth/request-admin-password-reset` returns a `debug` field (`no_identity`/`no_owner_membership`/`email_failed`/`sent`). Leave unset in normal operation so account existence is not disclosed. |
| `R2_ACCOUNT_ID` | Cloudflare account ID — builds the R2 endpoint URL (`https://<id>.r2.cloudflarestorage.com`). Set this **or** `R2_ENDPOINT`. Vercel secret. |
| `R2_ENDPOINT` (opt) | Full R2 endpoint URL override, instead of `R2_ACCOUNT_ID`. |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` | R2 API token credentials + target bucket for backups. Vercel secrets. |
| `DB_BACKUP_SCHEMAS` (opt) | Comma-separated Postgres schemas in the nightly DB dump (default: `public`). Supabase internal schemas (`auth`, `storage`, `realtime`, …) are intentionally excluded — Supabase manages them. |

### External health monitoring

Create a Better Stack HTTP monitor for `GET /api/health`. In the monitor's
request headers, configure `X-Health-Token` to the same secret held in the
Vercel `ICONNECT_HEALTH_CHECK_TOKEN` environment variable. The endpoint is
intentionally unauthorised only by that header and returns no dependency detail
when the header is missing or invalid.

The ten `BETTERSTACK_HEARTBEAT_*_URL` variables are independently optional
and apply only to the ten selected production schedules. The application
derives Better Stack's `/fail` target from each configured success URL; store
only the success URL in Vercel Production. See
`guides/better-stack-cron-heartbeats.md` for the setup matrix and the complete
30-schedule coverage inventory.
Set each Vercel value to the matching Better Stack heartbeat URL for only the
scheduled job you wish to monitor. The job sends a success URL after a clean
run and Better Stack's `/fail` URL for a failed run; delivery failures never
change the job's response or retry behaviour.

## Stack & where things live
-   **Frontend:** React 18 (TypeScript/JSX), Vite, TanStack Query, shadcn/ui (Radix UI), Tailwind CSS
-   **Backend:** Express.js (dev) / Vercel serverless functions (prod), PostgreSQL, Drizzle ORM
-   `/client`: Frontend source (`client/src/design-system` = custom "new-york" shadcn variant)
-   `/api`: Backend API endpoints (Vercel serverless functions); shared helpers under `api/_lib/`
-   `/supabase/migrations`: Database migrations (idempotent SQL); `supabase/schema.prisma` is the schema source of truth for Drizzle
-   `/scripts`: Utility and migration scripts
-   `client/index.html` + `api/render.js`: SSR for SEO/OG tag injection

## Architecture decisions
-   **Multi-tenancy:** Data isolation at GLOBAL / TENANT / ORGANIZATION / MEMBER levels via `tenant_id` and `organization_id`. The shared entity API hard-fails any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Identity:** Unified identity with per-tenant password isolation, Google OAuth, feature-based role management.
-   **Email sending:** `api/_lib/emailService.js` resolves the sending domain off `tenantId` for tenant→member emails. **System emails** (platform→tenant-owner: admin reset, signup verification, team invite, billing notifications) MUST pass `systemEmail: true` (or use `sendSystemEmail()`); this forces both Mailgun domain AND From identity to `mail.${APP_DOMAIN}` / `noreply@mail.${APP_DOMAIN}`. System reset/verification links must point at `${APP_DOMAIN}/...` not a tenant subdomain.
-   **Dynamic SEO:** SSR meta-tag injection per-tenant via `api/render.js`; per-page metadata resolved by `api/_lib/entityMeta.js`. Per-entity `seo_title` / `seo_description` / `og_image_url` overrides on events, blog posts, news, campaigns, resources, and directories (UI in `client/src/components/blog/SEOSettings.jsx`). `og:image` URLs on `vault.iconn.app` or `*.supabase.co` are proxied through `/api/og-image`.
-   **Event deletion:** Multi-step cancellation flow (refunds, reinstatements, Zoom unregistration) before any data purge. Direct deletion of events is deprecated for UI flows.
-   **Semantic `warning` color:** `--warning` / `--warning-foreground` CSS vars in `client/src/index.css` (both themes, WCAG-AA). Use `text-warning`, `bg-warning`, `<Badge variant="warning">`, `<Alert variant="warning">` instead of raw amber/yellow/orange palette classes.
-   **Membership invoices:** `organisation_membership_history` / `member_membership_history` carry `payment_status` (`unpaid`/`paid`/`partial`/`voided`) + `paid_at`, separate from the lifecycle `status`. Accounting-sync failures flag the row `accounting_sync_status='failed'` (not swallowed) with a Retry button in `OrgMembershipTab.jsx`. Payment reconciliation cron `/api/cron/reconcile-membership-invoice-payments` (every 3h, `CRON_SECRET`-guarded) queries Xero/QBO and fires workflows on `unpaid -> paid` only. See `api/_lib/membershipPaymentReconciliation.js`, `api/_lib/accountingProvider.js`.
-   **Tenant storage metering:** `tenant.storage_used_bytes` (BIGINT) drives `checkStorageQuota` (`api/_lib/planQuota.js`) and `/admin/plan-usage`. Maintained incrementally via `addTenantStorageBytes` (`api/_lib/tenantStorageUsage.js`). Can drift (signed-URL claimed size); re-baseline with `scripts/recompute-tenant-storage.mjs` or the nightly cron.
-   **Paid-plan upgrade flow (`/admin/plan-usage` → Stripe Checkout):** `PlanUsage.jsx` → `api/admin/plan-checkout.js` (tenant-admin RBAC, uses PLATFORM `STRIPE_SECRET_KEY`, NOT tenant's connected Stripe). First-time creates a Checkout Session; existing live sub swaps price in place via `stripe.subscriptions.update` (proration, never a parallel sub). Webhook `api/webhooks/stripe-plan.js` upserts `tenant_subscription` and flips `tenant.plan_code` only when status is `active`/`trialing`; `subscription.deleted` reverts to `free`.
-   **Self-serve signup & onboarding (`/signup` → wizard):** `signup-start.js` (captcha + rate limits + verification email) → `signup-verify.js` (`provisionTenant`, `free` plan) → 5-step `OnboardingWizard.jsx` → `POST /api/admin/onboarding` runs `api/_lib/onboardingSeeder.js` (branding + tiers + persona seed pack tagged `is_sample=true`). Legacy admins backfilled to `onboarding_status='complete'`.
-   **Accessibility audits:** Admin page (RBAC `admin.accessibility-audits`) runs axe-core 4.10 via browserless.io for tenant public URLs. Results in `accessibility_audit` / `accessibility_audit_result`; endpoints under `/api/admin/accessibility-audits`; runner `api/_lib/browserlessAxe.js`. v1 limits: ≤10 URLs/run, http(s) only, no credentialed URLs.
-   **AI Design Studio V1 (Canvas AI Composition):** generation via `api/ai-compositions/generate.js`; prompt-led editing via `api/ai-compositions/edit.js` (propose/accept/reject/undo + conversation history in `ai_composition_conversation`) and `api/ai-compositions/destinations.js` (record-ID link picker — the AI never invents internal URLs). Patch engine `api/_lib/aiCompositionPatch.js`, edit pipeline `api/_lib/aiCompositionEdit.js`. Accept re-applies the STORED proposal server-side against the current document; complete redesigns are saved as alternatives (`is_alternative`); protected-value changes (prices, dates, names) require explicit confirmation. Editor UI in `client/src/components/canvas/blocks/AiCompositionEditPanel.jsx`. V1 scene-graph compositions are now read-only w.r.t. the V2 pivot.
-   **AI Design Studio V2 (native-code pivot):** V2 compositions are native AI HTML/CSS/SVG packages (document `schemaVersion "2.0"`, `ai_composition.renderer_version=2`), sanitised ONCE server-side at store time by `api/_lib/aiCodePipeline.js` (schema → jsdom+DOMPurify sanitise → manifest cross-check → postcss CSS scoping under `[data-ai-composition="<uuid>"]` → leak check; reject-don't-repair), rendered verbatim by `AiCodeCompositionBlock.jsx`; signed CSP-locked preview + Browserless screenshots via `api/ai-compositions/preview.js` (HMAC keyed by `AIC_PREVIEW_SECRET`/`CRON_SECRET`). **Page bodies:** `compositionType: "page_body"` runs a plan stage (content manifest + creative plan, anti-degenerate checks in `aiCodeGeneration.js`) before code gen; page gates forbid `<header>/<footer>/<nav>` recreation. **Actions** (`data-ai-action` + manifest, `api/_lib/aiCodeActions.js`) resolve server-side to real records — unresolved actions block page publish (409 `AI_UNRESOLVED_ACTIONS`; editor fix-up via `api/ai-compositions/resolve-action.js`). **Slots** (`data-iconnect-slot`, `api/_lib/aiCodeSlots.js`) portal trusted platform blocks into generated markup; never block publish. **Imagery:** the model never writes image URLs — `<img data-ai-asset="<key>">` placeholders declared in the package `assets` manifest, fulfilled server-side (`api/_lib/aiCodeAssets.js`, gpt-image-1 or media library, tenant-owned storage); only unfulfilled `required` assets hard-reject; image swap is a deterministic `replace-image` edit action. V1→V2 rebuild is admin-only via `api/ai-compositions/rebuild-v2.js` (never automatic). **Editing:** `api/ai-compositions/edit-v2.js` (propose/accept/reject/undo); proposals (element-scoped patches via `data-ai-id`, or full revisions saved as alternatives) stored in `ai_composition_conversation` and re-applied against the CURRENT document on accept (`api/_lib/aiCodeEdit.js`); protected values + locked `data-content-key` texts require confirmation; breakpoint-scoped edits must leave other breakpoints' CSS untouched; accepts introducing NEW critical accessibility issues are blocked (422 `AI_VALIDATION_CRITICAL`). Admin-only Composition Inspector via `GET /api/ai-compositions/:id?inspector=1` (404 to non-admins). Full details: `guides/ai-design-studio-v2-pivot.md`.
-   **Member AI structured Q&A:** the member assistant answers count/aggregate questions from live records via a whitelisted query spec (LLM never writes SQL). Catalog + validation + executors in `api/_lib/memberAiStructured.js`; routing in `api/member-ai/ask.js`. Adding an entity/field: follow `guides/member-ai-structured-qa.md` (visibility mirrors the member browse surfaces; drift guard in `memberAiStructuredSchemaDrift.test.mjs`).

## Gotchas
-   **Vercel preview-domain ownership:** Project `vite-migrate-replit-6` serves this repository. Both `dev.iconn.app` and `*.dev.iconn.app` are verified Vercel project domains pinned to the `eventemb2` Git branch; tenant custom-domain actions must never attach, reclaim, or detach `iconn.app` or any of its subdomains.
-   **`dev.iconn.app` = Vercel preview deployment** built from the `eventemb2` git branch of the same Vercel project as production. Shares the same Supabase. (a) Vercel's Functions → Logs viewer defaults to Production and hides Preview logs — switch the Environment filter to Preview. (b) A fix only reaches `dev.iconn.app` after the commit is on the `eventemb2` branch and that branch's preview build has finished.
-   **`sendEmail()` never throws.** It catches Mailgun errors and returns `{ success: false, error, status, domain }`. Callers MUST inspect the return value; a bare `try { await sendEmail(...) } catch {}` will falsely report success on 401 / unverified domain / missing key. Canonical pattern: `api/auth/request-admin-password-reset.js`.
-   **System emails MUST pass `systemEmail: true`** (or use `sendSystemEmail()`). Without it, a tenant with a verified custom sending domain would silently send admin reset / signup / billing emails from the tenant's own brand — wrong identity.
-   **API hard-fails** any TENANT- or ORGANIZATION-scoped request without a usable tenant context.
-   **Workflow `dd_owner` / `dd_owner_email` placeholders** resolve via `resolveDdOwnerForSubmission` (`api/_lib/ddOwner.js`) only when the trigger caller passes `context.formSubmissionId` to `triggerWorkflows`. Without submission context they collapse to empty strings.
-   **No server-side length validation on `event.summary` / `complex_event.summary`** — relies on client-side `event_summary_max_length` system setting (default 150).

## Product
-   **Core:** Members, Events, Bookings, Resources, Blog.
-   **Identity:** Unified login, multi-tenant ownership, organization memberships, granular access control.
-   **Customization:** Page Builder, Custom Forms with conditional logic, Workflow Automation, per-tenant branding.
-   **Financials:** Stripe membership payments, Xero/QBO invoicing, Fundraising with Gift Aid.
-   **Comms:** Email templates, campaigns, member preferences.
-   **Integrations:** WordPress Sync, Zoom (events/sessions), Zoho CRM sync.
-   **Reporting:** Due Diligence Reports, configurable Member/Org Directories.
-   **Community:** Tenant-scoped forums, Member Group email campaigns.

## User preferences
Preferred communication style: Simple, everyday language.

## Pointers
-   **React:** `https://react.dev/` · **Tailwind:** `https://tailwindcss.com/docs` · **Drizzle:** `https://orm.drizzle.team/docs/overview`
-   **Vercel Functions:** `https://vercel.com/docs/functions/overview` · **Supabase:** `https://supabase.com/docs`
-   **Stripe:** `https://stripe.com/docs/api` · **Mailgun:** `https://documentation.mailgun.com/en/latest/api_reference.html`

- **Event editor checks:** the `event-editors` validation (`node scripts/test-event-editors.mjs`) runs the isolated editor browser specs. Their fakes must declare every client call in `tests/helpers/editorFakeGuard.mjs`; an undeclared one fails the run. Add new editor specs to `playwright.event-editors.config.mjs` and import `test` from that helper.
