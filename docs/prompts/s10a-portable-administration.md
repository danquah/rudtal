# S10A worker brief: portable administration

You are executing S10A for the Rudtal Talos learning lab. Work directly in:

```text
/Users/danquah/Work/Priv/Talos/rudtal
```

Do the implementation, tests, documentation, and commits. Do not merely produce
another plan.

## Read first

Before changing anything, read:

- `AGENTS.md`
- `STATUS.md`
- `SESSION_PLAN.md`
- `SECURITY.md`
- `INVENTORY.md`
- `docs/plans/portable-administration.md`
- `ONEPASSWORD_RECOVERY.md`
- `README.md`
- `versions.env`
- the relevant existing scripts and `.gitignore`

Follow `AGENTS.md` throughout, including its teaching and session-handoff
requirements.

## Current state and operator decision

- Expected HEAD is `main` at `ab974f4`, although the working tree currently
  contains pre-existing edits to `STATUS.md` and `LEARNING_LOG.md`.
- Inspect those edits before working. Preserve them and do not silently
  overwrite, discard, or mix them into an unrelated implementation commit.
- The edits contain a statement that S09 must precede S10. That sequencing is
  now superseded by an explicit operator decision.
- Record the intended order as:
  1. S10A portable administration implementation.
  2. S10B supervised clean-machine and 1Password recovery drill.
  3. S09 destructive teardown and reproducible rebuild using the tested S10
     workflow.
  4. S11 repository curation.
- S07 already demonstrated a guided rebuild. S09 remains the final proof that
  the repository, external age identity, and documented tooling suffice without
  chat history.
- S08C is deployed and is still being observed. Do not alter either Tailscale
  API endpoint.
- Create a dedicated branch such as `experiment/portable-admin-s10a`.
- Keep coherent pre-existing documentation edits in a separate commit from the
  S10A implementation where practical.
- Finish with committed work on the experiment branch. Do not push, merge, or
  modify `main`.

## Safety and scope

This is a repository-only implementation session.

Do not:

- change any physical node, Talos machine configuration, Kubernetes object,
  Flux object, router, JetKVM, Tailscale account, GitHub setting, deploy key,
  OAuth credential, or 1Password account;
- authenticate to or query the live cluster as part of testing;
- retrieve the real age identity or use a real `op://` reference;
- read, display, copy, or reuse credential-bearing files under `rudtal01/`,
  `generated/`, `state/`, or other ignored credential paths;
- print a `talosconfig`, `kubeconfig`, Talos secret bundle, rendered machine
  config, age identity, token, certificate, or private key;
- use `sudo`, a package manager, `curl | sh`, a global `PATH` change, an unpinned
  `latest` release, or shell tracing around credential operations.

Network access may be used to consult primary upstream documentation and
retrieve official release metadata or artifacts needed to establish pinned
versions and checksums. Record the sources and verification date. Prefer
official release checksums and signatures.

## Implement S10A

Build a portable administration entry point for supported trusted machines:

- macOS amd64
- macOS arm64
- Linux amd64
- Linux arm64

Install tools only beneath ignored `.tools/`, with executables in
`.tools/bin/` and downloads in an ignored cache.

The initial pinned tool set is:

- `talosctl`
- `kubectl`
- Flux CLI
- Helm
- SOPS
- `age` and `age-keygen`
- Cosign

Create one reviewable machine-readable manifest containing, for every supported
tool/platform combination:

- exact version;
- OS and architecture;
- official HTTPS artifact URL or strictly defined official URL pattern;
- SHA-256 checksum;
- archive type or installation method;
- expected executable path/name.

Use current repository pins where applicable:

- Talos v1.12.12
- Kubernetes v1.35.8
- Flux v2.9.5
- SOPS 3.13.3

Verify changing versions, compatibility, URLs, checksums, and signatures against
primary upstream sources as required by `AGENTS.md`. Select and pin suitable
versions for Helm, age, and Cosign. Do not guess checksums.

