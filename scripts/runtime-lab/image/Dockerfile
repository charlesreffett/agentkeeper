# AgentKeeper runtime lab: one Linux host, several accounts, each with its own runtime.
# Built by scripts/runtime-lab/lab.sh; see docs/runtime/smoke-testing.md.
ARG BASE=debian:bookworm-slim
FROM ${BASE}
ARG STUB=1
ARG SYSTEMD=0
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssh-server git ca-certificates procps sudo less curl python3 \
 && if [ "$SYSTEMD" = 1 ]; then apt-get install -y --no-install-recommends systemd systemd-sysv dbus dbus-user-session libpam-systemd; fi \
 && rm -rf /var/lib/apt/lists/*
# No libsecret and no keyring: the runtime must fall back to the encrypted secrets file.
COPY agentkeeperd.tar.gz /tmp/agentkeeperd.tar.gz
RUN mkdir -p /opt/agentkeeper \
 && tar -xzf /tmp/agentkeeperd.tar.gz -C /opt/agentkeeper --strip-components=1 \
 && ln -s /opt/agentkeeper/bin/agentkeeperd /opt/agentkeeper/bin/ak /usr/local/bin/ \
 && /opt/agentkeeper/bin/agentkeeperd version
COPY setup-users.sh install-keys.sh entrypoint.sh /usr/local/sbin/
RUN chmod 755 /usr/local/sbin/*.sh && STUB=$STUB SYSTEMD=$SYSTEMD /usr/local/sbin/setup-users.sh && rm /tmp/agentkeeperd.tar.gz
EXPOSE 22
CMD ["/usr/local/sbin/entrypoint.sh"]
