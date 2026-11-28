# Authenticating and authorizing `talosctl`

This guide applies to the Rudtal Talos `v1.12.12` cluster. It explains how a
trusted administration machine obtains Talos API access and how to check that
the resulting access has the intended scope.

## Mental model

`talosctl` manages the operating-system layer through the Talos API on TCP port
`50000`. It does not authenticate through Kubernetes, Flux, Tailscale's
Kubernetes API proxy, an SSH account, or a web login.

```text
talosctl
   |
   | TCP 50000 and mutual TLS
   v
Talos API endpoint
   |
   | verify client certificate against the Talos API CA
   | read roles encoded in that certificate
   v
allow or reject the requested Talos API method
```

A `talosconfig` contains the information needed by the client:

- one or more **endpoints** to which `talosctl` can connect;
- the Talos API CA certificate, used to verify the server;
- a client certificate and private key, used by the server to authenticate the
  caller; and
- a context name and optional default target nodes.

Treat the complete file as a credential. Keep it in ignored storage with mode
`0600`, never display its contents, and always pass its path explicitly with
`--talosconfig`.

Authentication answers “which certificate is calling?” Authorization answers
“which API methods may its roles invoke?” Talos roles are separate from
Kubernetes RBAC:

| Talos role | Intended Rudtal use | Effective authority |
|---|---|---|
| `os:reader` | Routine node inspection | Safe read methods; it can expose useful system metadata but cannot read file contents |
| `os:operator` | Short, approved machine operations | Reader access plus operations such as reboot, shutdown and etcd maintenance |
| `os:etcd:backup` | A narrowly scoped backup process | The etcd snapshot method |
| `os:admin` | Issuance and break-glass administration | Every Talos API method |

Prefer the smallest role that can perform the task. A Kubernetes `kubeconfig`
cannot authorize `talosctl`, and a Talos `talosconfig` cannot authorize
`kubectl`.

## The three Rudtal access paths

### Routine inspection

Retrieve a short-lived `os:reader` talosconfig from its dedicated 1Password
item. This should be the normal way to inspect Talos from another trusted
machine. The machine must also have an approved network path to a Talos API
endpoint on TCP `50000`.

The current Tailscale Kubernetes API endpoints provide Kubernetes access on
HTTPS. They do not provide a route to the Talos machine API. Today, the ordinary
Talos path is direct access from the local LAN to the control plane at
`192.168.1.121:50000`. Remote Talos access requires a separately designed and
approved TCP path.

### Approved machine operation

Retrieve or issue a short-lived `os:operator` configuration for a named task,
such as a controlled reboot. Remove the local copy after the procedure. Use an
`os:admin` configuration only when the operation genuinely requires it.

### Break-glass recovery

If no usable administrator talosconfig remains, recover the SOPS-encrypted
Talos secrets using the external age identity held in 1Password. Those secrets
can reproduce an administrator talosconfig; that administrator credential can
then issue narrower clients. See `ONEPASSWORD_RECOVERY.md` and the
`recover-admin` section of `docs/runbooks/portable-administration.md`.

If both all administrator clients and the Talos CA private material are lost,
the existing cluster cannot authorize a replacement client. For this disposable
lab, the recovery is a rebuild with a fresh cluster identity.

## Prepare a trusted workstation

From the repository root:

```sh
./scripts/rudtal doctor --offline
./scripts/rudtal tools
```

This installs the pinned `talosctl` beneath `.tools/bin`; it does not grant
access. Authorization begins only when a suitable talosconfig is placed in
ignored local state.

Create protected storage before retrieving one:

```sh
umask 077
install -d -m 0700 state/scoped
```

When a scoped configuration has been stored in a dedicated 1Password item,
retrieve it directly to a file rather than printing or using command
substitution:

```sh
op read \
  --out-file state/scoped/talosconfig-reader \
  --file-mode 0600 \
  'op://<vault>/<item>/<field>'
```

Supply the real 1Password reference locally. Do not commit it or put the
credential in shell history. Creating and populating the 1Password item should
be done in the 1Password UI.

## Inspect the credential without contacting the cluster

This reads the selected context's metadata and should show its endpoints, roles,
and certificate lifetime without displaying the private key:

```sh
./scripts/rudtal scoped-talos check \
  --config state/scoped/talosconfig-reader
```

The equivalent direct command is:

```sh
./.tools/bin/talosctl \
  --talosconfig state/scoped/talosconfig-reader \
  config info
```

Check that:

- the role is exactly the one expected;
- the certificate has not expired;
- the configured endpoint belongs to Rudtal; and
- the local file is mode `0600`.

`config info` proves what the local file claims. It does not prove that the node
is reachable or that the node trusts the certificate.

## Verify live authentication safely

This read-only request proves network reachability, server trust, client
authentication and permission to call a reader-safe API method:

```sh
./.tools/bin/talosctl \
  --talosconfig state/scoped/talosconfig-reader \
  --nodes 192.168.1.121 \
  version
```

The important distinction is:

- the **endpoint** inside the talosconfig is where the connection is made; and
- `--nodes` selects the Talos node which should answer the request.

