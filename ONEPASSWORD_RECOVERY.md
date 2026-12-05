# 1Password-backed SOPS recovery

This boundary is implemented by `scripts/age-key-from-1password.sh` and
`./scripts/rudtal recover-admin --confirm-recover-admin`. It is exercised only
in the supervised S10B drill after S10A review; the full operator procedure is
[portable administration](docs/runbooks/portable-administration.md).

## Design

The private Git repository contains the SOPS-encrypted Talos secrets bundle and
the public age recipient. A dedicated 1Password item contains the corresponding
private age identity. Access to either one alone is insufficient:

```text
private Git repository                     1Password vault
talos/secrets.sops.yaml                     Rudtal age identity
              \                              /
               \                            /
                SOPS decrypts cluster identity
                            |
                  render Talos machine config
                            |
            reproduce talosconfig; retrieve kubeconfig
```

SOPS supports age identities from a file, an environment value or a command.
There is no native 1Password key backend in the documented SOPS backend list. The
preferred bridge is `SOPS_AGE_KEY_CMD`: SOPS executes a helper, the helper calls
`op read`, and SOPS consumes the returned identity without a permanent key file.

References:

- <https://github.com/getsops/sops#encrypting-using-age>
- <https://www.1password.dev/cli/secrets-scripts>
- <https://www.1password.dev/cli/reference/commands/read>

## 1Password item

Create the item interactively in the 1Password UI so the private value never
enters terminal history. Use a dedicated vault if practical and a name without
spaces to simplify secret references.

Suggested fields:

| Field | Type | Contents |
|---|---|---|
| `age-identity` | Concealed/password | The single age private-identity line from `rudtal.txt` |
| `public-recipient` | Text | Public `age1...` recipient from `.sops.yaml` |
| `purpose` | Text | Decrypt Rudtal SOPS files and reproduce Talos credentials |
| `created` | Date/text | Identity creation date |
| `rotation` | Text | Link or reference to the repository rotation procedure |

Do not store generated machine configuration as a document in the item. Do not
make `talosconfig` or `kubeconfig` the recovery source; both can be reproduced or
retrieved after recovering the encrypted Talos identity.

## Preferred command integration

The helper is deliberately small:

```sh
#!/bin/sh
set -eu
: "${RUDTAL_AGE_OP_REF:?Set RUDTAL_AGE_OP_REF to the 1Password secret reference}"
exec op read "$RUDTAL_AGE_OP_REF"
```

Supply the reference in the fresh local recovery container without displaying
the identity:

```sh
export RUDTAL_AGE_OP_REF='op://<vault>/<item>/age-identity'
./scripts/rudtal recover-admin --confirm-recover-admin
```

The wrapper sets `SOPS_AGE_KEY_CMD` to the helper, rejects competing
`SOPS_AGE_KEY_FILE` and `SOPS_AGE_KEY` sources, derives only the public recipient
for comparison, decrypt-tests to `/dev/null`, and writes only protected ignored
recovery state. The reference is a location, not an identity; scripts must not
echo it, capture helper output in tracing, or put it in tracked files.

## S10B acceptance

Use the [supervised S10B checklist](docs/runbooks/portable-administration.md#exact-supervised-s10b-checklist).
Use a fresh local LAN container for recovery and a separate routine-only
container on Hetzner. Never use 1Password or age on Hetzner. The local half
proves scoped Talos access, administrator recovery, and cleanup with negative
checks. No apply, reset, or bootstrap.

## File-based fallback

Use this only in the local recovery container if `SOPS_AGE_KEY_CMD` fails.
It proves decryption separately; `recover-admin` does not accept this file.
Do not use it for failed account authorization or LAN reachability.

```sh
umask 077
install -d -m 0700 /work/rudtal/state/recovery
op read --out-file /work/rudtal/state/recovery/age-identity --file-mode 0600 \
  'op://<vault>/<item>/age-identity'
unset SOPS_AGE_KEY_CMD SOPS_AGE_KEY
export SOPS_AGE_KEY_FILE=/work/rudtal/state/recovery/age-identity
./.tools/bin/sops --decrypt --output /dev/null talos/secrets.sops.yaml
rm -f /work/rudtal/state/recovery/age-identity
unset SOPS_AGE_KEY_FILE
export SOPS_AGE_KEY_CMD=scripts/age-key-from-1password.sh
```

Remove the file even if decryption fails. Restore command integration before
continuing the drill. Do not store the file in the host home directory.

## Rotation and loss scenarios

- If a machine is lost but its disk encryption and account protections remain
  trustworthy, revoke its access where possible and decide whether risk warrants
  age-key rotation.
- If the age identity or 1Password item may have been exposed, generate a new age
  identity, add its public recipient to `.sops.yaml`, use `sops updatekeys` on each
  encrypted file, verify recovery with the new identity, then remove the old
  recipient and delete the compromised item.
- If the encrypted Talos secrets themselves were exposed together with the age
  identity, create a new Talos cluster identity and rebuild rather than only
  rotating the SOPS wrapper key.
- If 1Password access is lost but a trusted local age identity remains, restore
  account access and create a new 1Password recovery item. If neither copy exists,
  the encrypted Talos identity is unrecoverable and the lab must be rebuilt with a
  new identity.
