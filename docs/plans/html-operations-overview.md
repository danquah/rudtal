# HTML operations overview plan

Status: implemented as an offline report, independent of S11 curation.
The generator does not contact Talos, Kubernetes, or external accounts.

## Goal

Create a polished, fast, self-contained HTML report that answers three questions
without requiring chat history:

1. What is Rudtal, and how do its physical, Talos, Kubernetes, networking,
   GitOps, remote-access, and recovery layers fit together?
2. Which major capabilities are active, deliberately absent, or still a known
   gap?
3. Which safe command or authoritative runbook should the operator use for a
   routine task?

The primary artifact is `docs/report/index.html`. It must open directly through a
`file://` URL, work without a network connection, and contain its own CSS,
JavaScript, icons, and data. It is a reviewed repository snapshot, not a live
monitoring dashboard. The page must say that prominently and point to
`./scripts/rudtal status` for current non-secret health.

## Decisions

### Generate one offline file

Use a dependency-free Node.js generator, `scripts/generate-report.mjs`, and a
small curated input, `docs/report/report-data.json`. Commit the generated
`docs/report/index.html` so reading the report requires only a browser. Do not add
React, Vue, a package manager, a lockfile, a CSS framework, Mermaid, a CDN, web
fonts, remote images, telemetry, or a web server.

Node is a maintainer-time dependency, not part of routine cluster
administration. Target Node 20 or newer and use only stable built-in modules. The
current workstation experiment used Node `v24.14.1`; the output itself opened as
a local file without a server. CI runners already execute JavaScript-based
GitHub Actions, but Luna must still prove `node` is available in both existing
CI jobs before relying on it there. If one runner does not expose Node, keep the
local `--check` command and add an explicit pinned `actions/setup-node` step by
full commit SHA rather than introducing a package install.

### Separate explanation from reference

The architecture section is explanatory. The command desk is reference. Avoid
turning the page into a condensed copy of every project-history document. This
follows the Diátaxis distinction between explanation and reference. Use a C4-like
system-context view plus a deployment/layer view; do not mix every implementation
detail into one diagram.

### Curate intent; derive stable facts

`report-data.json` owns report-specific prose, feature descriptions, diagram
relationships, command labels, safety classes, known gaps, and source links.
The generator derives facts that already have machine-readable or strongly
structured canonical sources:

- component versions and endpoint from `versions.env`;
- physical nodes and LAN addresses from the exact tables in `INVENTORY.md`;
- portable tool versions from `tools/manifest.tsv`, requiring one consistent
  version per tool across every platform row;
- the Tailscale Operator chart pin from
  `infrastructure/controllers/tailscale/helm-release.yaml`;
- the ProxyGroup replica count and mode from
  `infrastructure/configs/tailscale/proxy-group.yaml`.

Do not scrape narrative claims from `STATUS.md` or `LEARNING_LOG.md`; those files
change too often and their prose is not a stable data format. Curated claims may
link to them as evidence. Every displayed claim that is not one of the derived
facts needs a source path in `report-data.json`.

The parsers must fail loudly if an expected key, table heading, node, tool,
version, or single YAML match is missing or duplicated. Never silently render
`unknown`, stale fallback values, or guessed topology.

## Security boundary

The generator is credentialless and offline. It may read only this explicit
allowlist:

- `docs/report/report-data.json`
- `versions.env`
- `INVENTORY.md`
- `tools/manifest.tsv`
- `infrastructure/controllers/tailscale/helm-release.yaml`
- `infrastructure/configs/tailscale/proxy-group.yaml`

It must never walk the repository. It must never read `state/`, `generated/`,
`rudtal01/`, `talos/secrets.sops.yaml`, a kubeconfig, a talosconfig, environment
credentials, Git credential stores, or the network. Source links in the data file
must be validated as relative repository paths with no `..`, URL scheme, query,
or fragment before they are emitted. A source may be linked without being read by
the generator.

Escape every derived and curated string for its HTML context. Embed the data as
JSON using a safe serializer that also escapes `<`, `>`, `&`, U+2028, and U+2029;
never concatenate untrusted text into `innerHTML`. Build interactive command rows
with DOM APIs or render only already HTML-escaped templates. Copy buttons copy
plain command text only.

