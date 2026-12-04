# GFI Leadership Conference 2027: printing configuration

## Approved and applied

On 2026-12-04 the owner approved publishing the existing draft unchanged,
enabling manual badge printing and creating an event-only station using GFI Hub.
No permission was given to print, create print jobs, alter attendance or change
the hub's printer configuration.

The target was verified as the existing production **DEST Supabase**
project `lvmzliemqnieeoruhkik`, not the workspace's legacy SOURCE database.
No application deployment or schema changes were needed.

| Item | Verified value |
| --- | --- |
| Organisation | Graduate Futures Institute (`gfi`) |
| Tenant ID | `fd82da65-aab7-4a5c-85b8-b2febeb2003d` |
| Event | Leadership Conference 2027 (simple event) |
| Event ID | `6ffbefa9-7d56-4d1b-9c58-fafb30b11bfa` |
| Template | Leadership Conference, published version **1**, draft revision unchanged at **1** |
| Template ID | `40fa31ec-e21f-4e23-b5f6-0238e3d76772` |
| Definition SHA-256 | `52aa2855f454fd846b7a6b90ebf016b6473d492b9e8afca0ecfc8a91a8eeed74` |
| Printing | Enabled, **manual**, one copy |
| Reprints | Allowed |
| Require station for attendance | No |
| Station | Leadership Conference 2027, enabled, scoped only to this event |
| Station ID | `9a97f66f-f20a-4887-b975-c818a92ef195` |
| Station QR payload | `iconn-station:ps_1gacgkpjH5flIVZL` |
| Assigned hub | GFI Hub (`63dcdd32-b147-4eff-a10f-4b1ca7929e75`) |
| Station printer overrides | Empty; hub printer configuration retained |
| Conference print jobs before / after | **0 / 0** |

**Not physically print-ready:** the existing hub reported printer type `mock`
and name **Mock Printer**. A physical printer must be configured separately.
No physical badge or authenticated mobile-interface test was performed.
The local admin preview returned the existing “Tenant not found” error against
the legacy workspace target, so it did not verify the signed-in admin UI.
The independent live database checks, not the local preview, establish the
configuration result.

## Evidence and safety

The configuration used the existing service-only `publish_badge_template`,
`print_station_save`, `print_station_assign_hub` and
`print_event_settings_save` RPCs. Event printing was enabled last. Independent
read-only verification confirmed the stored template version, event settings,
station/hub assignment and zero conference jobs. Existing audit records include
`station.created`, `hub.assigned`, `printing.settings_changed`,
`printing.template_changed` and `printing.enabled`, with actor
`owner-approved:gfi-conference-print-configuration`.

No attendance endpoint, attendee writer, print submission, test print, retry or
reprint action was called. The initial direct SQL connection failed
authentication before any writes; the established DEST service connection
through Supabase HTTPS successfully performed the approved changes instead.
No credential or environment setting was changed.

## Rechecking

Read-only verification:

```sh
node scripts/configure-gfi-conference-print-station.mjs --verify
```

Offline safety checks:

```sh
node --test scripts/configure-gfi-conference-print-station.test.mjs
```

The runner defaults to read-only inspection. Its `--apply` mode requires the
inspected definition fingerprint, refuses an already published template or
pre-existing settings/station, and must **not** be rerun to verify this setup.
Each existing RPC is atomic, but the sequence is not a single transaction; any
failure stops immediately and requires inspecting the saved state rather than
blindly retrying or deleting records.

For staff, select GFI → Leadership Conference 2027 → Print Station →
Leadership Conference 2027 in the mobile app, or scan the station QR. Selecting
the station does not print or mark attendance. Do not submit any badge or
attendance action as part of a read-only configuration check.
See `mobile/PRINT-STATIONS.md` for the existing mobile protocol.
