#!/usr/bin/env bash
set -euo pipefail
IFS=$'\n\t'
ROOT=$(CDPATH='' cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
TMP=$(mktemp -d "${TMPDIR:-/tmp}/rudtal-portable-test.XXXXXX")
trap 'rm -rf "$TMP"' EXIT HUP INT TERM
pass=0
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }
ok() { pass=$((pass + 1)); printf 'ok %d - %s\n' "$pass" "$1"; }
mode() { stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1"; }
make_root() { local d=$1; mkdir -p "$d/scripts" "$d/tools"; git init -q "$d"; cp "$ROOT/scripts/install-tools" "$ROOT/scripts/rudtal" "$ROOT/scripts/age-key-from-1password.sh" "$ROOT/scripts/render.sh" "$ROOT/scripts/validate.sh" "$d/scripts/"; chmod +x "$d/scripts/"*; }
make_binary() { cat >"$1" <<'EOF'
#!/usr/bin/env bash
case "${1:-}" in --version|version) printf '%s\n' 'fixture v0.0.0-fixture' ;; *) printf '%s\n' 'fixture v0.0.0-fixture' ;; esac
EOF
chmod 755 "$1"; }
sha() { shasum -a 256 "$1" | awk '{print $1}'; }

fixture="$TMP/root with spaces"; make_root "$fixture"; make_binary "$TMP/talosctl"
checksum=$(sha "$TMP/talosctl")
: >"$fixture/tools/manifest.tsv"
for pair in 'darwin amd64' 'darwin arm64' 'linux amd64' 'linux arm64'; do IFS=' ' read -r test_os test_arch <<<"$pair"; printf 'talosctl\tv0.0.0-fixture\t%s\t%s\tfile://%s\t%s\traw\ttalosctl\n' "$test_os" "$test_arch" "$TMP/talosctl" "$checksum" >>"$fixture/tools/manifest.tsv"; done
for pair in 'Darwin x86_64' 'Darwin arm64' 'Linux x86_64' 'Linux aarch64'; do IFS=' ' read -r test_os test_arch <<<"$pair"; RUDTAL_ALLOW_INSECURE_TEST_DOWNLOADS=1 RUDTAL_TEST_OS="$test_os" RUDTAL_TEST_ARCH="$test_arch" "$fixture/scripts/install-tools" talosctl >/dev/null; rm -f "$fixture/.tools/bin/talosctl"; done
ok 'all supported OS and architecture mappings install from a spaced path'
if RUDTAL_ALLOW_INSECURE_TEST_DOWNLOADS=1 RUDTAL_TEST_OS=FreeBSD RUDTAL_TEST_ARCH=amd64 "$fixture/scripts/install-tools" talosctl >/dev/null 2>&1; then fail 'unsupported platform accepted'; fi
ok 'unsupported platform is rejected'
printf 'talosctl\tv0.0.0-fixture\tlinux\tamd64\tfile://%s\t%s\traw\ttalosctl\n' "$TMP/talosctl" "0000000000000000000000000000000000000000000000000000000000000000" >"$fixture/tools/bad.tsv"
if RUDTAL_ALLOW_INSECURE_TEST_DOWNLOADS=1 RUDTAL_MANIFEST="$fixture/tools/bad.tsv" RUDTAL_TEST_OS=Linux RUDTAL_TEST_ARCH=x86_64 "$fixture/scripts/install-tools" talosctl >/dev/null 2>&1; then fail 'bad checksum accepted'; fi
[ ! -e "$fixture/.tools/bin/talosctl" ] || fail 'bad checksum installed a binary'
ok 'checksum mismatch leaves no installed binary'
mkdir -p "$TMP/slowbin"
cat >"$TMP/slowbin/curl" <<'EOF'
#!/usr/bin/env bash
while [ "$#" -gt 0 ]; do if [ "$1" = --output ]; then output=$2; shift 2; else shift; fi; done
: >"$output"
sleep 3
EOF
chmod 755 "$TMP/slowbin/curl"
rm -f "$fixture/.tools/cache/talosctl-v0.0.0-fixture-linux-amd64"
PATH="$TMP/slowbin:$PATH" RUDTAL_ALLOW_INSECURE_TEST_DOWNLOADS=1 RUDTAL_TEST_OS=Linux RUDTAL_TEST_ARCH=x86_64 "$fixture/scripts/install-tools" talosctl >/dev/null 2>&1 &
installer_pid=$!; sleep 1; kill -INT "$installer_pid" 2>/dev/null || true; wait "$installer_pid" || true
compgen -G "$fixture/.tools/cache/.download.*" >/dev/null && fail 'interrupt left temporary download' || true
ok 'interruption removes private temporary download'
mkdir -p "$TMP/archive"
printf '%s\n' '#!/bin/sh' '[ "$*" = "version --client" ] || exit 1' \
  'printf "%s\n" "flux version v0.0.0-fixture"' >"$TMP/archive/flux"
