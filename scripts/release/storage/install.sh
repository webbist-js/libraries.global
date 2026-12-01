#!/bin/sh
set -eu
cd "$(dirname "$0")"
install -d -m 700 /var/backups/libraries-global
install -d -m 755 /etc/systemd/journald.conf.d
install -m 644 70-production-storage.conf /etc/systemd/journald.conf.d/
install -m 644 storage.compose.yml /opt/libraries-global/
for name in libraries-global-backup libraries-global-storage-cleanup; do
    install -m 755 "$name" /usr/local/sbin/
    install -m 644 "$name.service" "$name.timer" /etc/systemd/system/
done
systemctl daemon-reload
systemctl restart systemd-journald
systemctl enable --now libraries-global-backup.timer libraries-global-storage-cleanup.timer
