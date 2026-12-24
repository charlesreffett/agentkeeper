#!/bin/sh
# Copies the keys from the host's scripts/runtime-lab/.state/authorized_keys to every lab account.
set -eu
[ -f /lab/authorized_keys ] || exit 0
for user in alice bob carol erin; do
  install -m 600 -o "$user" -g "$user" /lab/authorized_keys "/home/$user/.ssh/authorized_keys"
done