The report must not contain:

- MAC addresses in the default at-a-glance view; they may appear only inside an
  explicit hardware-details disclosure sourced from `INVENTORY.md`;
- public or private age material, OAuth values, tailnet names, secret references,
  kubeconfig/talosconfig contents, rendered machine configuration, or Secret
  data;
- an assertion that the cluster is currently healthy;
- a one-click or copy button for bootstrap, reset, disk wipe, apply-config,
  credential creation, break-glass recovery, or other supervised/destructive
  actions.

## Information model

Use a schema version in `report-data.json`. The generator validates all fields,
rejects unknown safety classes, duplicate IDs, duplicate commands, missing source
files, broken internal section targets, and feature/command items without
sources.

Suggested top-level shape:

```json
{
  "schemaVersion": 1,
  "snapshot": {
    "reviewedDate": "2026-09-09",
    "summary": "...",
    "source": "STATUS.md"
  },
  "flows": [],
  "features": [],
  "commands": [],
  "gaps": [],
  "references": []
}
```

Each feature needs `id`, `name`, `layer`, `state`, `summary`, `ownedBy`, and at
least one `source`. Allowed feature states: `active`, `observing`, `planned`, and
`deliberately-absent`.

Each command needs:

- stable `id`, task-oriented `title`, `category`, and `layer`;
- `safety`: `read-only`, `local-change`, `cluster-change`, `break-glass`, or
  `destructive`;
- `command` only when it is appropriate to copy;
- one-sentence `effect`, `success`, and `recovery` guidance;
- `repeatable` boolean;
- authoritative `source` path and optional section anchor.

Commands with `break-glass` or `destructive` safety must omit `command` and expose
only an “Open runbook” link. Cluster-changing commands should appear only when a
current authoritative runbook treats them as routine and defines recovery;
otherwise use a runbook link. This keeps the command desk useful without making
rare, one-time procedures dangerously convenient.

## Page structure

### Header and snapshot

The first viewport should show:

- “Rudtal at a glance” and one sentence describing the lab;
- a visible “repository snapshot, not live health” notice;
- version pills for Talos, Kubernetes, Cilium, Flux, and Tailscale Operator;
- four summary facts: three physical nodes, one schedulable control plane plus two
  workers, one etcd member as a deliberate availability risk, and no
  Kubernetes-declared public exposure;
- direct actions: “Jump to commands”, “Open portable administration runbook”, and
  “How current is this?”.

Do not use “green/healthy” styling for repository declarations. Use “declared”,
“implemented”, or “observed on the reviewed date”.

### Architecture

Provide three focused, labeled flows rather than one overloaded diagram:

1. **Routine Kubernetes request:** trusted laptop → Tailscale identity →
   Tailscale Kubernetes API proxy/ProxyGroup → Kubernetes API → Kubernetes RBAC.
2. **GitOps reconciliation:** Git `main` → Flux source → controller/config/app
   Kustomizations → Cilium, Tailscale, and applications. Label that Talos machine
   configuration is outside Flux ownership.
3. **Recovery and out-of-band control:** JetKVM → firmware/console/boot path;
   Git encrypted inputs + 1Password-held age identity → SOPS render → Talos API.
   Mark the latter break glass and distinct from routine Tailscale/Kubernetes
   access.

Use semantic HTML and inline SVG with a responsive `viewBox`, labeled arrows,
explicit boundaries, and a visible legend. Give each diagram a concise text
summary and an accessible list/table containing the same nodes and relationships.
Do not depend on color alone.

### Physical deployment

Show three cards populated from `INVENTORY.md`:

- `rudtal-cp-1`: N100, 16 GB, `.121`, schedulable control plane, etcd/API and
  workloads;
- `rudtal-worker-1`: N150, 16 GB, `.122`, workload/Cilium/proxy placement;
- `rudtal-worker-2`: N150, 16 GB, `.123`, workload/Cilium/proxy placement.

State that all three use Talos and Cilium, kube-proxy is retained, and Cilium uses
VXLAN/Kubernetes IPAM only when linked to the current declarations. Put disk,
MAC, and wipe-history details behind `<details>` rather than in the overview.

### Feature map and ownership

Use concise cards grouped by layer:

