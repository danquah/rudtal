# Agent apps on Rudtal

Both workloads and their private Tailscale ingress are enabled in `apps/rudtal`.
Each app runs its agents on its worker; the laptop is only a client. The
activation and removal steps apply to either app independently.

Connect to Tailscale, then open [OpenHands Agent Canvas](https://rudtal-agent-canvas.snares-tortoise.ts.net/canvas/)
or [T3 Code](https://rudtal-t3code.snares-tortoise.ts.net/). Use JetKVM only
for administration or first-time credential retrieval.

| App                             | Worker            | Talos path              | Kubernetes claim                 | Private HTTPS name    |
| ------------------------------- | ----------------- | ----------------------- | -------------------------------- | --------------------- |
| OpenHands Agent Canvas `1.46.0` | `rudtal-worker-1` | `/var/mnt/agent-canvas` | `agent-canvas/agent-canvas-data` | `rudtal-agent-canvas` |
| T3 Code `0.1.13`                | `rudtal-worker-2` | `/var/mnt/t3code`       | `t3code/t3code-data`             | `rudtal-t3code`       |

The Canvas chart comes from the OpenHands release commit. T3 Code uses the
[Wodby image](https://github.com/wodby/t3code/tree/0-r10), pinned by registry
index digest. It includes Codex. The manifest starts `t3 serve` directly,
without the image's automatic Claude Code install. Review the third-party
image before giving it provider credentials. Do not disable provider sandboxing
or relax Pod Security to work around a failed provider test.

## Remote admin through JetKVM

Use the existing JetKVM SSH key and verify the device against its saved host
key. Set `JETKVM_TAILNET_IP` to the verified tailnet IPv4 address. The SSH
host key for the tested unit is stored under its prior LAN address `.17`.
In a separate terminal, run:

```sh
ssh -N -o HostName="$JETKVM_TAILNET_IP" -o HostKeyAlias=192.168.1.17 \
  -o StrictHostKeyChecking=yes -o ForwardAgent=no -o ExitOnForwardFailure=yes \
  -D 127.0.0.1:11080 -L 127.0.0.1:16443:192.168.1.121:6443 root@192.168.1.17
```

This opens two laptop-only listeners. No cluster or tailnet setting changes.
Stop SSH to close both. Keep all Talos and Kubernetes credentials on the laptop.

For Talos, keep the real endpoint address for TLS and let `cp-1` proxy to
the worker. Apply the proxy variables only to `talosctl` commands:

```sh
HTTPS_PROXY=socks5://127.0.0.1:11080 NO_PROXY= no_proxy= \
  ./downloads/talosctl-v1.12.12-darwin-arm64 --talosconfig "$TALOSCONFIG" \
  --endpoints 192.168.1.121 --nodes 192.168.1.122 get links
```

The recovered Talos client previously authenticated over this path and was
removed after use. Use an approved client and check worker identity and disk
before any patch. Use the same proxy and endpoint for all Talos checks and patches.

For Kubernetes, add `--server=https://127.0.0.1:16443` and
`--tls-server-name=192.168.1.121` to commands that use `state/kubeconfig`.
This preserves server verification. `/readyz` returned `ok` through this
forward; do not use SOCKS for Kubernetes.

## 1. Create the selected app's directory

Use the pinned Talos `v1.12.12` client on a trusted LAN workstation or through
the verified JetKVM transport above.
The routine Tailscale Kubernetes client cannot patch Talos or administer Kubernetes.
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

The first Canvas chart fetch and 1.62 GiB image pull can outlast a short
client wait. Check the HelmRelease and Pod events before retrying. The
`apps` health check allows 15 minutes; the Helm install allows 10 minutes.

The agents have no Kubernetes API tokens. The Cilium policy allows ingress from
Tailscale proxy Pods, and egress to CoreDNS and public HTTPS. Verify policy
enforcement and outbound provider access before entering credentials. Use
HTTPS Git remotes for this pilot. Do not give either app cluster admin configs,
Talos credentials, or host mounts.

To diagnose ingress or test either UI without it, use `kubectl port-forward`
through the JetKVM Kubernetes bridge. Run one command per terminal and stop it
when done:

```sh
./.tools/bin/kubectl --kubeconfig state/kubeconfig --server=https://127.0.0.1:16443 \
  --tls-server-name=192.168.1.121 -n agent-canvas port-forward \
  --address=127.0.0.1 svc/agent-canvas 18080:8000
./.tools/bin/kubectl --kubeconfig state/kubeconfig --server=https://127.0.0.1:16443 \
  --tls-server-name=192.168.1.121 -n t3code port-forward \
  --address=127.0.0.1 svc/t3code 13773:3773
```

Open `http://127.0.0.1:18080/canvas` or `http://127.0.0.1:13773` respectively.
These listeners are local only and are not the app's normal access path.

## 3. Enable private browser access

In the [Tailscale policy UI](https://console.tailscale.com/admin/acls), let
`tag:rudtal-k8s-operator` own `tag:rudtal-agents` and grant only the operator's
user identity access to `tag:rudtal-agents` on TCP 443. Use policy tests for the
allowed identity and a denied identity. The existing documented wildcard
allow would bypass this restriction. If it still applies, stop and review the
policy; do not replace it while traveling without an independent recovery path.
No new grant automatically overrides an existing allow.

For the reviewed single-user policy, remove the global `*` to `*` grant.
Add the grants below in its place. Preserve the existing API proxy and exit
node grants, SSH rules, auto-approvals and tests. The `autogroup:self` grant
covers the operator's own untagged devices; the JetKVM grant covers the
verified SSH and web path whether or not JetKVM is tagged. If other devices
depend on the global grant, review their required flows before saving.

Keep a copy of the old policy and verify the policy console is reachable
without Tailscale. Merge the app tag owner and append the new tests:

```json
{
  "tagOwners": {
    "tag:rudtal-agents": ["tag:rudtal-k8s-operator"]
  },
  "grants": [
    {
      "src": ["mads@danquah.dk"],
      "dst": ["autogroup:self"],
      "ip": ["*"]
    },
    {
      "src": ["mads@danquah.dk"],
      "dst": ["100.92.254.26"],
      "ip": ["tcp:22", "tcp:80", "tcp:443"]
    },
    {
      "src": ["mads@danquah.dk"],
      "dst": ["tag:rudtal-agents"],
      "ip": ["tcp:443"]
    }
  ],
  "tests": [
    {
      "src": "mads@danquah.dk",
      "proto": "tcp",
      "accept": ["100.92.254.26:22", "100.92.254.26:80", "tag:rudtal-agents:443"],
      "deny": ["tag:rudtal-agents:22"]
    },
    {
      "src": "tag:rudtal-denmark-exit",
      "proto": "tcp",
      "deny": ["tag:rudtal-agents:443"]
    }
  ]
}
```

The deny test asserts a lack of access; it does not deny traffic by itself.
If a test fails, review the overlapping grants before saving. After saving,
verify JetKVM SSH, Kubernetes `/readyz`, and the exit node before enabling
ingress. Restore the old policy if existing access fails.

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
it into HTML. Use the LAN admin client or add the
[JetKVM Kubernetes flags](#remote-admin-through-jetkvm). On a trusted Mac
without clipboard sharing, copy the key directly from the Pod to the clipboard:

```sh
./.tools/bin/kubectl --kubeconfig state/kubeconfig -n agent-canvas exec statefulset/agent-canvas -- \
  cat /home/openhands/.openhands/agent-canvas/api-key.txt | pbcopy
```

Use a trusted local terminal, not an agent transcript.

Paste it into Canvas. Clear the clipboard after use.

## 4. Get started with T3 Code

Connect to Tailscale and open [T3 Code](https://rudtal-t3code.snares-tortoise.ts.net/).
If the browser is not paired, run this from the repo in a trusted local
terminal with the LAN Kubernetes admin client. Off the LAN, open the
[JetKVM tunnel](#remote-admin-through-jetkvm) and add its two Kubernetes
flags before `exec`. The routine Tailscale Kubernetes client cannot run
this command.

```sh
T3_URL=https://rudtal-t3code.snares-tortoise.ts.net
./.tools/bin/kubectl --kubeconfig state/kubeconfig -n t3code exec deployment/t3code -- \
  t3 auth pairing create --base-url "$T3_URL"
```

`kubectl exec` runs `t3` inside the existing Pod. This issues one app
pairing link; it does not change the Deployment. Open the link immediately
in the browser you want to pair. Treat it as a password. If it expires,
issue a new one. To revoke a paired device, use **Settings → Sharing & access**.

In **Settings → Providers**, select the Rudtal environment and connect
Codex with ChatGPT. Review the pinned Wodby image before signing in. If
the browser stops on a `localhost` redirect, paste the full redirect URL
into the T3 Code sign-in panel only. See the
[Codex guide for v0.1.13](https://github.com/pingdotgg/t3code/blob/v0.1.13/docs/user/providers-codex.md).

Start a **New thread → No project** with Codex in **Supervised** mode. Ask
for `smoke.txt` with the current UTC time. This uses a scratch folder on
`rudtal-worker-2`, not a folder on your laptop. If Codex reports a sandbox
error, stop and diagnose it; do not switch to **Full access** to bypass it.
When you add a real project, clone a disposable repo over HTTPS into
`/data/projects` first. The local volume has no backup.

After the first turn succeeds, try a second one. Ask it to wait 30 seconds,
then write a new file with the UTC finish time. Approve any needed action
before disconnecting the laptop. Reconnect after a minute and check that
the file's timestamp is earlier than your reconnect time. This tests client
disconnect, not Pod replacement. Test persistence separately when no turn
is running.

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
