#!/usr/bin/env bash
# Remove the iConnect Print Hub service and software.
#
#   sudo ./uninstall.sh            keep identity, credential, queue, config and logs
#   sudo ./uninstall.sh --purge    also delete them (the hub must then be paired again
#                                  and will have a NEW hub ID; revoke the old one in iConnect)
set -euo pipefail

SERVICE=iconnect-print-hub
SERVICE_USER=iconnect-print-hub
PURGE=0
[[ "${1:-}" == "--purge" ]] && PURGE=1
[[ $EUID -eq 0 ]] || { echo "Run with sudo" >&2; exit 1; }

if systemctl list-unit-files "$SERVICE.service" >/dev/null 2>&1; then
  systemctl disable --now "$SERVICE" 2>/dev/null || true
fi
rm -f "/etc/systemd/system/$SERVICE.service" /usr/local/bin/$SERVICE /etc/systemd/journald.conf.d/iconnect-print-hub.conf
systemctl daemon-reload
rm -rf /opt/iconnect-print-hub

if [[ $PURGE -eq 1 ]]; then
  rm -rf /var/lib/iconnect-print-hub /var/log/iconnect-print-hub /etc/iconnect-print-hub
  id "$SERVICE_USER" >/dev/null 2>&1 && userdel "$SERVICE_USER" || true
  echo "Removed the Print Hub and all of its data. Revoke this hub in iConnect → Print Stations."
else
  echo "Removed the Print Hub software. Identity, pairing, queue and logs were kept in"
  echo "/var/lib/iconnect-print-hub, /etc/iconnect-print-hub and /var/log/iconnect-print-hub."
fi