- physical/recovery: three mini PCs, JetKVM;
- operating system/control plane: Talos, singleton etcd/control plane;
- Kubernetes networking: Kubernetes, Cilium, retained kube-proxy;
- desired state: Git, Flux, Kustomizations, HelmReleases, drift detection;
- remote access/authorization: Tailscale Operator, two-replica ProxyGroup canary,
  Kubernetes RBAC;
- credentials/recovery: repository-local tools, scoped Talos clients,
  SOPS/age/1Password break glass.

Each card states responsibility, owner (`Talos config`, `Flux`, `external
service`, or `operator`), current state, and source links. Do not imply that
replication of a proxy removes the singleton Kubernetes API/etcd risk.

### Command desk

Make this the fastest operational lookup area:

- task/category chips and a text search;
- `/` focuses search and `Escape` clears it, unless focus is already in an input;
- command title, exact command, safety label, layer, expected success, recovery,
  repeatability, and source link;
- copy control for permitted commands, with a short accessible “Copied” state;
- stable URL hash per command so a filtered result can be bookmarked;
- no fuzzy library: normalize lowercase text and use straightforward substring
  matching across title, category, layer, and command.

Seed it from the current authoritative interfaces rather than old historical
commands:

- trusted clone: `./scripts/rudtal doctor --offline`,
  `./scripts/rudtal tools`, `./scripts/rudtal doctor`;
- routine access and health: `./scripts/rudtal routine-access --hostname
  <approved-hostname>` and `./scripts/rudtal status`;
- scoped Talos metadata/read-only checks from
  `docs/runbooks/talosctl-authentication.md`;
- Flux and Kubernetes read-only inspection from the portable/Tailscale runbooks;
- local render/strict validation from the current render and validation scripts;
- `./scripts/rudtal clean --dry-run` as the preview, with the deleting form clearly
  classified as local change;
- break-glass, reset/rebuild, apply-config, and etcd bootstrap as runbook links
  only.

Never pull commands automatically from every Markdown code fence: historical
runbooks contain destructive, superseded, and context-dependent commands.

### Gaps and next decisions

Show a compact “Not solved yet” section sourced from the current readiness
assessment: observability/metrics, service exposure and DNS/TLS, persistent
storage and off-node backup/restore, remote Talos API network reachability, and
singleton control-plane availability. Distinguish these from faults. Include the
still-unexecuted S10B and S09 drills without claiming completion.

### Sources and freshness

Finish with:

- reviewed date from report data;
- a list of canonical source documents and live declaration paths;
- the exact regeneration/check commands;
- a note that the file contains no live API results;
- link to `STATUS.md` for the changing handoff and to the portable runbook for
  operations.

Do not embed a Git commit hash or generation timestamp in the output: those make
the artifact nondeterministic and immediately stale during the commit that
regenerates it.

## Visual and interaction direction

Aim for an operations console, not a generic admin template:

- dark and light color schemes through `prefers-color-scheme` using system fonts;
- restrained cyan/lime accents, strong hierarchy, generous spacing, and dense
  command rows only where density helps lookup;
- no animated counters, parallax, background video, or gratuitous motion;
- responsive at 390 px, 768 px, and 1440 px without horizontal page overflow;
- print stylesheet that removes sticky controls/copy buttons, expands useful
  details, preserves URLs, and produces a legible command reference;
- visible keyboard focus, native controls, landmark elements, heading order,
  `aria-live` for copy/search result feedback, and labels/icons in addition to
  status colors;
- respect `prefers-reduced-motion` and `forced-colors`.

A throwaway prototype on 2026-09-09 proved the chosen visual skeleton in Chromium:
a five-step request flow rendered as five columns at 1440 px, collapsed to one
column at 390 px, had no horizontal overflow in either viewport, exposed the
search and copy controls in the accessibility tree, and filtered three command
rows down to the requested break-glass item. The prototype was removed; Luna must
build and verify the real artifact rather than copy unreviewed prototype markup.

## Exact repository changes

1. Add `docs/report/report-data.json` with curated claims, safe commands, source
   links, safety metadata, gaps, and schema version.
2. Add `scripts/generate-report.mjs` with allowlisted readers, strict parsers,
   schema validation, contextual escaping, deterministic rendering, `--check`,
   and concise usage/error output.
