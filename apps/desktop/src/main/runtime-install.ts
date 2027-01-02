// The desktop owns only its versioned per-user installs. Never replace a
// system binary, stop another profile, or interrupt a running worker.
export function managedCommand(version: string, profile?: string): string {
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version) || (profile && !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(profile))) throw new Error('Invalid runtime release') // i18n-ignore: internal
  // i18n-ignore: POSIX shell program sent verbatim over SSH
  return `set -eu
umask 077
case "$(uname -sm)" in
  "Linux x86_64") arch=x64 ;;
  "Linux aarch64"|"Linux arm64") arch=arm64 ;;
  *) echo "Automatic runtime installation requires Linux x64 or arm64" >&2; exit 127 ;;
esac
root="$HOME/.local/share/agentkeeper/desktop-releases"
dest="$root/${version}-$arch"
if ! test -x "$dest/bin/agentkeeperd"; then
  mkdir -p "$root"
  tmp=$(mktemp -d "$root/.install.XXXXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  (
    cd "$tmp"
    file=agentkeeperd-${version}-linux-$arch.tar.gz
    base=https://github.com/charlesreffett/agentkeeper/releases/download/desktop-v${version}
    for asset in "$file" "$file.sha256"; do
      curl -fsSL --proto '=https' --proto-redir '=https' --max-time 90 -o "$asset" "$base/$asset"
    done
    hash=$(cut -c1-64 "$file.sha256")
    printf '%s  %s\\n' "$hash" "$file" | sha256sum -c - >&2
    mkdir release
    tar -xzf "$file" --strip-components=1 -C release
    test "$(cat release/VERSION)" = "${version}"
    mv -T release "$dest" || test -x "$dest/bin/agentkeeperd"
  )
  rm -rf "$tmp"
  trap - EXIT
fi
exec "$dest/bin/agentkeeperd" connect --stdio${profile ? ' --profile ' + profile : ''}`
}
