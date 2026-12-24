#!/bin/sh
set -eu
ssh-keygen -A >/dev/null
/usr/local/sbin/install-keys.sh
exec /usr/sbin/sshd -D -e
