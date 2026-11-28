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

Use the approved routine endpoint from a workstation connected to Tailscale:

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

1. Use a second trusted machine or clean OS account without Rudtal state; clone
   with separately configured Git authentication.
2. Run `doctor --offline`, `tools`, then `doctor`; record prerequisite gaps.
3. Sign in to Tailscale normally. Use the observed S08C proxy hostname with
   `routine-access`; record `/readyz`, allowed Nodes and denied Secrets.
4. Retrieve a separately stored scoped `os:reader` client, run
   `scoped-talos check`, then remove it with `clean`. Do not assume a port-50000
   network path exists.
5. In the 1Password UI create/verify the dedicated concealed age item. Set the
   local reference, run `recover-admin --confirm-recover-admin`, inspect only
   non-secret health output, and never apply a machine config.
6. Exercise the documented protected-file fallback only if command integration
   fails; remove it immediately on a temporary account.
7. Run `clean`, sign out of Tailscale and 1Password, and prove access now fails.
   Record timings, recovery and denied-path evidence in the handoff.

The operator-selected order is S10A implementation, S10B supervised recovery
drill, S09 destructive rebuild using this tested workflow, then S11 curation.
