# Print Hub Phase 1 acceptance runbook

This runbook covers brief section 45, tests 1–10. They can all be shown without a physical printer. The mock printer writes a real `JOB-<number>.png` and `.pdf` for every badge it prints.

There are two parts:

1. **Automated harness** (`acceptance/run.mjs`). It runs the real hub as a child process, exactly as systemd runs it. It then performs every test it can and checks the results automatically.
2. **Manual hardware steps.** Some steps need a real Pi, phones or a network cable. The harness prints them as `☐ manual` lines, and they are listed again below.

## 1. Simulated run (no credentials, any machine)

```bash
cd print-hub
npm ci
npm run acceptance            # = node acceptance/run.mjs --target simulated
node acceptance/run.mjs --only 2,6 --keep   # selected tests; keep the virtual prints
```

This runs against an in-process fake of the iConnect Print Hub API and its realtime feed. The fake follows the server's status rules. Each run writes a report to `.acceptance-data/<run>/report.json`. Failed runs, and runs started with `--keep`, also keep the hub state and virtual prints.

## 2. Run against a dev iConnect environment

Prerequisites:

- An event on the dev tenant with badge printing enabled and a badge template.
- A Print Station on that event (iConnect → event → Print Stations). The harness pairs a **new** hub and assigns it to this station, replacing any hub already assigned.
- An admin session that has access to Print Stations.

```bash
export ICPH_DEV_URL=https://<dev-domain>
export ICPH_DEV_AUTH=<admin bearer session token>   # or ICPH_DEV_COOKIE='<cookie header>'
export ICPH_DEV_STATION_ID=<print station uuid>
export ICPH_DEV_REPRINT_JOB_ID=<printed attendee badge job uuid>  # optional, enables test 7
npm run acceptance:dev
```

How the dev run works:

- The hub reaches iConnect through a local relay. The harness cuts the relay to simulate network loss in test 4.
- Jobs are created as station **test prints**, which use fictional sample data and the same job pipeline as check-in. No attendee is checked in.
- Test 6 re-fetches an already printed job from iConnect through the hub's developer "redeliver" action. This is enabled only in the harness configuration.
- Realtime runs through the relay as a plain websocket upgrade. If realtime is not configured on the dev server, the hub falls back to polling and the tests still pass, only more slowly.
- Afterwards, unpair the acceptance hub in iConnect (Print Stations → Hubs).

## 3. What each test checks

| # | Test | Automated check | Manual hardware step |
|---|------|-----------------|----------------------|
| 1 | Normal check-in | A job reaches Printed in iConnect, with exactly one PNG and one PDF | On a phone, scan an attendee QR code at check-in. The badge file appears and the phone shows Printed. |
| 2 | 20 concurrent jobs | 20 unique job IDs, each printed exactly once, in job-number order, none lost | — |
| 3 | Pi restart | Pending jobs (printer OFFLINE) survive SIGTERM and SIGKILL restarts, then print once | With the mock printer OFFLINE, create jobs and run `sudo reboot`. After boot, set READY on the diagnostics page. Each job prints once. |
| 4 | Network loss | Jobs created during an outage are received and printed after reconnecting | Unplug Ethernet or disable Wi-Fi, check in 3 attendees, then reconnect. All 3 print. |
| 5 | Printer failure | OFFLINE keeps jobs queued without using any attempts, and iConnect shows printer OFFLINE. READY resumes printing. | — |
| 6 | Duplicate delivery | Repeated realtime signals and re-fetches still produce one badge, and `job.duplicate` is logged | — |
| 7 | Explicit reprint | A new job is printed and linked to the original (`originalJobId`) | — |
| 8 | Headless startup | After a cold start, iConnect shows Hub Online and Printer READY from a fresh heartbeat | Pull the Pi's power and restore it without touching the Pi. Within about a minute, iConnect shows Hub Online and Printer Ready. |
| 9 | Multiple devices | 16 interleaved jobs from 4 "devices" each print once | Check in from two or more phones or tablets on the same station at the same time. |
| 10 | Badge accuracy | Every printed PNG is pixel-identical to an independent render of its template and attendee data, and every PDF is valid | Open a few badges on the diagnostics page and compare them with the template preview in iConnect. |

## 4. Manual checks on a real Pi 5

On the diagnostics page (`http://localhost:8787` on the Pi):

1. Run `sudo ./install.sh` on a freshly flashed Raspberry Pi OS (64-bit). It shows a pairing code. Pair the hub in iConnect.
2. Change the mock printer to OUT_OF_MEDIA. iConnect shows the printer state within one heartbeat (about 15 s).
3. Run `sudo systemctl kill -s SIGKILL iconnect-print-hub`. systemd restarts the hub within a few seconds (`journalctl -u iconnect-print-hub`).
4. Check that `/var/lib/iconnect-print-hub/secure/credential.json` has mode `0600` and is owned by `iconnect-print-hub`.
5. Run `grep -c icph_ /var/log/iconnect-print-hub/print-hub.log`. It must return `0`, because credentials are never logged.

## 5. Notes for testers

- iConnect does not yet send a per-job idempotency key. The hub uses `job:<id>` and will automatically prefer a server-provided key if one is added.
- Socket-based tests (integration, lifecycle, diagnostics, this harness) cannot run inside the repository's network-isolated regression runner. Run them with `cd print-hub && npm test && npm run acceptance`. The `print-hub` regression suite covers the renderer drift check and the offline unit tests only.
- A print that times out is retried only when the printer confirms it never printed; otherwise it is reported `PRINT_UNCONFIRMED`.
