# iConnect Print Hub

The iConnect Print Hub is a headless badge print service for a **Raspberry Pi 5** running **Raspberry Pi OS (64-bit)**. It pairs with iConnect and receives its Print Station's badge jobs in real time. It keeps each job in a durable local queue, renders the badge with the shared iConnect badge renderer and prints it through a printer adapter.

Phase 1 ships a **Mock printer** that writes a real `JOB-<number>.png` and `JOB-<number>.pdf` for every badge. The Epson CW-C4000e adapter comes in Phase 2.

This folder is self-contained. It has its own `package.json`, lockfile, tests and installer. Nothing in the iConnect web app imports it, and it is excluded from the web build and deploy, so it can move to its own `iconnect-print-hub` repository unchanged.

## Quick start on a Pi

```bash
git clone … && cd print-hub          # or copy this folder onto the Pi
sudo ./install.sh                     # optional: --server-url https://<tenant domain> --diagnostics lan
```

The installer does the following:

- Checks the OS, architecture and free disk space.
- Installs Node.js 22 (from NodeSource, if a suitable version is not already installed).
- Creates the `iconnect-print-hub` system user.
- Installs the software into `/opt/iconnect-print-hub/releases/<version>` with a `current` symlink.
- Writes `/etc/iconnect-print-hub/config.json`. An existing config file is never overwritten.
- Creates the hub identity and queue database.
- Installs and enables `iconnect-print-hub.service`, starts it and prints the hub's status, including the **pairing code**.

To pair the hub, open iConnect → **Print Stations → Pair hub**, enter the code (for example `H7K4-P92M`) and assign the hub to a station. The hub picks up the change automatically; nothing on the Pi needs to be touched.

```bash
sudo iconnect-print-hub status          # hub ID, pairing code/state, station, printer, queue
journalctl -u iconnect-print-hub -f     # service output
tail -f /var/log/iconnect-print-hub/print-hub.log   # structured JSON log (rotated)
sudo ./uninstall.sh [--purge]           # --purge also deletes identity, queue and config
```

Re-running `install.sh` upgrades in place and keeps the identity, pairing and queue. It refuses to restart a hub that still has queued jobs, so it never interrupts a live event. Use `--force` to override this.

## How it works

| Area | Behaviour |
|------|-----------|
| Identity | On first start the hub creates a permanent `ICPH-XXXXXXXX` ID in `/var/lib/iconnect-print-hub/secure/identity.json` (mode 0600). It survives restarts, reboots and upgrades. |
| Pairing | An unpaired hub requests a short-lived code, logs it and shows it in `status` and on the diagnostics page, then polls until an admin approves it. The machine credential is stored with mode 0600 and is never logged; the logger redacts secrets. |
| Connection | The hub makes outbound connections only (HTTPS and websocket). Realtime signals are used **only to wake the hub up**. The hub then reconciles outstanding jobs over HTTPS: on every signal, connect and network recovery, and periodically. The realtime token is refreshed before it expires, and reconnects use exponential backoff with jitter. If realtime is unavailable, the hub falls back to polling. |
| Heartbeat | Sent every 15 s by default (iConnect can change the interval). It includes the hub ID, version, uptime, connection state, printer name/type/status, queue depth, last received/successful/failed job and free storage. |
| Local queue | A SQLite queue (WAL, `synchronous=FULL`) in `/var/lib/iconnect-print-hub/queue.sqlite`. Jobs print one at a time in job-number order. Every accepted job ID and idempotency key is kept permanently, so a re-delivered job is acknowledged and never printed twice. Badge payloads are removed 7 days after a job finishes. Status reports go through a durable outbox and are sent in order after network loss. |
| Confirmation | A job is reported **Printed** only after the adapter confirms success. Temporary failures move to *Retry waiting* with exponential backoff. Permanent failures, or running out of attempts, are reported as **Failed** with an error code and message. If the printer is not ready (offline, busy, out of media, error), jobs wait without using any attempts. If the printer does not confirm within `queue.printTimeoutMs`, the hub cancels the print and asks the adapter what happened. It retries only if the badge is confirmed not printed; otherwise it reports `PRINT_UNCONFIRMED` rather than risk a duplicate. After a crash during printing, the adapter is asked whether the job finished, so it is never printed twice. If the adapter cannot tell, the job is reported as `PRINT_INTERRUPTED` for an admin to reprint. |
| Revocation | If iConnect rejects the credential, the hub cancels the jobs it received under that pairing, deletes the credential and asks for a new pairing code. |

### Printer adapters

