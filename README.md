# Rudtal

A rebuildable Talos Kubernetes learning lab for three GMKtec mini PCs.

## Operations

- [Offline operations overview](docs/report/index.html): architecture, safe
  commands, and known gaps. This is not live status.
- [Private agent apps](docs/runbooks/agent-apps.md): access, administration,
  rollback, and backup limits.

After updating the report data, run `node scripts/generate-report.mjs`.
CI checks the HTML with `node scripts/generate-report.mjs --check`.

For a new Codex or Claude Code session, start with [STATUS.md](STATUS.md), then
choose the next bounded task from [SESSION_PLAN.md](SESSION_PLAN.md). Shared agent
rules live in [AGENTS.md](AGENTS.md); `CLAUDE.md` directs Claude Code to the same
rules. [LEARNING_LOG.md](LEARNING_LOG.md) explains what each completed session
changed and builds a practical Talos administration reference as the lab grows.
[ONEPASSWORD_RECOVERY.md](ONEPASSWORD_RECOVERY.md) defines the break-glass
credential boundary. The operational entry point is
[`docs/runbooks/portable-administration.md`](docs/runbooks/portable-administration.md):
run `./scripts/rudtal doctor --offline`, then `./scripts/rudtal tools` from a
fresh trusted clone. The separate
[`talosctl` authentication guide](docs/runbooks/talosctl-authentication.md)
explains Talos API certificates, roles, scoped-client issuance and break-glass
recovery. The older portable-workstation design remains in
[docs/plans/portable-administration.md](docs/plans/portable-administration.md).
The deferred [three-control-plane experiment](docs/plans/ha-control-plane-experiment.md)
captures the later etcd quorum and resource-cost exercise.

Start with [PROJECT_PLAN.md](PROJECT_PLAN.md). It explains the recommended
architecture, learning stages, Git layout, Tailscale integration and the later
GitOps, Cilium and Tailscale experiments. [SECURITY.md](SECURITY.md) defines which
artifacts may be committed. Fill in [INVENTORY.md](INVENTORY.md) before generating
or applying physical machine configuration. [INSTALL_MEDIA.md](INSTALL_MEDIA.md)
records the verified installer and JetKVM/USB procedure.

The `rudtal01/` directory is stranded generated output from an earlier Talos 1.9.5
attempt. It contains live-looking private keys and tokens. Its generated files are
ignored and must not be reused for the new cluster.