3. Add generated `docs/report/index.html` as the complete offline artifact.
4. Update root `README.md` near the operator entry point with the local report
   path, the generation command, and the “snapshot, not live health” distinction.
5. Add `node scripts/generate-report.mjs --check` to the existing credentialless
   CI workflow on both macOS and Linux. Do not add a package install.
6. Update `STATUS.md` and append `LEARNING_LOG.md` after verification. Record that
   this work changed repository documentation only and did not query or mutate the
   live cluster or external accounts.

Do not change `scripts/rudtal`, Flux paths, Talos patches, Kubernetes manifests,
credentials, S11 document locations, or live resources.

## Implementation sequence

1. Re-read the required handoff/security files and the source allowlist. Confirm
   current facts only from tracked non-secret sources.
2. Write and validate `report-data.json` first. Treat task names and safety classes
   as the user-facing contract.
3. Implement strict extraction and schema validation before HTML rendering. Run
   malformed-input experiments in a temporary directory for duplicate IDs,
   malformed inventory rows, inconsistent tool versions, unsafe source paths, and
   HTML-special characters.
4. Render the semantic document and accessible diagrams. Add CSS, then minimal
   JavaScript for search, filters, deep links, details, and copy behavior.
5. Generate `docs/report/index.html` twice and compare bytes to prove determinism.
6. Open the real file directly in Chromium. Exercise desktop and mobile layouts,
   keyboard-only navigation, search, filters, hash links, details, allowed copy
   buttons, and the no-copy runbook treatment for destructive/break-glass items.
7. Print to PDF or use print emulation and verify the architecture, node cards,
   commands, safety labels, and source URLs remain understandable.
8. Run `node scripts/generate-report.mjs --check`, the existing credentialless
   test, shell syntax checks already used by CI, Markdown link/fence validation,
   and the repository end-of-session ignored-file check. Do not contact the live
   cluster to prove a static report.
9. Review the generated HTML for credential-shaped strings and external URLs in
   executable assets. Source-reference links are allowed; external scripts,
   stylesheets, images, fonts, fetches, and form submissions are not.
10. Update the handoff and learning log with actual observed results.

## Acceptance criteria

Implementation is complete only when all of these are observed:

- `docs/report/index.html` opens directly from disk with networking disabled and
  renders all core content without console errors;
- generated output is byte-for-byte deterministic and `--check` detects a stale
  artifact without rewriting it;
- source parsing fails on malformed or ambiguous canonical input instead of
  showing a fallback;
- report generation reads only the explicit credentialless allowlist;
- desktop and 390 px layouts have no horizontal page overflow;
- every interaction is keyboard accessible, every diagram has equivalent text,
  and safety meaning is never color-only;
- search finds tasks such as “health”, “Flux”, “Talos”, “access”, “cleanup”, and
  “break glass”; filters and hashes survive direct navigation;
- copy buttons exist only for context-safe commands; destructive and break-glass
  entries lead to authoritative runbooks instead;
- values for node names, IPs, hardware, versions, tool pins, Tailscale chart, and
  ProxyGroup replicas match their canonical sources;
- the page never claims live health and clearly identifies the singleton
  control-plane/etcd risk and unfinished platform gaps;
- no secret-bearing path is read, no secret-shaped material appears in output,
  and no live or external state changes;
- README, CI, STATUS, and LEARNING_LOG reflect the delivered artifact.

## Design references

These are inspiration, not runtime dependencies:

- C4 system context, deployment views, labeled relationships, and legends:
  <https://c4model.com/diagrams> and
  <https://c4model.com/diagrams/notation>
- Diátaxis separation of explanation and reference:
  <https://diataxis.fr/>
- GOV.UK summary-card and task-status patterns:
  <https://design-system.service.gov.uk/components/summary-list/> and
  <https://design-system.service.gov.uk/components/task-list/>
- W3C requirements for contrast, non-color status meaning, complex-image text
  alternatives, and reduced motion:
  <https://www.w3.org/TR/WCAG22/>,
  <https://www.w3.org/WAI/tutorials/images/complex/>, and
  <https://www.w3.org/WAI/WCAG21/Techniques/css/C39.html>

