# Agent apps on Rudtal

Both apps are prepared, not enabled. Flux still reconciles the empty
`apps/rudtal` root. Select either app; repeat the steps for the other only if
wanted. The laptop is a client; each app runs agents on its worker.

| App | Worker | Talos path | Kubernetes claim | Private HTTPS name |
| --- | --- | --- | --- | --- |
| OpenHands Agent Canvas `1.46.0` | `rudtal-worker-1` | `/var/mnt/agent-canvas` | `agent-canvas/agent-canvas-data` | `rudtal-agent-canvas` |
| T3 Code `0.1.13` | `rudtal-worker-2` | `/var/mnt/t3code` | `t3code/t3code-data` | `rudtal-t3code` |

The Canvas chart comes from the OpenHands release commit. T3 Code uses the
[Wodby image](https://github.com/wodby/t3code/tree/0-r10), pinned by registry
index digest. It includes Codex. The manifest starts `t3 serve` directly,
without the image's automatic Claude Code install. Review the third-party
image before giving it provider credentials. Do not disable provider sandboxing
or relax Pod Security to work around a failed provider test.

## 1. Create the selected app's directory

Use the pinned Talos `v1.12.12` client from a trusted LAN workstation. The
routine Tailscale Kubernetes client cannot patch Talos or administer Kubernetes.
For the selected worker, use the approved client from the
[Talos authentication runbook](talosctl-authentication.md). Match the endpoint,
wired MAC and NVMe disk against [inventory](../../INVENTORY.md) in the same
session. Check space on the `EPHEMERAL` filesystem: 20 GiB is a claim size,
**not a quota** on the directory. Leave room for kubelet and container images.

Set `TALOSCONFIG` to the approved client file under `state/`. For worker 1:

```sh
TALOS=./downloads/talosctl-v1.12.12-darwin-arm64
node=192.168.1.122
patch=talos/patches/nodes/rudtal-worker-1.yaml
"$TALOS" --talosconfig "$TALOSCONFIG" --endpoints "$node" --nodes "$node" get links
"$TALOS" --talosconfig "$TALOSCONFIG" --endpoints "$node" --nodes "$node" get disks
"$TALOS" --talosconfig "$TALOSCONFIG" --endpoints "$node" --nodes "$node" patch mc \
  --mode=no-reboot --dry-run --patch "@$patch"
```

The patch retains the hostname and adds one directory volume. It does not
repartition or wipe the disk. After matching the inventory and reviewing the
preview, repeat the patch command without `--dry-run`. Keep `--mode=no-reboot`:
if Talos refuses, stop rather than forcing a restart. Run `get volumestatus
`u-agent-canvas` and `get mountstatus` on that endpoint. Expect a ready volume
at `/var/mnt/agent-canvas`. For T3 Code, use `192.168.1.123` and
`rudtal-worker-2.yaml`; check `u-t3code` and `/var/mnt/t3code`. Do not print or
share the machine config.

If the directory is missing or the node is not Ready, do not activate that
app. Before first use, an approved config change can remove the new volume
document to undo the mount. Do not wipe `EPHEMERAL` to undo this change.

## 2. Activate the selected workload

With the first app, add `agent-local-storage.yaml` to `resources` in
[`infrastructure/configs/kustomization.yaml`](../../infrastructure/configs/kustomization.yaml).
It declares the shared, non-default StorageClass and does not provision disks.
Leave it in place while either app uses the class.

In [`apps/rudtal/kustomization.yaml`](../../apps/rudtal/kustomization.yaml), add
`agent-canvas` or `t3code` to `resources` and merge the reviewed change to
`main`. Flux creates that app's namespace, retained storage, workload and
network policy. Do not add its `tailnet` entry yet. Run the matching checks
with an approved LAN Kubernetes client. Expect a Ready Pod on the intended
worker and a Bound claim:

```sh
./.tools/bin/kubectl --kubeconfig state/kubeconfig -n agent-canvas get pods,pvc -o wide
./.tools/bin/kubectl --kubeconfig state/kubeconfig -n t3code get pods,pvc -o wide
./.tools/bin/flux --kubeconfig state/kubeconfig get helmrelease -n agent-canvas
```

The agents have no Kubernetes API tokens. The Cilium policy allows ingress from
Tailscale proxy Pods, and egress to CoreDNS and public HTTPS. Verify policy
enforcement and outbound provider access before entering credentials. Use
HTTPS Git remotes for this pilot. Do not give either app cluster admin configs,
Talos credentials, or host mounts.

## 3. Enable private browser access

In the [Tailscale policy UI](https://console.tailscale.com/admin/acls), let
`tag:rudtal-k8s-operator` own `tag:rudtal-agents` and grant only the operator's
user identity access to `tag:rudtal-agents` on TCP 443. Use policy tests for the
allowed identity and a denied identity. The existing documented wildcard
allow would bypass this restriction. If it still applies, stop and review the
policy; do not replace it while traveling without an independent recovery path.
No new grant automatically overrides an existing allow.

After those checks pass, add only the selected app's ingress path
(`agent-canvas/tailnet` or `t3code/tailnet`) to the same app root and merge.
Read its `Ingress` address with the LAN client. Do not enable Funnel or
forward router ports. Before adding provider credentials, verify:

- From the allowed laptop, the HTTPS URL opens. In a fresh browser profile,
  Canvas at `/canvas` requires its API key; T3 Code requires device pairing.
  Check that a client without app credentials cannot access a workspace or
  start a turn.
- A denied tailnet identity and a device off the tailnet cannot reach the
  endpoint. Remove that app's ingress entry if any check fails.

Canvas generates an API key on its volume; the manifest disables injecting
it into HTML. On a trusted Mac without clipboard sharing, copy it directly
from the Pod to the clipboard using the LAN admin client:

```sh
./.tools/bin/kubectl --kubeconfig state/kubeconfig -n agent-canvas exec statefulset/agent-canvas -- \
  cat /home/openhands/.openhands/agent-canvas/api-key.txt | pbcopy
```

Paste it into Canvas. Clear the clipboard after use. Use a local trusted
terminal, not an agent transcript. To pair T3 Code, separately issue a short
one-time link in that terminal. Set `T3_URL` to the verified HTTPS address:

```sh
./.tools/bin/kubectl --kubeconfig state/kubeconfig -n t3code exec deployment/t3code -- \
  t3 auth pairing create --base-url "$T3_URL"
```

Treat the link as a password and redeem it immediately. Provider login happens
in the paired app, not in Git or on the travel client for a local environment.
Use a disposable repo for the first test. Start a task that records an artifact
and finish time, disconnect the laptop, then reconnect. Verify it finished
before reconnecting. Separately replace each app Pod and check that history
and workspaces remain; pod replacement can interrupt a running turn.

## Rollback and deferred backup

To retire either app, remove its ingress entry first, then its workload
entry. Leave the other app's entries and the shared StorageClass alone.
The retired app's namespace, PV and PVC are excluded from Flux pruning;
`Retain` protects the PV on claim removal. Neither protects disk contents from
node loss or an `EPHEMERAL` wipe. Delete retained data only as a separate,
approved step. Do not run S09 with the only copies on Rudtal.

**Deferred:** Set up encrypted backups of both app volumes to flab and test
restoring them. Confirm the flab host and storage path before implementation.
Include workspace files, app state and keys, and use a consistent SQLite backup
or stop writes while copying. No backup is configured by this setup.
