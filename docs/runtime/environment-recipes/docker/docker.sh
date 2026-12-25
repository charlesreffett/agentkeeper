#!/bin/sh
# Reference environment recipe: one local Docker container per environment.
# See docs/runtime/environments.md. Copy this folder to .agentkeeper/environments/docker.
#
#   docker.sh create|status|suspend|resume|destroy|list
#
# Optional variables for the recipe's "env":
#   DOCKER_ENV_IMAGE       image tag to build and run (default agentkeeper-environment)
#   DOCKER_ENV_REPOSITORY  Git URL to clone into ~/src on create
set -eu
here=$(cd "$(dirname "$0")" && pwd)
image=${DOCKER_ENV_IMAGE:-agentkeeper-environment}

# Asks by label instead of `docker inspect`, so "no such container" and "Docker
# is not running" stay apart: the second one fails here.
state() { docker ps --all --filter "label=agentkeeper.environment=$AGENTKEEPER_ENV_ID" --format '{{.State}}'; }

ssh_json() {
  port=$(docker port "$AGENTKEEPER_ENV_ID" 22/tcp | sed -n '1s/.*://p')
  # Read through Docker, not over the network, so the key can be trusted.
  key=$(docker exec "$AGENTKEEPER_ENV_ID" cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)
  printf '{"host":"127.0.0.1","port":%s,"user":"dev","hostKey":"%s"}' "$port" "$key"
}

wait_for_key() {
  tries=0
  until docker exec "$AGENTKEEPER_ENV_ID" test -s /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null; do
    tries=$((tries + 1)); [ "$tries" -lt 60 ] || { echo "sshd did not start" >&2; exit 1; }
    sleep 0.5
  done
}

case "${1:-}" in
  create)
    docker build --tag "$image" "$here"
    # Docker picks a free port, reachable from this computer only.
    docker run --detach --name "$AGENTKEEPER_ENV_ID" --hostname "$AGENTKEEPER_ENV_ID" \
      --label "agentkeeper.environment=$AGENTKEEPER_ENV_ID" --label "agentkeeper.owner=$AGENTKEEPER_ENV_OWNER" \
      --publish 127.0.0.1::22 "$image"
    wait_for_key
    docker exec --interactive --user dev "$AGENTKEEPER_ENV_ID" sh -c 'umask 077; cat > ~/.ssh/authorized_keys' < "$AGENTKEEPER_ENV_AUTHORIZED_KEYS_FILE"
    if [ -n "${DOCKER_ENV_REPOSITORY:-}" ]; then
      docker exec --user dev --env "REPOSITORY=$DOCKER_ENV_REPOSITORY" "$AGENTKEEPER_ENV_ID" sh -c 'mkdir -p ~/src && cd ~/src && git clone -- "$REPOSITORY"'
    fi
    printf '{"ssh":%s,"resource":"%s"}\n' "$(ssh_json)" "$AGENTKEEPER_ENV_ID" > "$AGENTKEEPER_ENV_OUTPUT"
    ;;
  status)
    current=$(state)
    case "$current" in
      '') echo '{"state":"destroyed"}' ;;
      running) wait_for_key; printf '{"state":"running","ssh":%s}\n' "$(ssh_json)" ;;
      exited|paused|dead) echo '{"state":"suspended"}' ;;
      *) echo '{"state":"pending"}' ;;
    esac > "$AGENTKEEPER_ENV_OUTPUT"
    ;;
  suspend) docker stop --time 10 "$AGENTKEEPER_ENV_ID" ;;
  resume)
    docker start "$AGENTKEEPER_ENV_ID"
    wait_for_key
    # The published port changes when a container starts again.
    printf '{"ssh":%s}\n' "$(ssh_json)" > "$AGENTKEEPER_ENV_OUTPUT"
    ;;
  destroy)
    # Succeeds when the container is already gone.
    current=$(state)
    [ -z "$current" ] || docker rm --force --volumes "$AGENTKEEPER_ENV_ID"
    ;;
  list)
    entries=$(docker ps --all --filter "label=agentkeeper.owner=$AGENTKEEPER_ENV_OWNER" --format '{"id":"{{.Label "agentkeeper.environment"}}"}' | paste -sd, -)
    printf '{"environments":[%s]}\n' "$entries" > "$AGENTKEEPER_ENV_OUTPUT"
    ;;
  *) echo "usage: docker.sh create|status|suspend|resume|destroy|list" >&2; exit 64 ;;
esac