`src/printers/PrinterAdapter.js` defines the interface. The core service contains no printer-specific logic.

| Method | Purpose |
|--------|---------|
| `initialise()` | Open the device or restore state |
| `discover()` | List attached printers |
| `getStatus()` | Return `{ state }`: READY, BUSY, OFFLINE, OUT_OF_MEDIA, LOW_INK or ERROR (READY and LOW_INK can print) |
| `printBadge(request)` | Print rendered PNG/PDF badges. Resolves only after the printer confirms the job, and returns success, or a temporary or permanent failure with a code |
| `testPrint(request)` | Print a local test badge |
| `cancelJob(jobId)` | Cancel the job if possible |
| `getCapabilities()` | Report formats, DPI and media |
| `getJobOutcome(jobId)` | Used for crash recovery: printed, not printed or unknown |

Adapters are registered in `src/printers/registry.js`, and `printer.adapter` in the config selects one.

`MockPrinterAdapter` supports every state above. It can also simulate a slow printer, temporary failures, permanent failures, disconnect/reconnect and a random failure percentage. Its state is kept across restarts. Each successful print writes `JOB-<number>.png`, `.pdf` and `.json` to `/var/lib/iconnect-print-hub/virtual-prints/`.

### Diagnostics page

The diagnostics page is at `http://localhost:8787`. It shows the hub ID, version, connection, station, printer, queue, last job and uptime. It also has the mock printer controls, a local test print and a browser for the virtual prints.

- By default it listens on localhost only. `"bind": "lan"` exposes it on the local network, but requests from public IP addresses and foreign `Host` headers are always refused, and actions need a custom header.
- It never shows credentials.
- The service never depends on the page: if the page cannot start, a warning is logged and printing continues.
- To view it from a laptop while it is bound to localhost, use `ssh -L 8787:localhost:8787 pi@<hub>`.

## Configuration

Settings are read from `/etc/iconnect-print-hub/config.json`. `ICPH_*` environment variables override the file, and `config/config.example.json` lists every key. Run `iconnect-print-hub check-config` to validate the file.

Reserved for later phases (present in the config but not implemented in Phase 1):

- `appliance.profile` / `appliance.imageVersion`: the master appliance OS image.
- `updates.*`: managed updates. `status` already reports `updateReadiness`, which is "ready" only when the queue is empty and the hub has been quiet for `quietMinutesBeforeUpdate`, so a future updater never interrupts a live event. Releases are installed side by side under `/opt/iconnect-print-hub/releases`, so updates and rollbacks can switch the `current` symlink.
- `network.setupHotspot.*`: Wi-Fi setup hotspot for commissioning. Enabling it only logs a warning.

## Filesystem layout

```
/opt/iconnect-print-hub/releases/<version>/   software (root-owned, read-only to the service)
/opt/iconnect-print-hub/current -> releases/<version>
/etc/iconnect-print-hub/config.json           configuration (root:iconnect-print-hub 0640)
/var/lib/iconnect-print-hub/                  state (0700): secure/, queue.sqlite, status.json, printer/, virtual-prints/
/var/log/iconnect-print-hub/print-hub.log     JSON lines, rotated at 5 MB × 5 files
/etc/systemd/system/iconnect-print-hub.service
```

The systemd unit starts the hub at boot after the network is online. It restarts on failure with no restart limit, and stops gracefully on SIGTERM: the current print finishes and the outbox is flushed. The service runs as an unprivileged, sandboxed user.

## Development

```bash
cd print-hub
npm ci
npm test                    # unit + integration tests (in-process fake iConnect)
npm run check:renderer      # fails if vendor/badgeRenderer drifted from ../shared/badgeRenderer
npm run sync:renderer       # re-copy the shared renderer after changing it in iConnect
npm run acceptance          # brief §45 tests 1–10, simulated (see acceptance/RUNBOOK.md)
npm run dev                 # run against a local iConnect at http://localhost:5000 (config/dev.json)
```

The badge renderer is **vendored** from `shared/badgeRenderer` so the hub stays standalone. `vendor/badgeRenderer/VENDORED.json` records a checksum of every file, and the drift check runs as part of the iConnect regression suite. If you move this folder to its own repository, keep the vendored copy and the sync script, and set `ICPH_RENDERER_SOURCE` to an iConnect checkout's `shared/badgeRenderer` when syncing.

Requirements: Node.js 22.13 or later (for the built-in `node:sqlite` and `WebSocket`). Badge text is drawn from glyph outlines bundled with the renderer, so it does not depend on system fonts.
