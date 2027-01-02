# Run your own relay

A relay lets your computers and phone reach a runtime from any network. The runtime
dials out to the relay, so it needs no open port, VPN, or reverse proxy. AgentKeeper
does not host one: you run it, on any small server with a public address.

The relay only passes encrypted connections along. Each one is encrypted between your
device and the runtime, and devices accept only the runtime's own certificate, so whoever
runs the relay cannot read or change what it carries. They can see which addresses
connect to which runtime, when, and how much they send, and they can cut connections off.

## What you need

- A Linux server or a Mac with a public address, and one open TCP port. 443 passes most
  firewalls.
- A domain name with two DNS records that point at the server, here for
  `relay.example.com`:

  | Name | Type | Value |
  |---|---|---|
  | `relay.example.com` | `A` / `AAAA` | the server's address |
  | `*.relay.example.com` | `A` / `AAAA` | the server's address |

You need no web server and no certificate from an authority. Nothing else can use the same
port, and a proxy that ends TLS in front of the relay, such as Cloudflare's, does not work.

Without a domain, a public wildcard service such as `sslip.io` works for a trial:
`--domain 203-0-113-5.sslip.io` for the address 203.0.113.5. You then depend on that
service for name lookups.

## Start it

The relay is part of `agentkeeperd`. [Install it](running-a-server.md#install), then:

```sh
agentkeeperd relay serve --domain relay.example.com
```

It prints a link that starts with `agentkeeper://relay`. **Anyone who has the link can use
your relay**, though not reach your runtimes, so treat it like a password. `--port` picks
another port, `--listen` one network address, and `--data` the folder for its key
(`~/.agentkeeper/relay` by default). Back that folder up: with a new key, every runtime
needs the new link.

### As a service

On Linux, save this as `/etc/systemd/system/agentkeeper-relay.service`:

```ini
[Unit]
Description=AgentKeeper relay
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/opt/agentkeeper/bin/agentkeeperd relay serve --domain relay.example.com
DynamicUser=yes
StateDirectory=agentkeeper-relay
AmbientCapabilities=CAP_NET_BIND_SERVICE
LimitNOFILE=16384
ProtectHome=yes
Restart=always

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl enable --now agentkeeper-relay
sudo /opt/agentkeeper/bin/agentkeeperd relay link --data /var/lib/agentkeeper-relay
```

The log never contains the link.

### In a container

```sh
docker run -d --name agentkeeper-relay --restart unless-stopped \
  --read-only --cap-drop ALL --user 1000:1000 -p 443:443 \
  -v /opt/agentkeeper:/opt/agentkeeper:ro -v /srv/agentkeeper-relay:/data \
  debian:bookworm-slim \
  /opt/agentkeeper/bin/agentkeeperd relay serve --domain relay.example.com --data /data
docker exec agentkeeper-relay /opt/agentkeeper/bin/agentkeeperd relay link --data /data
```

`/srv/agentkeeper-relay` must belong to user 1000. For another port, change both sides of
`-p` and add `--port`, because the link carries the port the relay listens on.

## Use it

On each runtime you want to reach, open **Settings → Connections → Sharing & access →
Relay** and paste the link. On a server
(`ak` is [short for `agentkeeperd`](running-a-server.md#the-short-name)):

```sh
ak up --relay 'agentkeeper://relay?…'   # add --no-lan to allow the relay only
ak relay status
ak relay off
```

Then [pair a phone](../remote-access.md#pair-a-device) or [another
computer](../remote-access.md#connect-another-computer) as usual. Their links now include
the relay's address. Devices try the direct addresses first and use the relay when none
answers. **Devices paired earlier do not know the new address, so pair them again.**

- The runtime connects to the relay only while a device is paired or being paired.
- `relay use <link>` only saves the link; `up --relay` also turns on the device access that the relay needs.
- To be reachable through the relay alone, use `up --no-lan` or set phone access to **This computer only**.
- The relay needs the self-signed certificate under phone access, which is what devices pin.
- Only paired devices get through. Access tokens and the MCP endpoint do not work over a relay.
- Turning the relay off and on again keeps the runtime's address on it.

## Look after it

- **New link:** `agentkeeperd relay link --new-key`, then restart the relay. Every runtime
  needs the new link; devices stay paired. Use this when somebody should no longer use your
  relay, because a single runtime cannot be removed.
- **Upgrade:** install the new version and restart the relay. Connections come back by themselves
  within a minute or two.
- **Limits:** 512 runtimes, 256 connections to each, 4,096 in total, and 128 from one
  address. Traffic is not limited or counted.

| The runtime says | Do this |
|---|---|
| The relay cannot be reached | Check both DNS records, the firewall, and that the relay runs |
| Its certificate does not match the link | Something else answers on that port, or the relay lost its data folder. Get its current link |
| The relay no longer accepts this link | Its key was replaced. Get the new link |
| Another copy of this runtime is using the same name | A machine was cloned with its AgentKeeper data. Use the relay on one of them only |