chmod 755 "$TMP/archive/flux"
tar -czf "$TMP/flux.tar.gz" -C "$TMP/archive" flux
printf 'flux\tv0.0.0-fixture\tlinux\tamd64\tfile://%s\t%s\ttar.gz\tflux\n' "$TMP/flux.tar.gz" "$(sha "$TMP/flux.tar.gz")" >"$fixture/tools/archive.tsv"
printf '%s\n' '#!/bin/sh' '[ "$1" = --version ] || exit 1' \
  'printf "%s\n" "sops 3.13.0"' >"$TMP/sops"
chmod 755 "$TMP/sops"
printf 'sops\tv3.13.0\tlinux\tamd64\tfile://%s\t%s\traw\tsops\n' "$TMP/sops" "$(sha "$TMP/sops")" >>"$fixture/tools/archive.tsv"
RUDTAL_ALLOW_INSECURE_TEST_DOWNLOADS=1 RUDTAL_MANIFEST="$fixture/tools/archive.tsv" RUDTAL_TEST_OS=Linux RUDTAL_TEST_ARCH=x86_64 "$fixture/scripts/install-tools" flux sops >/dev/null
[ "$(mode "$fixture/.tools/bin/flux")" = 755 ] && [ "$(mode "$fixture/.tools")" = 700 ] || fail "unsafe installed modes: bin=$(mode "$fixture/.tools/bin/flux"), tools=$(mode "$fixture/.tools")"
RUDTAL_ALLOW_INSECURE_TEST_DOWNLOADS=1 RUDTAL_MANIFEST="$fixture/tools/archive.tsv" RUDTAL_TEST_OS=Linux RUDTAL_TEST_ARCH=x86_64 "$fixture/scripts/install-tools" flux sops >/dev/null
ok 'offline Flux and SOPS install from verified downloads'
printf '%s\n' '#!/bin/sh' 'printf wrong-version' >"$fixture/.tools/bin/flux"; chmod 755 "$fixture/.tools/bin/flux"
if RUDTAL_ALLOW_INSECURE_TEST_DOWNLOADS=1 RUDTAL_MANIFEST="$fixture/tools/archive.tsv" RUDTAL_TEST_OS=Linux RUDTAL_TEST_ARCH=x86_64 "$fixture/scripts/install-tools" flux >/dev/null 2>&1; then fail 'version mismatch replaced without review'; fi
ok 'installed version mismatch requires explicit replacement'

admin="$TMP/admin"; make_root "$admin"; mkdir -p "$admin/.tools/bin" "$TMP/mockbin"; cp "$ROOT/tools/manifest.tsv" "$admin/tools/manifest.tsv"
for tool in kubectl talosctl flux helm sops age age-keygen cosign; do make_binary "$admin/.tools/bin/$tool"; done
cat >"$TMP/mockbin/tailscale" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = configure ]; then : "${KUBECONFIG:?}"; printf 'fixture-config\n' >"$KUBECONFIG"; exit 0; fi
[ "$1" = status ] && exit 0
EOF
cat >"$admin/.tools/bin/kubectl" <<'EOF'
#!/usr/bin/env bash
case "$*" in
  *'get --raw=/readyz'*) exit 0 ;;
  *'auth can-i get nodes'*) printf 'yes\n' ;;
  *'auth can-i get secrets'*) printf 'no\n' ;;
  *'get nodes'*) printf 'nodes\n' ;;
  *'get daemonset/cilium deployment/cilium-operator'*) printf 'cilium and operator\n' ;;
  *) exit 1 ;;