Always specify `--nodes` for Rudtal commands. Do not rely on a workstation's
default `~/.talos/config` or on a context left by another cluster.

After verifying the control plane, the same reader credential can target a
worker through the control-plane endpoint:

```sh
./.tools/bin/talosctl \
  --talosconfig state/scoped/talosconfig-reader \
  --nodes 192.168.1.122 \
  version
```

These commands are safe to repeat and change no cluster state.

## Issue a scoped client

Issuance requires all of the following:

1. an unexpired `os:admin` talosconfig;
2. network access to a control-plane Talos API endpoint on TCP `50000`; and
3. a protected destination for the new credential.

The S10 wrapper performs the issuance with the pinned client and refuses to run
without `--confirm`:

```sh
./scripts/rudtal scoped-talos issue \
  --role reader \
  --node 192.168.1.121 \
  --admin-config state/recovery/rendered/rudtal-cp-1/talosconfig \
  --confirm
```

The underlying Talos operation is:

```sh
./.tools/bin/talosctl \
  --talosconfig <protected-admin-talosconfig> \
  --nodes 192.168.1.121 \
  config new state/scoped/talosconfig-reader \
  --roles os:reader \
  --crt-ttl 720h
```

`config new` asks the control plane to sign a new client certificate. The role
is encoded in the certificate, so editing the YAML role text afterward cannot
grant more authority.

The current S10 implementation uses a 30-day lifetime (`720h`) for both reader
and operator credentials. Thirty days is reasonable for a reader credential in
this lab. Before adopting this as the permanent operator policy, consider a
shorter operator lifetime, such as `24h`, because that role can reboot or shut
down machines. This policy choice should be corrected in the wrapper or recorded
explicitly during S10 review; the documentation must agree with the implemented
value.

After issuance:

1. inspect the new configuration with `scoped-talos check`;
2. make one read-only live request;
3. place the scoped configuration in a dedicated 1Password item using the UI;
4. remove the local copy when it is no longer needed; and
5. retain the administrator configuration only in the protected break-glass
   workflow.

Do not send a talosconfig through chat, email, clipboard history, Git, or a
shared shell transcript.

## What `--insecure` means

`--insecure` is not a way to bypass authorization on a configured cluster. It
exists for the limited maintenance-mode API available before a node receives
its first machine configuration. In that state there is no established cluster
identity and normal mutual TLS is not yet possible.

For an initial install, identify the physical node and compare the temporary
certificate fingerprint shown on its console before applying configuration:

```sh
./.tools/bin/talosctl apply-config \
  --insecure \
  --cert-fingerprint <fingerprint-from-the-node-console> \
  --nodes <maintenance-mode-address> \
  --file <reviewed-machine-config>
```

Once a machine configuration has been applied, stop using `--insecure` and use
a talosconfig trusted by that cluster. Never add `--insecure` to work around a
certificate or permission failure on an installed node.

## Diagnose failures by layer

| Symptom | Likely layer | What to check |
|---|---|---|
| Timeout or connection refused | Network transport | LAN presence, target IP, TCP `50000`, router/firewall path; Tailscale Kubernetes access is insufficient |
| Server-name, unknown-authority or TLS error | Server trust | Correct cluster and endpoint; stale talosconfig; accidental credential from another cluster |
| Expired-certificate error | Client authentication | Inspect lifetime and issue or recover a replacement |
| Permission denied | Talos authorization | Role shown by `config info` and whether the requested method needs reader, operator or admin |
| No context or an unexpected endpoint | Local selection | Explicit `--talosconfig`, context metadata and `--nodes`; avoid home-directory defaults |
| `--insecure` request rejected | Node lifecycle | A configured node expects mutual TLS; use the correct talosconfig |

Do not solve an authorization failure by escalating immediately to `os:admin`.
First identify the operation and select the smallest role that contains it.

## Expiry, removal and compromise

Talos client certificates are time-limited but are not individually revocable.

- Deleting the local talosconfig removes that machine's copy but does not revoke
  another copy.
- Removing a 1Password item prevents future retrieval but does not invalidate
  copies already downloaded.
- Normal containment is a short certificate lifetime followed by expiry.
- If a powerful credential may have escaped, rotate the Talos API CA or rebuild
  with a new cluster identity; deleting a file or Git commit is insufficient.

Clean the workflow-owned local scoped state with a preview first:

```sh
./scripts/rudtal clean --dry-run
./scripts/rudtal clean
```

The cleaner also removes other S10 workflow state, so review the dry-run list
before proceeding.

## Official references

- [Talos v1.12 certificate management](https://docs.siderolabs.com/talos/v1.12/security/cert-management)
- [Talos v1.12 API RBAC](https://docs.siderolabs.com/talos/v1.12/security/rbac)
- [Talos v1.12 `talosconfig` reference](https://docs.siderolabs.com/talos/v1.12/reference/talosconfig)
- [Talos v1.12 maintenance-mode `--insecure` behavior](https://docs.siderolabs.com/talos/v1.12/configure-your-talos-cluster/system-configuration/insecure)

Commands and behavior were checked on 2026-09-08 against the pinned
`talosctl v1.12.12` client and the Talos v1.12 documentation.
