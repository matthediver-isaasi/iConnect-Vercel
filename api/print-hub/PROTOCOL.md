# Print Hub protocol (v1)

Machine API used by a Print Hub (`/api/print-hub?action=…`). A hub never uses
member or admin logins. Before pairing it has no credential; after pairing it
sends `X-Print-Hub-Credential: icph_<credentialId>_<secret>` on every call.
The credential is stored only as a hash and can be revoked by an admin. It is
accepted by this endpoint only; every other iConnect endpoint rejects it.

| Step | Request | Response `data` |
| --- | --- | --- |
| Protocol settings | `GET ?action=protocol` | `{ protocolVersion, heartbeatIntervalSeconds, reconcileIntervalSeconds }` |
| Request pairing code | `POST ?action=pairing-request { hubId: 'ICPH-7F29A4B1', softwareVersion }` | `{ pairingCode: 'H7K4-P92M', pairingId, pollSecret, expiresAt, pollIntervalSeconds }` |
| Poll pairing | `POST ?action=pairing-poll { pairingId, pollSecret }` | `{ status: pending\|expired\|cancelled }` or `{ status: 'paired', credential, hub }` (credential shown once) |
| Heartbeat | `POST ?action=heartbeat { softwareVersion, printerName, printerType, printerStatus, uptime_seconds, connection_state, local_queue_depth, last_received_job_id, last_successful_job_id, last_failure, storage_free_bytes }` | `{ hub, station, outstanding, server_time, … }` |
| Realtime token | `POST ?action=realtime-token` | `{ url, apiKey, accessToken, expiresAt, refreshAfterSeconds, subscription }` or `503 REALTIME_UNAVAILABLE` |
| Reconcile | `GET ?action=outstanding&limit=100` | `{ jobs: [...], cancelled: [...], serverTime }` |
| Fetch job (claim) | `POST ?action=claim { jobId }` | job with immutable `renderPayload` (QUEUED → DISPATCHED) |
| Acknowledge | `POST ?action=ack { jobId }` | `{ outcome: applied\|duplicate\|stale, job }` (→ RECEIVED_BY_HUB) |
| Status | `POST ?action=status { jobId, status, attempt, errorCode?, errorMessage? }` | same as ack (`attempt` is required for PRINTING outcomes; reports from an older attempt return `stale`) |

Hub statuses: `RECEIVED_BY_HUB`, `PRINTING`, `RETRY_WAITING`, `PRINTED`,
`FAILED`. Status only moves forward; repeated reports return `duplicate`, and
reports for cancelled or superseded jobs return `stale`. Retries and reprints
are always new jobs created in iConnect.

Heartbeat age decides station status: Online ≤ 45 s, Degraded ≤ 180 s,
otherwise Offline.

## Delivery

Realtime is only a wake-up signal. Subscribe to Supabase Realtime
`postgres_changes` INSERT on `public.print_hub_job_signal` with the returned
filter; each signal carries ids only (`print_job_id`, `job_number`, `signal`:
`job` or `cancel`). On any signal, on every connect/reconnect, and every
`reconcileIntervalSeconds`, call **Reconcile**, then claim each job you have not
yet processed. The HTTPS API is the source of truth, so a missed realtime
message is never a lost job. Refresh the realtime token before `expiresAt`. If
realtime is unavailable, keep reconciling on the interval.

Keep a local record of processed job ids: duplicate delivery must never print
twice.
