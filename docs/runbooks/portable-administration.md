# Portable administration

**Status:** S10A implementation complete; S10B is a supervised, unexecuted drill.

This is a Bash 3.2+ workflow for trusted macOS amd64/arm64 and Linux amd64/arm64
administration machines. It never installs globally: all pinned executables go in
`.tools/bin`, download cache stays in `.tools/cache`, and credentials stay in
ignored `state/` directories (0700), with files mode 0600.

## First use from a fresh clone

```sh
./scripts/rudtal doctor --offline
./scripts/rudtal tools
./scripts/rudtal doctor
```

`doctor` derives the repository root, confirms this is a Git worktree, reports
external Git/Tailscale/1Password CLI availability and non-secret authentication
state, checks local tool availability, and enforces local state modes. It does
not sign in or reveal account state. `tools` downloads only HTTPS release assets,
verifies their pinned SHA-256 before extraction/execution, extracts only declared
archive members, validates their version, then atomically installs mode-0755
binaries. A mismatched installed binary is refused; `tools --replace <tool>` is
the explicit reviewed replacement path.


CI runs this credentialless fixture suite on GitHub-hosted Linux amd64 and macOS
arm64. Linux arm64 hosted runners are available only for public repositories, so
this private repository retains all-four-platform fixture coverage rather than
assuming a paid/self-hosted runner; macOS amd64 likewise remains fixture-covered.

| Tool | Pin |
|---|---|
| Talos client | `v1.12.12` |
| Kubernetes client | `v1.35.8` |
| Flux CLI | `v2.9.5` |
| Helm | `v3.19.0` |
| SOPS | `v3.13.3` |
| age / age-keygen | `v1.3.2` |
| Cosign | `v3.1.3` |

