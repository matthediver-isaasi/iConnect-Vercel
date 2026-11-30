#!/usr/bin/env bash
# iConnect Print Hub installer for Raspberry Pi OS (64-bit, Bookworm or later) on Raspberry Pi 5.
#
#   sudo ./install.sh [--server-url https://iconn.app] [--diagnostics localhost|lan] [--force] [--skip-apt]
#
# Re-running the installer upgrades the software in place. Identity, machine
# credential, queue and configuration are kept. It refuses to restart a hub
# that still has queued jobs unless --force is given (never interrupt a live event).
set -euo pipefail

SERVICE=iconnect-print-hub
SERVICE_USER=iconnect-print-hub
PREFIX=/opt/iconnect-print-hub
CONFIG_DIR=/etc/iconnect-print-hub
CONFIG_FILE=$CONFIG_DIR/config.json
DATA_DIR=/var/lib/iconnect-print-hub
LOG_DIR=/var/log/iconnect-print-hub
UNIT_FILE=/etc/systemd/system/$SERVICE.service
NODE_MAJOR=22
NODE_MIN=22.13.0

SERVER_URL=""
DIAGNOSTICS=""
FORCE=0
SKIP_APT=0
SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33mWARNING:\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --server-url) SERVER_URL="${2:-}"; shift 2 ;;
    --diagnostics) DIAGNOSTICS="${2:-}"; shift 2 ;;
    --force) FORCE=1; shift ;;
    --skip-apt) SKIP_APT=1; shift ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) die "Unknown option $1" ;;
  esac
done