Remove workstation-specific Flux architecture/checksum fields from
`versions.env` once the multi-platform manifest replaces them. Keep
cluster/application version declarations that still belong there.

## Installer requirements

Implement a repository-local installer which:

- derives an absolute repository root and works from any current directory;
- sets `umask 077`;
- detects and normalizes OS/architecture;
- rejects unsupported combinations clearly;
- downloads into a private temporary path;
- verifies SHA-256 before extraction or execution;
- extracts only the expected file from archives;
- installs atomically with mode `0755`;
- never places tools outside `.tools/`;
- is safe to rerun;
- verifies an already installed binary's expected version;
- fails safely on a checksum or version mismatch instead of silently replacing
  it;
- provides an explicit reviewed replacement/update mechanism if one is
  necessary;
- cleans temporary files on success, failure, and interruption;
- handles paths containing spaces;
- does not use `eval` or execute data parsed from the manifest;
- resists symlink and path traversal when writing or cleaning files.

Use portable shell where reasonable. Clearly document any Bash version
requirement.

## Operator wrapper

Implement `./scripts/rudtal` with these subcommands.

### `doctor`

- Check supported OS/architecture.
- Confirm execution inside the expected Git worktree.
- Check Git, Tailscale, and 1Password CLI as external prerequisites.
- Check repository-local tool availability and versions.
- Check relevant state directory and file permissions.
- Check authentication state only through commands that do not reveal
  credentials.
- Distinguish unavailable, installed-but-unauthenticated, and ready states.
- Support an offline/local mode suitable for tests.

### `tools`

- Install or verify all pinned repository-local tools.

### `routine-access`

- Generate an ignored kubeconfig using `tailscale configure kubeconfig`.
- Never modify the caller's default kubeconfig or context.
- Always pass an explicit protected output path.
- Accept a validated hostname option or environment variable.
- Do not hardcode the private tailnet DNS suffix.
- A short stable service name may be documented, but do not prematurely make
  the S08C canary hostname permanent.
- Verify `/readyz`.
- Show one expected allowed `kubectl auth can-i` result and one expected denied
  result.
- Do not perform a mutating Kubernetes operation.

### `recover-admin`

- Make this an explicit break-glass path, visibly separate from routine access.
- Require `RUDTAL_AGE_OP_REF`.
- Use `SOPS_AGE_KEY_CMD` with a helper that calls `op read`.
- Never echo the reference or returned identity.
- Unset or reject competing age-key environment sources where appropriate.
- Derive and compare only the public age recipient.
- Decrypt-test to `/dev/null`.
- Render and validate Talos configuration only in ignored protected storage.
- Regenerate the Talos client configuration and retrieve a fresh kubeconfig
  using explicit paths.
- Do not treat an old kubeconfig or `talosconfig` as the recovery source.
- Require an explicit confirmation flag for the real recovery flow so it cannot
  happen accidentally during tests.
- Do not run the real flow in S10A.

### `status`

- Produce concise, non-secret Talos, Kubernetes, Cilium, Flux, and Tailscale
  summaries.
- Use repository-local binaries and explicit config paths.
- Never fall back silently to default `$HOME` kubeconfig or `talosconfig` files.
- Keep the Talos machine API path separate from the Kubernetes/Tailscale path.
- Explain when Talos credentials exist but port 50000 is not network-reachable.

### `clean`

- Remove only an explicit allowlist of generated credentials, caches, and
  temporary files owned by this workflow.
- Prove every target is beneath the repository worktree.
- Refuse root, empty, outside-worktree, symlink-escape, and unexpected paths.
- Provide a dry-run mode.
- Do not delete tracked files, arbitrary user paths, or unrelated ignored
  material.
- Do not touch `rudtal01/`.

All state directories must be mode `0700` and credentials mode `0600`. Use
explicit `KUBECONFIG` and Talos configuration paths everywhere. Never depend on
`$HOME/bin` or an implicit `PATH` entry.