esac
EOF
chmod 755 "$TMP/mockbin/tailscale" "$admin/.tools/bin/kubectl"
PATH="$TMP/mockbin:$PATH" "$admin/scripts/rudtal" routine-access --hostname fixture-api >/dev/null
[ -f "$admin/state/routine/kubeconfig" ] && [ "$(mode "$admin/state/routine/kubeconfig")" = 600 ] || fail 'routine kubeconfig not isolated'
ok 'routine access uses an explicit protected kubeconfig and fixture RBAC outcomes'
status_output=$(PATH="$TMP/mockbin:$PATH" "$admin/scripts/rudtal" status)
case "$status_output" in *'cilium and operator'*) ;; *) fail 'status did not read both Cilium workloads' ;; esac
ok 'status reads the Cilium DaemonSet and Operator Deployment'
recovery="$TMP/recovery"; make_root "$recovery"; mkdir -p "$recovery/.tools/bin" "$recovery/talos/patches/nodes" "$TMP/recovery-bin"
cat >"$recovery/versions.env" <<'EOF'
TALOS_VERSION=v1.12.12
KUBERNETES_VERSION=1.35.8
CLUSTER_NAME=fixture
CLUSTER_ENDPOINT=https://fixture.invalid:6443
CONTROL_PLANE_INSTALL_DISK=/dev/null
EOF
printf '%s\n' 'creation_rules:' '  - age: age1fixturepublicrecipientonly' >"$recovery/.sops.yaml"
touch "$recovery/talos/secrets.sops.yaml" "$recovery/talos/patches/common.yaml" "$recovery/talos/patches/controlplane.yaml" "$recovery/talos/patches/nodes/rudtal-cp-1.yaml"
cat >"$recovery/.tools/bin/age-keygen" <<'EOF'
#!/bin/sh
cat >/dev/null
printf '%s\n' age1fixturepublicrecipientonly
EOF
cat >"$recovery/.tools/bin/sops" <<'EOF'
#!/bin/sh
exit 0
EOF
cat >"$recovery/.tools/bin/kubectl" <<'EOF'
#!/bin/sh
exit 0
EOF
cat >"$recovery/.tools/bin/talosctl" <<'EOF'
#!/usr/bin/env bash
if [ "$1" = gen ]; then
  next=0; for arg in "$@"; do if [ "$next" = 1 ]; then output=$arg; break; fi; [ "$arg" = --output ] && next=1; done
  mkdir -p "$output"; : >"$output/controlplane.yaml"; : >"$output/talosconfig"; exit 0
fi
case "$*" in *kubeconfig*) for arg in "$@"; do output=$arg; done; : >"$output" ;; esac
exit 0
EOF
cat >"$TMP/recovery-bin/op" <<'EOF'
#!/bin/sh
printf '%s\n' AGE-SECRET-FAKE-NOT-A-CREDENTIAL
EOF
chmod 755 "$recovery/.tools/bin/"* "$TMP/recovery-bin/op"
if ! recovery_output=$(PATH="$TMP/recovery-bin:$PATH" RUDTAL_AGE_OP_REF='op://fixture/item/age-identity' "$recovery/scripts/rudtal" recover-admin --confirm-recover-admin 2>&1); then printf '%s\n' "$recovery_output" >&2; fail 'fake recovery failed'; fi
case "$recovery_output" in *AGE-SECRET-FAKE*) fail 'recovery printed fixture identity' ;; esac
[ -f "$recovery/state/recovery/kubeconfig" ] && [ "$(mode "$recovery/state/recovery/kubeconfig")" = 600 ] || fail 'recovery did not create protected kubeconfig'
ok 'fake 1Password recovery derives only public identity and prints no fixture secret'
if "$admin/scripts/rudtal" recover-admin --confirm-recover-admin >/dev/null 2>&1; then fail 'recovery accepted missing variable'; fi
ok 'recovery rejects missing 1Password reference'
ln -s /tmp "$admin/state/routine-link"
mkdir -p "$admin/state"; rm -rf "$admin/state/routine"; ln -s /tmp "$admin/state/routine"
if "$admin/scripts/rudtal" clean --dry-run >/dev/null 2>&1; then fail 'clean accepted symlink escape'; fi
rm -f "$admin/state/routine"; mkdir -p "$admin/state/routine"; touch "$admin/state/routine/kubeconfig"
clean_output=$("$admin/scripts/rudtal" clean --dry-run)
case "$clean_output" in *state/routine*) ;; *) fail 'clean dry-run omitted owned credential path' ;; esac
[ -e "$admin/state/routine/kubeconfig" ] || fail 'dry-run deleted state'
ok 'clean dry-run is contained and rejects symlink escape'
printf 'PASS: %d portable administration checks\n' "$pass"