`tools/manifest.tsv` is the single machine-readable source of URL, platform,
archive handling, executable member and SHA-256 pin for every supported pair.
The metadata was verified on 2026-09-08 against the [Talos
release](https://github.com/siderolabs/talos/releases/tag/v1.12.12), [Kubernetes
checksums](https://dl.k8s.io/release/v1.35.8/bin/), [Flux
release](https://github.com/fluxcd/flux2/releases/tag/v2.9.5), [Helm
checksums](https://get.helm.sh/), [SOPS release](https://github.com/getsops/sops/releases/tag/v3.13.3),
[age release](https://github.com/FiloSottile/age/releases/tag/v1.3.2), and
[Cosign release](https://github.com/sigstore/cosign/releases/tag/v3.1.3).

## Trust boundaries

- **Git** authenticates access to repository inputs; it grants neither tailnet nor
  cluster access.
- **Tailscale plus Kubernetes RBAC** provides routine Kubernetes access. The
  tailnet proxy identifies the caller; Kubernetes RBAC decides each action.
- **Talos client credentials** are independent mTLS credentials for the Talos
  machine API. They do not inherit Kubernetes or Tailscale access and port 50000
  needs its own approved network path.
- **SOPS plus 1Password** is break-glass recovery only. The encrypted Talos
  identity is in Git; the age identity remains in the dedicated 1Password item.
  Neither by itself recreates administrator access.

## Routine Kubernetes access

S08C closed on 2026-11-01. Use the dedicated ProxyGroup for routine access.
Keep the in-process Operator proxy as a secondary path through S10B. Keep the
existing `canary` name to avoid replacing the device and certificate:

```sh
./scripts/rudtal routine-access --hostname rudtal-k8s-api-canary
```

The hostname can instead be supplied in `RUDTAL_TAILSCALE_HOSTNAME`; the wrapper
validates it and never embeds a tailnet suffix. It invokes `tailscale configure
kubeconfig` with `KUBECONFIG=state/routine/kubeconfig`, so it never modifies the
caller’s default config/context. It then checks `/readyz`, an expected allowed
`get nodes`, and expected denied `get secrets --all-namespaces`; it makes no
mutating Kubernetes request. Keep the in-process Operator endpoint as the
secondary path during S10B. This does not make the API proxy a production
availability guarantee.

## Scoped Talos clients

Use a short-lived role-specific client only over the separately approved Talos
machine-API path:

```sh
./scripts/rudtal scoped-talos issue --role reader --node <control-plane> \
  --admin-config state/recovery/rendered/rudtal-cp-1/talosconfig --confirm
```

`reader` maps to `os:reader`; `operator` maps to `os:operator`. The wrapper calls
Talos v1.12.12 `config new --roles os:<role> --crt-ttl 720h`, stores the result in
`state/scoped/` with mode 0600, and `scoped-talos check --config PATH` displays
only Talos’s non-secret config metadata. Thirty days bounds a temporary trusted
machine while avoiding frequent routine issuance. Talos client certificates are
not individually revocable. Expiry is normal containment; suspected compromise
requires Talos CA rotation or a new cluster identity. Source: [Talos PKI and
client configuration](https://docs.siderolabs.com/talos/v1.12/security/cert-management).

## Break-glass recovery

`recover-admin` is intentionally not routine access and requires an explicit
flag. It rejects `SOPS_AGE_KEY_FILE` and `SOPS_AGE_KEY`, requires a locally set
`RUDTAL_AGE_OP_REF`, and uses `SOPS_AGE_KEY_CMD=scripts/age-key-from-1password.sh`.
The helper sends `op read` output only to SOPS/age; neither reference nor identity
is printed. The path derives and compares only the public age recipient,
decrypt-tests to `/dev/null`, renders/validates only under `state/recovery/`, and
retrieves a fresh kubeconfig at an explicit path. It never accepts an old
kubeconfig or talosconfig as recovery source.

```sh
export RUDTAL_AGE_OP_REF='op://<vault>/<item>/age-identity'
./scripts/rudtal recover-admin --confirm-recover-admin
```

Do not run this while testing S10A. `ONEPASSWORD_RECOVERY.md` records rotation,
loss and the protected-file fallback.

## Status, cleanup, and failure recovery

`./scripts/rudtal status` reads only explicit `state/routine/kubeconfig` and any
explicit recovered Talos config. It prints Nodes, Cilium, Flux and Tailscale
summaries. If no Talos config exists, it explains that credentials do not create
reachability to port 50000. It never falls back to `$HOME` configs.

`./scripts/rudtal clean --dry-run` lists only `state/routine`, `state/recovery`,
`state/scoped`, and `.tools/cache`; omit `--dry-run` to delete them. It proves each
allowlisted target is below the worktree, refuses symlinks, tracked paths,
`rudtal01/`, root, empty and outside-worktree targets. It leaves `.tools/bin`
intact. Sign out of Tailscale and 1Password through their normal CLIs after clean.
If verification fails, stop: do not use `--replace` or a default config to bypass
it. Delete the failed local cache/state with the reviewed cleaner, correct the
manifest or account/network prerequisite, and rerun the smallest command.

## Exact supervised S10B checklist

**Not executed.** Both halves below, including same-session deletion and denied
checks, must succeed before S10B can close. The approved order is **S10A → S10B
→ S09 → S11**. No reset, apply, bootstrap, issuance without authorization, or
other cluster mutation belongs in this drill.

### 1. Establish the environment and trust boundary

Use the Hetzner Ubuntu host for **routine Tailscale/Kubernetes RBAC only** and a
fresh Docker container on the trusted local LAN host for **scoped Talos and
1Password/SOPS recovery only**. There is no spare clean laptop. This demonstrates
independence from existing workstation tool/config state, not independent
hardware, protection from a compromised host, or remote Talos reachability.
Docker/root administrators on either host remain trusted.

Both hosts need Docker Engine/Desktop and Docker Compose v2; no other global
admin-tool installations are needed. Obtain the reviewed repository assets on
each host using existing approved Git access. Select an approved full commit
SHA published on `main` that contains this runbook. On each host, use a
separate checkout at that SHA for the build. Confirm `git rev-parse HEAD`
matches before building.

The host checkout supplies only `containers/admin/` as image build input. It is
not mounted into the shell. The images use pinned upstream multiarch digests;
repository tool pins remain solely in `tools/manifest.tsv` and are installed
inside each fresh shell. The routine image has Tailscale CLI but no `op`; only
the recovery image has `op`.
`doctor` reporting `op` unavailable remotely or Tailscale unavailable locally is
intentional profile separation, not a reason to install either on the host.

Compose uses project `rudtal-s10b`. Admin shells run as uid/gid 1000, read-only
root filesystems, dropped capabilities and no-new-privileges. `/work` and
`/home/admin` are private tmpfs; `/tmp` is also tmpfs. There are no host source,
credential, Docker-socket or host-network mounts, published ports, or broad
privileged mode. Shell history is disabled. Tmpfs **can swap**: trust host
swap/storage protections, prohibit snapshots and terminal/session recording of
credentials, and never enable tracing or log secret-bearing commands/output.

### 2. Remote routine half: build, explicitly log in, then open a fresh shell

On the Hetzner host, from its repository root:

```sh
docker compose -f containers/admin/compose.yaml --profile routine build routine
docker compose -f containers/admin/compose.yaml --profile routine up -d tailscale
docker compose -f containers/admin/compose.yaml --profile routine exec tailscale \
  tailscale up --hostname=rudtal-s10b-routine
docker compose -f containers/admin/compose.yaml --profile routine run --rm routine
```

The first command builds the routine image; the second starts an unauthenticated
sidecar. The **operator** must complete the third command's browser login as an
authorized tailnet user. This creates a temporary user-owned node, not a tagged
Operator identity. Never supply an auth key, Operator OAuth secret, automatic
login environment, 1Password session, age identity or administrator credential
on this server. If login/approval fails, resolve that operator gate; do not
substitute another identity.

The sidecar runs `tailscaled` directly with memory-only state, a LocalAPI socket
volume and TUN device, only NET_ADMIN/NET_RAW capabilities, and no Docker logs.
The routine shell shares its network namespace and mounts its socket read-only.
An explicit `100.100.100.100` resolver gives the shell MagicDNS without replacing
the sidecar's initial public DNS. A read-only socket mount is not an authorization
boundary against the trusted admin shell; keep the sidecar limited to this drill.

Inside the shell, independently clone `main` and check out the approved SHA.
Do not run the drill at a moving branch tip:

```sh
RUDTAL_DRILL_REV='<approved-full-main-commit-sha>'
git -c credential.helper= clone --single-branch --branch main \
  'https://github.com/danquah/rudtal.git' /work/rudtal || exit 1
cd /work/rudtal || exit 1
git merge-base --is-ancestor "$RUDTAL_DRILL_REV" origin/main || exit 1
git switch --detach "$RUDTAL_DRILL_REV" || exit 1
git rev-parse HEAD
./scripts/rudtal doctor --offline
./scripts/rudtal tools
./scripts/rudtal doctor
./scripts/rudtal routine-access --hostname rudtal-k8s-api-canary
```

Record the printed commit SHA. Both clones and both host checkouts must use
the approved revision. Stop if any SHA differs. Use the existing approved Git credential
through Git's interactive prompt. Do not embed a PAT/password in URL,
environment, Compose, image, history, or a new credential helper; do not silently
create a new credential. A Git authentication failure is a prerequisite gap,
not permission to copy host credentials. The shell PATH starts with
`/work/rudtal/.tools/bin`; the worktree, installed tools and all local state
disappear with container removal.

`doctor --offline` establishes the fresh worktree/tool baseline, `tools` verifies
and installs manifest-pinned binaries, and `doctor` reports prerequisites without
signing in. Success at the Kubernetes layer is `/readyz`, allowed Nodes, and
denied Secrets, using only `state/routine/kubeconfig`. Preserve non-secret
timings/results. Keep `tailscale-operator` as the secondary endpoint; do not
rename either existing endpoint or treat Kubernetes success as Talos evidence.

### 3. Remote same-session removal and identity cleanup

Before leaving that shell:

```sh
./scripts/rudtal clean --dry-run
./scripts/rudtal clean
./.tools/bin/kubectl --kubeconfig state/routine/kubeconfig get nodes
exit
```

The final request must fail because the explicit file is missing; never omit
`--kubeconfig` or allow a default HOME config. Stop if it unexpectedly succeeds.
Do not rerun `routine-access` for this negative check: it creates a new config.
Then on the host:

```sh
docker compose -f containers/admin/compose.yaml --profile routine exec tailscale tailscale logout
docker compose -f containers/admin/compose.yaml --profile routine exec tailscale tailscale status
docker compose -f containers/admin/compose.yaml --profile routine down --volumes
```

Confirm the sidecar is logged out and remove the temporary node in the Tailscale
admin UI if retained. File deletion, logout and node removal are separate checks.
If interrupted, perform logout/node removal and `down --volumes` before retrying
with a fresh shell. `run --rm` alone does not sign out or revoke external identity.

### 4. Local recovery half: fresh shell and manual account authorization

On the trusted LAN host, from its host checkout:

```sh
docker compose -f containers/admin/compose.yaml --profile recovery build recovery
docker compose -f containers/admin/compose.yaml --profile recovery run --rm recovery
```

This image has `op`, ordinary bridge/LAN egress and **no Tailscale**. It receives
neither host 1Password biometric integration nor host configs. Inside it, repeat
the independent HTTPS clone and the three `doctor`/`tools` commands from step 2,
in `/work/rudtal`, with the same prompt-only Git policy. If the Docker network
cannot reach the approved LAN endpoint, fix that network prerequisite; do not
claim remote Talos access or add a recovery identity to Hetzner.

Before entering any 1Password credentials, test TCP reachability inside that
shell. This opens and closes a socket only; it does not authenticate, bypass TLS
or change Talos/Kubernetes state:

```sh
timeout 5 bash -c 'exec 3<>/dev/tcp/192.168.1.121/50000' && \
  timeout 5 bash -c 'exec 3<>/dev/tcp/192.168.1.121/6443' && \
  printf 'Both LAN API ports are reachable\n'
```

Both connections must succeed and print the confirmation. If the host can
connect but Docker cannot, check **all** Docker bridge subnets, not just the
bridge used by this container:

```sh
docker network ls
docker network inspect NETWORK_NAME --format '{{json .IPAM.Config}}'
```

Inspect each bridge's subnet for overlap with the physical LAN. In this drill,
an unrelated gallery edge network had `192.168.0.0/20`, which includes the Talos
LAN `192.168.1.0/24`. Readdressing that network in its owning Compose file,
with operator approval, restored both API connections. Changing only the
recovery container's bridge could not remove the competing route. Do not prune
unrelated networks or alter their projects without approval.

On macOS, also check **System Settings → Privacy & Security → Local Network →
Docker Desktop**, as required by [Docker's permission guidance](https://docs.docker.com/desktop/setup/install/mac-permission-requirements/#local-network-permission).
The permission can be revoked after the drill. Docker says it applies
immediately; do not assume a restart is necessary or sufficient. Any restart
must be coordinated because it interrupts unrelated containers, which may not
restart automatically. Do not switch to host networking, mount host credentials
or disable certificate verification to bypass this gate.

Create/verify the dedicated concealed age-identity item **in the 1Password UI
only**, following [the recovery design](../../ONEPASSWORD_RECOVERY.md#1password-item).
The reader talosconfig belongs in a **separate** item. Then explicitly authorize
manual headless login in the local shell:

```sh
op account add
eval "$(op signin)"
```

Enter account details, Secret Key and password only into the interactive prompts.
This is separate from the host's biometric app session. Manual login can expose
the **full personal account** to processes under this container user; trust the
image, Docker host and all running processes before proceeding. Session/config
material stays in shell/tmpfs, not a host mount; never print or export a session
token manually. If this trust is unacceptable, stop at the operator gate rather
than substitute a service account or remote recovery identity.

### 5. Prove scoped Talos, then explicit break-glass recovery

Retrieve the existing unexpired reader directly into a protected file:

```sh
umask 077
install -d -m 0700 state/scoped
op read --out-file state/scoped/talosconfig-reader --file-mode 0600 \
  'op://<vault>/<reader-item>/<field>'
./scripts/rudtal scoped-talos check --config state/scoped/talosconfig-reader
./.tools/bin/talosctl --talosconfig state/scoped/talosconfig-reader \
  --endpoints 192.168.1.121 --nodes 192.168.1.121 version
```

Supply the reference locally, never its real value in tracked docs. Success means
unexpired `os:reader` metadata **and live client/server version** over LAN; metadata
alone is not reachability. If no reader exists, stop for supervised authorized
issuance using [the scoped-client procedure](talosctl-authentication.md), then
store it in its own 1Password UI item. Do not silently issue new credentials.

Now exercise the distinct administrator-recovery layer:

```sh
export RUDTAL_AGE_OP_REF='op://<vault>/<age-item>/age-identity'
./scripts/rudtal recover-admin --confirm-recover-admin
./.tools/bin/kubectl --kubeconfig state/recovery/kubeconfig get --raw=/readyz
./.tools/bin/kubectl --kubeconfig state/recovery/kubeconfig get nodes
./.tools/bin/kubectl --kubeconfig state/recovery/kubeconfig -n kube-system \
  get daemonset/cilium deployment/cilium-operator
./.tools/bin/flux --kubeconfig state/recovery/kubeconfig get kustomizations -A
./.tools/bin/flux --kubeconfig state/recovery/kubeconfig get helmreleases -A
./.tools/bin/kubectl --kubeconfig state/recovery/kubeconfig -n tailscale get pods
```

The explicit flag authorizes decrypt-test, public-recipient comparison,
render/validation, Talos client reconstruction and fresh kubeconfig retrieval,
not a reset/apply/bootstrap. Success is fresh recovered `/readyz` plus read-only
Nodes/Cilium/Flux/Tailscale inventory; inspect only non-secret output and use
explicit recovered configs. Do not display `op read` or decrypted files.
Only if command integration fails, exercise the
[protected-file fallback](../../ONEPASSWORD_RECOVERY.md#file-based-fallback);
remove its temporary file immediately and restore the command method. Account,
LAN or cluster failures are not reasons to use that fallback.

### 6. Local same-session deletion, negative checks, and acceptance record

Before exiting, while the tools still exist:

```sh
./scripts/rudtal clean --dry-run
./scripts/rudtal clean
./scripts/rudtal scoped-talos check --config state/scoped/talosconfig-reader
./.tools/bin/talosctl --talosconfig state/recovery/rendered/rudtal-cp-1/talosconfig \
  --endpoints 192.168.1.121 --nodes 192.168.1.121 version
./.tools/bin/kubectl --kubeconfig state/recovery/kubeconfig get --raw=/readyz
op signout
scripts/age-key-from-1password.sh | ./.tools/bin/age-keygen -y
unset RUDTAL_AGE_OP_REF SOPS_AGE_KEY_CMD SOPS_AGE_KEY_FILE SOPS_AGE_KEY
exit
```

Run and record the negative checks individually: missing explicit reader,
administrator and Kubernetes files must be refused, without HOME fallback. After
`op signout`, the helper must fail to retrieve an identity (no file-based source
may remain); do not print its output or treat a pipeline exit code alone as
proof of the upstream error. Deleting credentials is **not certificate
revocation**; Talos client expiry/CA-rotation policy still applies. Signout ends
the 1Password session, separately from file deletion.

Finally, on the local host:

```sh
docker compose -f containers/admin/compose.yaml --profile recovery down --volumes
```

Acceptance requires both fresh environments, prompt-only Git access, pinned
tools, routine allowed/denied evidence, local live reader evidence, recovered
readiness/read-only inventory, conditional fallback outcome (or “not needed”),
cleanup and denied-path evidence, timings and prerequisite gaps. Record only
non-secret observations. Both halves remain operator gates; implementing this
environment or building images does not execute S10B.

### Primary references

Checked **2026-11-01**: [Tailscale Docker](https://tailscale.com/kb/1282/docker)
for container networking/authentication; [1Password manual
sign-in](https://developer.1password.com/docs/cli/sign-in-manually/) for `op account
add`, `eval "$(op signin)"`, session handling and the manual-login security
warning. The Compose implementation deliberately uses operator login, not the
upstream automatic auth-key examples.