## Talos access model

Preserve the three distinct trust paths:

- routine Kubernetes access: Tailscale identity plus Kubernetes RBAC;
- Talos `os:reader` or `os:operator`: separate short-lived client identities;
- full recovery: SOPS-encrypted Talos secrets plus the age identity from
  1Password.

Research the correct Talos v1.12.12 commands using official Talos documentation
before implementing scoped-client handling. Document:

- how reader and operator clients are issued;
- their selected certificate lifetimes and why;
- where each resulting config is stored;
- how expiration is checked;
- that Talos client certificates are not individually revocable;
- when CA rotation or a fresh cluster identity is required.

Do not issue real scoped clients during S10A. Implement and test this path with
fixtures or command fakes.

## Tests and CI

Add meaningful credentialless tests covering at least:

- all supported OS/architecture mappings;
- unsupported OS/architecture rejection;
- correct manifest lookup;
- checksum success and failure;
- archive handling;
- expected version validation;
- atomic installation;
- file and directory modes;
- rerun and idempotence behavior;
- operation from outside the repository directory;
- paths containing spaces;
- safe interruption cleanup;
- routine-access command construction with an isolated kubeconfig;
- allowed and denied RBAC result handling through fixtures;
- recovery flow with a fake `op` command and fake age identity;
- proof that fixture secrets are unmistakably fake;
- failure when required recovery variables are absent;
- no credential value in stdout, stderr, logs, or tracked files;
- `clean --dry-run`;
- cleanup containment and symlink-escape rejection;
- protection of tracked files and `rudtal01/`.

Tests must not contact GitHub, the live cluster, Tailscale, 1Password, or other
accounts. Replace external commands with controlled fixtures.

Add CI for macOS and Linux, covering amd64 and arm64 where GitHub-hosted runners
actually exist. If a desired hosted architecture is unavailable, document the
gap and retain fixture-based platform coverage. Pin third-party GitHub Actions
to full commit SHAs.

Run appropriate static and behavioral checks. Use ShellCheck if available, but
do not weaken or skip meaningful tests merely because it is absent.

## Documentation and learning

Update or create concise documentation covering:

- first use from a fresh clone;
- trust boundaries among Git, Tailscale, Talos clients, Kubernetes RBAC, SOPS,
  and 1Password;
- every `scripts/rudtal` subcommand;
- normal routine-access workflow;
- scoped Talos reader/operator workflow;
- break-glass recovery;
- cleanup and sign-out;
- failure recovery;
- the exact supervised S10B checklist;
- the revised S10A to S10B to S09 to S11 order.

Explain commands and administrative concepts in plain language for the
operator. Update `LEARNING_LOG.md` and `STATUS.md` according to `AGENTS.md`.

## Verification before completion

Before committing:

- run the complete credentialless test suite;
- run `git diff --check`;
- verify tracked files do not include `.tools/`, downloaded archives, generated
  credentials, real account references, or state files;
- inspect `git status --ignored` without reading ignored credential contents;
- scan tracked content and the branch diff for secret-shaped material;
- confirm tests did not print fixture identities or other credential values;
- review shell quoting, temporary-file handling, archive extraction, symlink
  handling, path containment, permissions, and command-injection risks;
- confirm no live or external account mutation occurred.

Commit the work in logically reviewable commits on the experiment branch. Do
not push or merge.

## Final handoff

Finish with a concise handoff stating:

- branch and commit IDs;
- pre-existing edits found and how they were preserved;
- files and commands added;
- exact tool versions chosen;
- primary sources used for mutable facts;
- tests and static checks run with their results;
- security decisions and remaining limitations;
- any CI architecture gaps;
- confirmation that no live cluster, account, or credential operation occurred;
- the exact first command the reviewing session should run;
- the exact supervised steps still required for S10B.

Stop after S10A and the S10B runbook are complete. Do not attempt the real S10B
drill.
