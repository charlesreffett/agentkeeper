#!/bin/sh
# Creates the lab accounts. Each has its own home (0700), git identity, and
# clone of the shared demo repository; carol also gets a per-user install.
# erin is a fresh account the smoke test resets, for first-run checks.
set -eu
VERSION=$(cat /opt/agentkeeper/VERSION)

mkdir -p /srv/git
git init -q --bare -b main /srv/git/demo.git
seed=$(mktemp -d)
git -C "$seed" init -q -b main
printf '# demo\n\nA project every lab user clones.\n' > "$seed/README.md"
git -C "$seed" add README.md
git -C "$seed" -c user.name=lab -c user.email=lab@example.invalid commit -q -m "initial commit"
git -C "$seed" push -q /srv/git/demo.git main
rm -rf "$seed"
chmod -R a+rX /srv/git
# Shared and owned by root; every account may read it.
git config --system --add safe.directory /srv/git/demo.git

uid=1001
for user in alice bob carol erin; do
  useradd --create-home --uid "$uid" --shell /bin/bash "$user"
  uid=$((uid + 1))
  chmod 700 "/home/$user"
  install -d -m 700 -o "$user" -g "$user" "/home/$user/.ssh"
  su - "$user" -c "git config --global user.name '$user (lab)' && git config --global user.email '$user@lab.invalid' && git config --global init.defaultBranch main && mkdir -p ~/src && git clone -q /srv/git/demo.git ~/src/demo"
done

# carol runs her own copy instead of /opt/agentkeeper.
su - carol -c "mkdir -p ~/.agentkeeper/runtime/$VERSION && tar -xzf /tmp/agentkeeperd.tar.gz -C ~/.agentkeeper/runtime/$VERSION --strip-components=1"

# Lab-only switches, read by sshd sessions (pam_env) and systemd user managers.
if [ "$STUB" = 1 ]; then
  cat >> /etc/environment <<ENV
AGENTKEEPER_STUB_HARNESS=1
AGENTKEEPER_LAB_METHODS=1
AGENTKEEPER_STUB_DELAY_MS=80
ENV
  mkdir -p /etc/environment.d /etc/systemd/system/agentkeeperd@.service.d
  grep AGENTKEEPER /etc/environment > /etc/environment.d/90-agentkeeper-lab.conf
  { echo '[Service]'; sed 's/^/Environment=/' /etc/environment.d/90-agentkeeper-lab.conf; } > /etc/systemd/system/agentkeeperd@.service.d/lab.conf
fi

sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/; s/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
mkdir -p /run/sshd
if [ "$SYSTEMD" = 1 ]; then
  cat > /etc/systemd/system/lab-keys.service <<UNIT
[Unit]
Description=Install lab SSH keys
Before=ssh.service
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/install-keys.sh
[Install]
WantedBy=multi-user.target
UNIT
  systemctl enable lab-keys.service ssh.service >/dev/null 2>&1 || true
  for unit in getty@tty1.service console-getty.service systemd-firstboot.service; do systemctl mask "$unit" >/dev/null 2>&1 || true; done
fi