[[ $EUID -eq 0 ]] || die "Run with sudo: sudo ./install.sh"
[[ -f "$SOURCE_DIR/package.json" && -f "$SOURCE_DIR/package-lock.json" ]] || die "Run install.sh from the print-hub directory"
if [[ -n "$DIAGNOSTICS" && "$DIAGNOSTICS" != "localhost" && "$DIAGNOSTICS" != "lan" ]]; then die "--diagnostics must be localhost or lan"; fi
if [[ -n "$SERVER_URL" && "$SERVER_URL" != https://* ]]; then die "--server-url must start with https://"; fi
command -v systemctl >/dev/null || die "systemd is required"

# --- 1. Platform checks ------------------------------------------------------
say "Checking platform"
if [[ -r /etc/os-release ]]; then . /etc/os-release; fi
[[ "${ID:-}" == "debian" || "${ID:-}" == "raspbian" || "${ID_LIKE:-}" == *debian* ]] || warn "Untested OS ${PRETTY_NAME:-unknown}; Raspberry Pi OS (64-bit) is supported"
ARCH="$(uname -m)"
[[ "$ARCH" == "aarch64" ]] || warn "Architecture $ARCH: Raspberry Pi OS 64-bit (aarch64) is the supported target"
if [[ -r /proc/device-tree/model ]]; then
  MODEL="$(tr -d '\0' </proc/device-tree/model)"
  [[ "$MODEL" == *"Raspberry Pi 5"* ]] || warn "Hardware is '$MODEL'; the supported hub is a Raspberry Pi 5"
fi
FREE_KB="$(df -Pk /var | awk 'NR==2 {print $4}')"
[[ "${FREE_KB:-0}" -gt 1048576 ]] || warn "Less than 1 GB free on /var"

# --- 2. Dependencies -----------------------------------------------------------
version_ge() { [[ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" == "$2" ]]; }
node_ok() { command -v node >/dev/null && version_ge "$(node -p 'process.versions.node')" "$NODE_MIN"; }

if [[ $SKIP_APT -eq 0 ]]; then
  say "Installing system packages"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  # Fonts are required for badge text (the renderer fails loudly without them).
  apt-get install -y -qq ca-certificates curl gnupg fonts-dejavu-core >/dev/null
  if ! node_ok; then
    say "Installing Node.js $NODE_MAJOR (NodeSource)"
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null
    apt-get install -y -qq nodejs >/dev/null
  fi
fi
node_ok || die "Node.js >= $NODE_MIN is required (found $(node -v 2>/dev/null || echo none))"
NODE_BIN="$(command -v node)"
NPM_BIN="$(command -v npm)" || die "npm is required"
fc-list 2>/dev/null | grep -qi . || warn "No system fonts found; install fonts-dejavu-core or badge rendering will fail"

VERSION="$("$NODE_BIN" -p "require('$SOURCE_DIR/package.json').version")"
say "Installing iConnect Print Hub $VERSION"

# --- 3. Service user and directories -----------------------------------------
if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  say "Creating service user $SERVICE_USER"
  useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin --user-group "$SERVICE_USER"
fi
install -d -m 0755 -o root -g root "$PREFIX" "$PREFIX/releases"
install -d -m 0750 -o root -g "$SERVICE_USER" "$CONFIG_DIR"
install -d -m 0700 -o "$SERVICE_USER" -g "$SERVICE_USER" "$DATA_DIR"
install -d -m 0750 -o "$SERVICE_USER" -g "$SERVICE_USER" "$LOG_DIR"

# --- 4. Safety: never interrupt a live event ---------------------------------
if systemctl is-active --quiet "$SERVICE"; then
  DEPTH="$("$NODE_BIN" -e "try{const s=JSON.parse(require('fs').readFileSync('$DATA_DIR/status.json','utf8'));process.stdout.write(String(s.queue?.depth??0))}catch{process.stdout.write('0')}")"
  if [[ "$DEPTH" != "0" && $FORCE -eq 0 ]]; then
    die "The hub has $DEPTH queued job(s). Wait for the queue to empty or re-run with --force."
  fi
fi

# --- 5. Software release --------------------------------------------------------
RELEASE="$PREFIX/releases/$VERSION"
STAGE="$PREFIX/releases/.$VERSION.staging"
rm -rf "$STAGE"
install -d -m 0755 "$STAGE"
tar -C "$SOURCE_DIR" --exclude=./node_modules --exclude=./.dev-data --exclude=./.acceptance-data --exclude=./.git -cf - . | tar -C "$STAGE" -xf -
say "Installing Node dependencies"
(cd "$STAGE" && "$NPM_BIN" ci --omit=dev --no-audit --no-fund --loglevel=error)
"$NODE_BIN" "$STAGE/scripts/check-vendored-renderer.mjs" || die "Vendored badge renderer failed its integrity check"
(cd "$STAGE" && "$NODE_BIN" -e "require('sharp')" ) || die "sharp failed to load on this platform"
chown -R root:root "$STAGE"
chmod -R u=rwX,go=rX "$STAGE"
rm -rf "$RELEASE"
mv "$STAGE" "$RELEASE"

# --- 6. Configuration (never overwritten) ----------------------------------------
if [[ ! -f "$CONFIG_FILE" ]]; then
  say "Writing $CONFIG_FILE"
  "$NODE_BIN" -e "
    const fs = require('fs');
    const c = JSON.parse(fs.readFileSync('$RELEASE/config/config.example.json', 'utf8'));
    if ('$SERVER_URL') c.serverUrl = '$SERVER_URL';
    if ('$DIAGNOSTICS') c.diagnostics.bind = '$DIAGNOSTICS';
    fs.writeFileSync('$CONFIG_FILE', JSON.stringify(c, null, 2) + '\n');"
  chown root:"$SERVICE_USER" "$CONFIG_FILE"
  chmod 0640 "$CONFIG_FILE"
elif [[ -n "$SERVER_URL" || -n "$DIAGNOSTICS" ]]; then
  warn "$CONFIG_FILE exists and was not changed; edit it to change serverUrl/diagnostics"
fi

# --- 7. Initialise identity and database ---------------------------------------
say "Initialising identity and queue database"
INIT="$(runuser -u "$SERVICE_USER" -- env ICPH_CONFIG="$CONFIG_FILE" "$NODE_BIN" "$RELEASE/bin/iconnect-print-hub.mjs" init)"
HUB_ID="$(printf '%s' "$INIT" | "$NODE_BIN" -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>process.stdout.write(JSON.parse(s).hubId))")"

# --- 8. Activate release and systemd service -------------------------------------
ln -sfn "$RELEASE" "$PREFIX/current.new" && mv -Tf "$PREFIX/current.new" "$PREFIX/current"
sed -e "s#@NODE@#$NODE_BIN#g" -e "s#@PREFIX@#$PREFIX#g" "$RELEASE/deploy/$SERVICE.service" >"$UNIT_FILE"
chmod 0644 "$UNIT_FILE"
install -d -m 0755 /usr/local/bin
cat >/usr/local/bin/$SERVICE <<EOF
#!/bin/sh
exec env ICPH_CONFIG=$CONFIG_FILE $NODE_BIN $PREFIX/current/bin/iconnect-print-hub.mjs "\$@"
EOF
chmod 0755 /usr/local/bin/$SERVICE

# Keep journald copies bounded too (the hub rotates its own JSON log file).
install -d -m 0755 /etc/systemd/journald.conf.d
cat >/etc/systemd/journald.conf.d/iconnect-print-hub.conf <<'EOF'
[Journal]
SystemMaxUse=200M
EOF
systemctl restart systemd-journald || true

systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null
say "Starting $SERVICE"
systemctl restart "$SERVICE"

# Keep the three most recent releases for manual rollback.
ls -1dt "$PREFIX"/releases/*/ 2>/dev/null | tail -n +4 | while read -r old; do
  [[ "$(readlink -f "$PREFIX/current")/" == "$old" ]] || rm -rf "$old"
done

# --- 9. Report pairing status -----------------------------------------------------
say "Waiting for the hub to start"
for _ in $(seq 1 30); do
  if [[ -f "$DATA_DIR/status.json" ]] && runuser -u "$SERVICE_USER" -- "$NODE_BIN" -e "
      const s = JSON.parse(require('fs').readFileSync('$DATA_DIR/status.json','utf8'));
      process.exit(s.paired || s.pairing ? 0 : 1)" 2>/dev/null; then break; fi
  sleep 1
done
systemctl is-active --quiet "$SERVICE" || die "The service failed to start. See: journalctl -u $SERVICE -n 50"
echo
echo "  Hub ID:  $HUB_ID"
runuser -u "$SERVICE_USER" -- env ICPH_CONFIG="$CONFIG_FILE" "$NODE_BIN" "$PREFIX/current/bin/iconnect-print-hub.mjs" status || true
echo
echo "  If unpaired, enter the pairing code in iConnect → Print Stations → Pair hub."
echo "  Status:  sudo iconnect-print-hub status     Logs: $LOG_DIR/print-hub.log (journalctl -u $SERVICE)"
echo "  Diagnostics page: http://localhost:8787 (on the Pi; 'lan' bind exposes it to the local network only)"
