#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '..');
const ROOT = path.resolve(process.env.RUDTAL_REPORT_ROOT || DEFAULT_ROOT);
const REPORT_DIR = path.join(ROOT, 'docs', 'report');
const OUTPUT_PATH = path.join(REPORT_DIR, 'index.html');
const ALLOWED_INPUTS = new Set([
  'docs/report/report-data.json',
  'versions.env',
  'INVENTORY.md',
  'tools/manifest.tsv',
  'infrastructure/controllers/tailscale/helm-release.yaml',
  'infrastructure/configs/tailscale/proxy-group.yaml'
]);
const SAFETY_CLASSES = new Set(['read-only', 'local-change', 'cluster-change', 'break-glass', 'destructive']);
const FEATURE_STATES = new Set(['active', 'observing', 'planned', 'deliberately-absent']);
const EXPECTED_VERSION_KEYS = [
  'TALOS_VERSION', 'KUBERNETES_VERSION', 'FLUX_VERSION', 'CILIUM_VERSION',
  'CLUSTER_ENDPOINT', 'CLUSTER_NAME'
];
const EXPECTED_TOOLS = ['age', 'cosign', 'flux', 'helm', 'kubectl', 'sops', 'talosctl'];
const EXPECTED_NODES = ['rudtal-cp-1', 'rudtal-worker-1', 'rudtal-worker-2'];
const FORBIDDEN_SOURCE_PREFIXES = [
  'state/', 'generated/', 'rudtal01/', 'talos/secrets.sops.yaml'
];
const FORBIDDEN_SOURCE_WORDS = ['kubeconfig', 'talosconfig'];

function fail(message) {
  throw new Error(message);
}

function usage() {
  console.error('usage: node scripts/generate-report.mjs [--check]');
  console.error('       RUDTAL_REPORT_ROOT=<test-root> node scripts/generate-report.mjs [--check]');
  process.exitCode = 2;
}

function assertRegularFile(filePath, label) {
  let stat;
  try {
    stat = fs.lstatSync(filePath);
  } catch {
    fail(`missing ${label}: ${path.relative(ROOT, filePath)}`);
  }
  if (!stat.isFile() || stat.isSymbolicLink()) fail(`${label} is not a regular file: ${path.relative(ROOT, filePath)}`);
}

function allowedPath(relativePath) {
  if (!ALLOWED_INPUTS.has(relativePath)) fail(`generator attempted to read outside its allowlist: ${relativePath}`);
  const absolute = path.join(ROOT, relativePath);
  assertRegularFile(absolute, 'allowlisted input');
  return absolute;
}

function readAllowed(relativePath) {
  return fs.readFileSync(allowedPath(relativePath), 'utf8');
}

function assertString(value, label) {
  if (typeof value !== 'string' || value.trim() === '') fail(`${label} must be a non-empty string`);
  return value;
}

function assertArray(value, label) {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  return value;
}

function assertObject(value, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`);
  return value;
}

function noUnknownKeys(object, allowed, label) {
  for (const key of Object.keys(object)) {
    if (!allowed.has(key)) fail(`${label} has unknown field: ${key}`);
  }
}

function uniqueIds(items, label) {
  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.id)) fail(`duplicate ${label} id: ${item.id}`);
    seen.add(item.id);
  }
}

function parseEnv(text) {
  const values = new Map();
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(\w+)=(\S+)$/.exec(line);
    if (!match) fail(`versions.env line ${index + 1} is malformed`);
    if (values.has(match[1])) fail(`versions.env duplicates ${match[1]}`);
    values.set(match[1], match[2]);
  }
  for (const key of EXPECTED_VERSION_KEYS) if (!values.has(key)) fail(`versions.env is missing ${key}`);
  const endpoint = values.get('CLUSTER_ENDPOINT');
  if (!/^https:\/\/[^/]+:\d+$/.test(endpoint)) fail(`CLUSTER_ENDPOINT is malformed: ${endpoint}`);
  return Object.fromEntries(values);
}

function tableRows(text, heading, expectedHeader, label) {
  const headingIndex = text.indexOf(`## ${heading}`);
  if (headingIndex < 0) fail(`INVENTORY.md is missing the ${label} section`);
  const rest = text.slice(headingIndex + heading.length + 3);
  const nextHeading = rest.search(/^## /m);
  const section = nextHeading < 0 ? rest : rest.slice(0, nextHeading);
  const lines = section.split(/\r?\n/).filter((line) => line.trim().startsWith('|'));
  const header = lines.find((line) => !/^\|\s*-/.test(line));
  if (!header) fail(`INVENTORY.md is missing the ${label} table heading`);
  const cells = splitTable(header);
  if (cells.join('|') !== expectedHeader.join('|')) fail(`INVENTORY.md ${label} table heading changed`);
  const rows = lines.slice(lines.indexOf(header) + 1).filter((line) => !/^\|\s*-/.test(line)).map(splitTable);
  if (rows.length === 0) fail(`INVENTORY.md ${label} table has no rows`);
  return rows;
}

function splitTable(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) fail(`malformed Markdown table row: ${line}`);
  return trimmed.slice(1, -1).split('|').map((cell) => cell.trim().replace(/^`|`$/g, ''));
}

function parseInventory(text) {
  const machineRows = tableRows(
    text,
    'Machines',
    ['Node', 'Model', 'CPU', 'RAM', 'SSD model / size', 'Wired MAC', 'Firmware', 'Talos install disk', 'Wipe approved'],
    'machine'
  );
  const machines = machineRows.map((row, index) => {
    if (row.length !== 9) fail(`INVENTORY.md machine row ${index + 1} has ${row.length} cells`);
    const [id, model, cpu, ram, storage, mac, firmware, disk, wipeApproved] = row;
    for (const [value, field] of [[id, 'node'], [model, 'model'], [cpu, 'CPU'], [ram, 'RAM'], [storage, 'storage'], [mac, 'MAC'], [disk, 'install disk']]) assertString(value, `machine ${index + 1} ${field}`);
    if (!/^Yes$|^No$/.test(wipeApproved)) fail(`machine ${id} has invalid wipe approval`);
    return { id, model, cpu, ram, storage, mac, firmware, disk, wipeApproved };
  });
  uniqueIds(machines, 'machine');
  if (machines.length !== EXPECTED_NODES.length || EXPECTED_NODES.some((id) => !machines.some((machine) => machine.id === id))) fail('INVENTORY.md machine set does not match the expected three nodes');

  const networkRows = tableRows(text, 'Network', ['Item', 'Proposed value', 'Confirmed'], 'network');
  const network = new Map();
  for (const row of networkRows) {
    if (row.length !== 3) fail('INVENTORY.md network row has the wrong number of cells');
    if (network.has(row[0])) fail(`INVENTORY.md duplicates network item ${row[0]}`);
    network.set(row[0], { value: row[1], confirmed: row[2] });
  }
  for (const id of EXPECTED_NODES) {
    const item = network.get(id);
    if (!item || !/^192\.168\.1\.\d+$/.test(item.value)) fail(`INVENTORY.md is missing a valid address for ${id}`);
  }
  const endpoint = network.get('Kubernetes API endpoint');
  if (!endpoint || !/^192\.168\.1\.\d+:6443$/.test(endpoint.value)) fail('INVENTORY.md Kubernetes API endpoint is missing or malformed');
  return { machines, network: Object.fromEntries(network) };
}

function parseToolManifest(text) {
  const rows = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const fields = line.split('\t');
    if (fields.length !== 8) fail(`tools/manifest.tsv line ${index + 1} must have 8 tab-separated fields`);
    rows.push({ tool: fields[0], version: fields[1], os: fields[2], arch: fields[3] });
  }
  if (rows.length === 0) fail('tools/manifest.tsv has no data rows');
  const byTool = new Map();
  for (const row of rows) {
    if (!byTool.has(row.tool)) byTool.set(row.tool, []);
    byTool.get(row.tool).push(row);
  }
  for (const tool of EXPECTED_TOOLS) {
    const toolRows = byTool.get(tool);
    if (!toolRows) fail(`tools/manifest.tsv is missing ${tool}`);
    const versions = new Set(toolRows.map((row) => row.version));
    if (versions.size !== 1) fail(`tools/manifest.tsv has inconsistent versions for ${tool}`);
    const pairs = new Set(toolRows.map((row) => `${row.os}/${row.arch}`));
    if (pairs.size !== 4 || !['darwin/amd64', 'darwin/arm64', 'linux/amd64', 'linux/arm64'].every((pair) => pairs.has(pair))) fail(`tools/manifest.tsv does not cover each platform exactly once for ${tool}`);
  }
  if (byTool.size !== EXPECTED_TOOLS.length) fail('tools/manifest.tsv contains an unexpected tool');
  return EXPECTED_TOOLS.map((tool) => ({ name: tool, version: byTool.get(tool)[0].version, platforms: 4 }));
}

function singleMatch(text, expression, label) {
  const matches = [...text.matchAll(expression)];
  if (matches.length !== 1) fail(`${label} must have exactly one match, found ${matches.length}`);
  return matches[0][1];
}

function parseDeclarations(helmText, proxyText) {
  const chart = singleMatch(helmText, /^\s*chart:\s+tailscale-operator\s*\n\s*version:\s+([^\s#]+)\s*$/gm, 'Tailscale chart pin');
  const proxyType = singleMatch(proxyText, /^\s*type:\s+([^\s#]+)\s*$/gm, 'ProxyGroup type');
  const replicas = singleMatch(proxyText, /^\s*replicas:\s+(\d+)\s*$/gm, 'ProxyGroup replicas');
  const mode = singleMatch(proxyText, /^\s*mode:\s+([^\s#]+)\s*$/gm, 'ProxyGroup mode');
  if (proxyType !== 'kube-apiserver' || mode !== 'auth') fail(`unexpected ProxyGroup declaration: type=${proxyType}, mode=${mode}`);
  return { tailscaleChart: chart, proxyGroup: { replicas: Number(replicas), mode } };
}

function validateRelativeSource(source, label) {
  assertObject(source, label);
  noUnknownKeys(source, new Set(['path', 'anchor']), label);
  const sourcePath = assertString(source.path, `${label}.path`);
  if (path.posix.isAbsolute(sourcePath) || sourcePath.includes('\\') || sourcePath.split('/').includes('..') || /^[A-Za-z][A-Za-z\d+.-]*:/.test(sourcePath) || sourcePath.includes('?') || sourcePath.includes('#')) fail(`${label}.path is not a safe relative repository path: ${sourcePath}`);
  if (FORBIDDEN_SOURCE_PREFIXES.some((prefix) => sourcePath === prefix.slice(0, -1) || sourcePath.startsWith(prefix)) || FORBIDDEN_SOURCE_WORDS.some((word) => sourcePath.toLowerCase().includes(word))) fail(`${label}.path points at a forbidden credential-bearing path: ${sourcePath}`);
  const absolute = path.resolve(ROOT, sourcePath);
  const relativeToRoot = path.relative(ROOT, absolute);
  if (relativeToRoot.startsWith(`..${path.sep}`) || path.isAbsolute(relativeToRoot)) fail(`${label}.path escapes the repository: ${sourcePath}`);
  assertRegularFile(absolute, 'source link');
  let anchor;
  if (source.anchor !== undefined) {
    anchor = assertString(source.anchor, `${label}.anchor`);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(anchor)) fail(`${label}.anchor is not a stable section anchor: ${anchor}`);
  }
  const fromReport = path.relative(REPORT_DIR, absolute).split(path.sep).join('/');
  return { path: sourcePath, ...(anchor ? { anchor } : {}), href: `${fromReport}${anchor ? `#${anchor}` : ''}` };
}

function normalizeSource(source, label) {
  if (typeof source === 'string') return validateRelativeSource({ path: source }, label);
  return validateRelativeSource(source, label);
}

function validateReportData(input) {
  assertObject(input, 'report data');
  noUnknownKeys(input, new Set(['schemaVersion', 'snapshot', 'topology', 'flows', 'nodes', 'features', 'commands', 'gaps', 'references']), 'report data');
  if (input.schemaVersion !== 1) fail(`unsupported report schemaVersion: ${input.schemaVersion}`);
  assertObject(input.snapshot, 'snapshot');
  noUnknownKeys(input.snapshot, new Set(['reviewedDate', 'summary', 'source']), 'snapshot');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(assertString(input.snapshot.reviewedDate, 'snapshot.reviewedDate'))) fail('snapshot.reviewedDate must use YYYY-MM-DD');
  assertString(input.snapshot.summary, 'snapshot.summary');
  input.snapshot.source = normalizeSource(input.snapshot.source, 'snapshot.source');

  assertObject(input.topology, 'topology');
  noUnknownKeys(input.topology, new Set(['facts']), 'topology');
  assertArray(input.topology.facts, 'topology.facts');
  uniqueIds(input.topology.facts.map((fact, index) => ({ id: `${index}:${fact.label}` })), 'topology fact');
  for (const [index, fact] of input.topology.facts.entries()) {
    assertObject(fact, `topology.facts[${index}]`);
    noUnknownKeys(fact, new Set(['label', 'value', 'source']), `topology.facts[${index}]`);
    assertString(fact.label, `topology.facts[${index}].label`); assertString(fact.value, `topology.facts[${index}].value`);
    fact.source = normalizeSource(fact.source, `topology.facts[${index}].source`);
  }

  for (const collection of ['flows', 'nodes', 'features', 'commands', 'gaps', 'references']) assertArray(input[collection], collection);
  uniqueIds(input.flows, 'flow'); uniqueIds(input.nodes, 'node'); uniqueIds(input.features, 'feature'); uniqueIds(input.commands, 'command'); uniqueIds(input.gaps, 'gap'); uniqueIds(input.references, 'reference');
  const sections = new Set([...input.flows.map((item) => item.id), ...input.features.map((item) => item.id), ...input.commands.map((item) => item.id), ...input.gaps.map((item) => item.id)]);
  for (const [index, flow] of input.flows.entries()) {
    assertObject(flow, `flows[${index}]`); noUnknownKeys(flow, new Set(['id', 'title', 'summary', 'source', 'nodes', 'relationships']), `flows[${index}]`);
    assertString(flow.id, `flows[${index}].id`); assertString(flow.title, `flows[${index}].title`); assertString(flow.summary, `flows[${index}].summary`); flow.source = normalizeSource(flow.source, `flows[${index}].source`);
    assertArray(flow.nodes, `flows[${index}].nodes`); assertArray(flow.relationships, `flows[${index}].relationships`);
    const nodeIds = new Set();
    for (const [nodeIndex, node] of flow.nodes.entries()) {
      assertObject(node, `flows[${index}].nodes[${nodeIndex}]`); noUnknownKeys(node, new Set(['id', 'label', 'kind']), `flows[${index}].nodes[${nodeIndex}]`); assertString(node.id, `flow node id`); assertString(node.label, `flow node label`); assertString(node.kind, `flow node kind`); if (nodeIds.has(node.id)) fail(`flow ${flow.id} duplicates node ${node.id}`); nodeIds.add(node.id);
    }
    for (const [relationshipIndex, relationship] of flow.relationships.entries()) {
      assertObject(relationship, `flows[${index}].relationships[${relationshipIndex}]`); noUnknownKeys(relationship, new Set(['from', 'to', 'label']), `flows[${index}].relationships[${relationshipIndex}]`); assertString(relationship.from, 'flow relationship from'); assertString(relationship.to, 'flow relationship to'); assertString(relationship.label, 'flow relationship label'); if (!nodeIds.has(relationship.from) || !nodeIds.has(relationship.to)) fail(`flow ${flow.id} relationship points to an unknown node`);
    }
  }
  for (const [index, node] of input.nodes.entries()) {
    assertObject(node, `nodes[${index}]`); noUnknownKeys(node, new Set(['id', 'role', 'responsibility', 'source']), `nodes[${index}]`); assertString(node.id, `nodes[${index}].id`); assertString(node.role, `nodes[${index}].role`); assertString(node.responsibility, `nodes[${index}].responsibility`); node.source = normalizeSource(node.source, `nodes[${index}].source`);
  }
  if (input.nodes.length !== EXPECTED_NODES.length || EXPECTED_NODES.some((id) => !input.nodes.some((node) => node.id === id))) fail('report data node cards must cover the canonical three nodes exactly');
  for (const [index, feature] of input.features.entries()) {
    assertObject(feature, `features[${index}]`); noUnknownKeys(feature, new Set(['id', 'name', 'layer', 'state', 'summary', 'ownedBy', 'source']), `features[${index}]`); for (const key of ['id', 'name', 'layer', 'summary', 'ownedBy']) assertString(feature[key], `features[${index}].${key}`); if (!FEATURE_STATES.has(feature.state)) fail(`feature ${feature.id} has unknown state ${feature.state}`); feature.source = normalizeSource(feature.source, `features[${index}].source`);
  }
  for (const [index, command] of input.commands.entries()) {
    assertObject(command, `commands[${index}]`); noUnknownKeys(command, new Set(['id', 'title', 'category', 'layer', 'safety', 'command', 'effect', 'success', 'recovery', 'repeatable', 'source']), `commands[${index}]`); for (const key of ['id', 'title', 'category', 'layer', 'effect', 'success', 'recovery']) assertString(command[key], `commands[${index}].${key}`); if (!SAFETY_CLASSES.has(command.safety)) fail(`command ${command.id} has unknown safety class ${command.safety}`); if (typeof command.repeatable !== 'boolean') fail(`command ${command.id}.repeatable must be boolean`); if (command.command !== undefined) assertString(command.command, `command ${command.id}.command`); if ((command.safety === 'break-glass' || command.safety === 'destructive') && command.command !== undefined) fail(`command ${command.id} cannot expose a copyable command at safety ${command.safety}`); command.source = normalizeSource(command.source, `commands[${index}].source`);
  }
  for (const [index, gap] of input.gaps.entries()) {
    assertObject(gap, `gaps[${index}]`); noUnknownKeys(gap, new Set(['id', 'title', 'summary', 'source']), `gaps[${index}]`); assertString(gap.id, `gaps[${index}].id`); assertString(gap.title, `gaps[${index}].title`); assertString(gap.summary, `gaps[${index}].summary`); gap.source = normalizeSource(gap.source, `gaps[${index}].source`);
  }
  for (const [index, reference] of input.references.entries()) {
    assertObject(reference, `references[${index}]`); noUnknownKeys(reference, new Set(['id', 'title', 'path']), `references[${index}]`); assertString(reference.id, `references[${index}].id`); assertString(reference.title, `references[${index}].title`); reference.source = normalizeSource({ path: reference.path }, `references[${index}].path`); delete reference.path;
  }
  for (const id of ['architecture', 'physical', 'features', 'commands', 'gaps', 'sources']) if (sections.has(id)) fail(`report item id collides with page section: ${id}`);
  return input;
}

function deriveFacts(versionsText, inventoryText, toolsText, helmText, proxyText) {
  const versions = parseEnv(versionsText);
  const inventory = parseInventory(inventoryText);
  const tools = parseToolManifest(toolsText);
  const declarations = parseDeclarations(helmText, proxyText);
  const nodes = inventory.machines.map((machine) => ({
    ...machine,
    address: inventory.network[machine.id].value,
    confirmed: inventory.network[machine.id].confirmed
  }));
  return {
    versions: {
      Talos: versions.TALOS_VERSION,
      Kubernetes: versions.KUBERNETES_VERSION,
      Cilium: versions.CILIUM_VERSION,
      Flux: versions.FLUX_VERSION,
      'Tailscale Operator': declarations.tailscaleChart
    },
    endpoint: versions.CLUSTER_ENDPOINT,
    clusterName: versions.CLUSTER_NAME,
    nodes,
    tools,
    toolSource: validateRelativeSource({ path: 'tools/manifest.tsv' }, 'derived.toolSource'),
    tailscaleChart: declarations.tailscaleChart,
    proxyGroup: declarations.proxyGroup
  };
}

function prepareData(input, derived) {
  const prepared = { ...input, derived };
  prepared.snapshot = { ...input.snapshot };
  prepared.topology = { ...input.topology, facts: input.topology.facts.map((fact) => ({ ...fact })) };
  return prepared;
}

function safeJson(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (character) => ({ '<': '\\u003C', '>': '\\u003E', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029' })[character]);
}

function renderPage(data) {
  const embedded = safeJson(data);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="Rudtal architecture, capabilities, safe operations, and known gaps.">
<title>Rudtal at a glance</title>
<style>
:root { color-scheme: light dark; --bg: #0b1117; --panel: #111b24; --panel-strong: #172633; --text: #edf4f6; --muted: #a9bbc1; --line: #2c414d; --cyan: #6be1ec; --lime: #c8ed79; --amber: #f0c36b; --danger: #f59c8f; --shadow: 0 18px 46px #0005; --radius: 18px; --max: 1440px; }
@media (prefers-color-scheme: light) { :root { --bg: #f3f7f8; --panel: #fff; --panel-strong: #e9f2f3; --text: #142126; --muted: #52676e; --line: #c9d8dc; --cyan: #007d8b; --lime: #567f19; --amber: #956500; --danger: #a23b31; --shadow: 0 16px 40px #18333a18; } }
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body { margin: 0; background: radial-gradient(circle at 80% -10%, #1c495855, transparent 36rem), var(--bg); color: var(--text); font: 15px/1.55 ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
a { color: var(--cyan); text-underline-offset: 3px; }
a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, summary:focus-visible { outline: 3px solid var(--lime); outline-offset: 3px; }
.skip-link { position: absolute; left: 1rem; top: -4rem; z-index: 10; padding: .6rem .8rem; background: var(--lime); color: #08100d; border-radius: 8px; }
.skip-link:focus { top: 1rem; }
.shell { width: min(calc(100% - 2rem), var(--max)); margin: 0 auto; }
.site-header { padding: 3.5rem 0 2.5rem; border-bottom: 1px solid var(--line); }
.eyebrow, .kicker { margin: 0 0 .6rem; color: var(--cyan); font-size: .75rem; font-weight: 800; letter-spacing: .13em; text-transform: uppercase; }
h1, h2, h3 { line-height: 1.12; letter-spacing: -.025em; }
h1 { max-width: 850px; margin: 0; font-size: clamp(2.5rem, 7vw, 5.8rem); }
h2 { margin: 0 0 .75rem; font-size: clamp(1.8rem, 3vw, 3rem); }
h3 { margin: 0 0 .4rem; font-size: 1.08rem; }
p { margin: 0 0 1rem; }
.lede { max-width: 820px; margin-top: 1.1rem; color: var(--muted); font-size: clamp(1rem, 1.6vw, 1.25rem); }
.notice { display: flex; gap: .75rem; align-items: flex-start; max-width: 900px; margin: 1.5rem 0; padding: 1rem 1.1rem; border: 1px solid var(--amber); border-radius: 12px; background: color-mix(in srgb, var(--amber) 10%, transparent); }
.notice strong { color: var(--amber); }
.actions { display: flex; flex-wrap: wrap; gap: .7rem; margin-top: 1.4rem; }
.button, button { border: 1px solid var(--line); border-radius: 9px; padding: .65rem .85rem; background: var(--panel-strong); color: var(--text); font: inherit; cursor: pointer; }
.button.primary { border-color: var(--cyan); background: var(--cyan); color: #062029; font-weight: 800; }
.button:hover, button:hover { border-color: var(--cyan); }
.pills, .chips { display: flex; flex-wrap: wrap; gap: .45rem; }
.pills { margin-top: 1.5rem; }
.pill, .chip { display: inline-flex; align-items: center; gap: .35rem; padding: .35rem .6rem; border: 1px solid var(--line); border-radius: 999px; color: var(--muted); font-size: .82rem; }
.pill b { color: var(--text); }
.chip[aria-pressed="true"] { border-color: var(--cyan); color: var(--text); background: color-mix(in srgb, var(--cyan) 13%, transparent); }
.summary-grid, .node-grid, .feature-grid, .gap-grid { display: grid; gap: 1rem; }
.summary-grid { grid-template-columns: repeat(4, 1fr); margin-top: 2rem; }
.node-grid { grid-template-columns: repeat(3, 1fr); }
.feature-grid { grid-template-columns: repeat(3, 1fr); }
.gap-grid { grid-template-columns: repeat(2, 1fr); }
.summary-card, .card, .flow-card, .command-row { border: 1px solid var(--line); border-radius: var(--radius); background: color-mix(in srgb, var(--panel) 94%, transparent); box-shadow: var(--shadow); }
.summary-card { padding: 1.05rem; }
.summary-card strong { display: block; margin-bottom: .25rem; color: var(--cyan); font-size: 1.15rem; }
.summary-card span { display: block; color: var(--muted); font-size: .83rem; }
main { padding-bottom: 5rem; }
section { scroll-margin-top: 1rem; padding: 4.5rem 0 0; }
.section-intro { max-width: 780px; margin-bottom: 1.5rem; color: var(--muted); }
.flow-card { padding: 1.25rem; margin-bottom: 1rem; overflow: hidden; }
.flow-card header { display: flex; justify-content: space-between; gap: 1rem; align-items: baseline; }
.flow-summary { max-width: 780px; color: var(--muted); }
.flow-svg { display: block; width: 100%; height: auto; min-height: 180px; margin: 1.1rem 0; }
.flow-svg rect { fill: var(--panel-strong); stroke: var(--cyan); stroke-width: 2; }
.flow-svg line { stroke: var(--lime); stroke-width: 2; }
.flow-svg text { fill: var(--text); font: 700 14px ui-sans-serif, system-ui, sans-serif; }
.flow-svg .edge-label { fill: var(--muted); font-size: 11px; font-weight: 500; }
.flow-list { margin: .4rem 0 0; padding-left: 1.25rem; color: var(--muted); }
.legend { display: flex; flex-wrap: wrap; gap: .55rem 1rem; margin-top: 1rem; color: var(--muted); font-size: .85rem; }
.legend span::before { content: ""; display: inline-block; width: .7rem; height: .7rem; margin-right: .35rem; border: 1px solid var(--cyan); border-radius: 3px; background: var(--panel-strong); vertical-align: -1px; }
.card { padding: 1.2rem; }
.card header { display: flex; justify-content: space-between; gap: .8rem; align-items: flex-start; }
.role { color: var(--cyan); font-size: .82rem; font-weight: 800; text-transform: uppercase; letter-spacing: .08em; }
.meta { color: var(--muted); font-size: .9rem; }
.badge { display: inline-flex; padding: .25rem .5rem; border: 1px solid var(--line); border-radius: 99px; color: var(--text); font-size: .73rem; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; }
.badge.active { border-color: var(--lime); color: var(--lime); }
.badge.observing { border-color: var(--amber); color: var(--amber); }
.badge.planned { border-color: var(--cyan); color: var(--cyan); }
.card dl { display: grid; grid-template-columns: auto 1fr; gap: .35rem .7rem; margin: 1rem 0 0; }
.card dt { color: var(--muted); }
.card dd { margin: 0; }
details { margin-top: 1rem; border-top: 1px solid var(--line); padding-top: .8rem; }
summary { cursor: pointer; color: var(--cyan); font-weight: 700; }
.small { font-size: .83rem; color: var(--muted); }
.command-tools { position: sticky; top: 0; z-index: 2; margin: 1.2rem 0; padding: 1rem; border: 1px solid var(--line); border-radius: var(--radius); background: color-mix(in srgb, var(--bg) 94%, transparent); backdrop-filter: blur(12px); }
.search-row { display: flex; gap: .7rem; align-items: center; }
.search-row label { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
#command-search { width: 100%; border: 1px solid var(--line); border-radius: 9px; padding: .72rem .8rem; background: var(--panel); color: var(--text); font: inherit; }
#command-search::placeholder { color: var(--muted); }
#command-count { min-width: 9rem; color: var(--muted); font-size: .84rem; text-align: right; }
#command-feedback { min-height: 1.4em; margin: .6rem 0 0; color: var(--lime); font-size: .85rem; }
.command-list { display: grid; gap: .8rem; }
.command-row { padding: 1.15rem; scroll-margin-top: 7rem; }
.command-row:target { border-color: var(--lime); box-shadow: 0 0 0 3px color-mix(in srgb, var(--lime) 18%, transparent); }
.command-head { display: flex; justify-content: space-between; gap: 1rem; align-items: flex-start; }
.command-head h3 { margin-bottom: .2rem; }
.command-copy { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; margin: .9rem 0; }
code { display: block; overflow-x: auto; flex: 1 1 30rem; padding: .75rem; border: 1px solid var(--line); border-radius: 8px; background: #0003; color: var(--lime); font: .88rem/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.command-copy .button { flex: 0 0 auto; }
.command-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: .8rem; }
.command-grid strong { display: block; margin-bottom: .2rem; color: var(--muted); font-size: .76rem; letter-spacing: .06em; text-transform: uppercase; }
.command-grid p { margin: 0; }
.empty { padding: 1.2rem; border: 1px dashed var(--line); border-radius: var(--radius); color: var(--muted); }
footer { border-top: 1px solid var(--line); padding: 3rem 0 4rem; color: var(--muted); }
.reference-list { display: grid; grid-template-columns: repeat(3, 1fr); gap: .5rem 1rem; padding-left: 1.2rem; }
.reference-list li { padding-left: .2rem; }
.source-link { font-size: .82rem; }
@media (max-width: 900px) { .summary-grid { grid-template-columns: repeat(2, 1fr); } .feature-grid { grid-template-columns: repeat(2, 1fr); } .command-grid { grid-template-columns: 1fr; } .reference-list { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 600px) { .shell { width: min(calc(100% - 1.2rem), var(--max)); } .site-header { padding-top: 2.2rem; } .summary-grid, .node-grid, .feature-grid, .gap-grid, .reference-list { grid-template-columns: 1fr; } .flow-card { padding: 1rem; } .flow-card header, .command-head { display: block; } .flow-card .source-link, .command-head .badge { display: inline-block; margin-top: .6rem; } .search-row { display: block; } #command-count { margin-top: .5rem; text-align: left; } }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } * { transition: none !important; } }
@media (forced-colors: active) { *, *::before, *::after { box-shadow: none !important; } .button, button, .chip, .pill, .badge { border: 1px solid ButtonText; } }
@media print { :root { color-scheme: light; --bg: #fff; --panel: #fff; --panel-strong: #f4f4f4; --text: #111; --muted: #333; --line: #999; --cyan: #064e59; --lime: #315b00; --amber: #704b00; --shadow: none; } body { background: #fff; font-size: 10pt; } .site-header { padding: 1rem 0; } h1 { font-size: 30pt; } section { padding-top: 1.5rem; } .command-tools, .no-print, .actions { display: none !important; } .summary-grid, .node-grid, .feature-grid, .gap-grid { grid-template-columns: repeat(2, 1fr); } .flow-card, .card, .command-row { break-inside: avoid; box-shadow: none; } details > * { display: block !important; } a[href]::after { content: " (" attr(href) ")"; overflow-wrap: anywhere; font-size: .8em; } .reference-list { grid-template-columns: 1fr 1fr; } }
</style>
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header">
  <div class="shell">
    <p class="eyebrow">Rudtal / reviewed repository snapshot</p>
    <h1>Rudtal at a glance</h1>
    <p class="lede" id="snapshot-summary"></p>
    <div class="notice" role="note"><strong>Snapshot, not live health.</strong><span>This page contains no live API results. For current non-secret health, use <code>./scripts/rudtal status</code> from the trusted clone.</span></div>
    <div id="version-pills" class="pills" aria-label="Pinned component versions"></div>
    <div class="actions no-print"><a class="button primary" href="#commands">Jump to commands</a><a class="button" href="../../docs/runbooks/portable-administration.md">Open portable administration runbook</a><a class="button" href="#sources">How current is this?</a></div>
    <div id="summary-grid" class="summary-grid" aria-label="Summary facts"></div>
  </div>
</header>
<main id="main" class="shell">
  <section id="architecture" aria-labelledby="architecture-title"><p class="kicker">01 / explanation</p><h2 id="architecture-title">Architecture without the fog</h2><p class="section-intro">Three focused views separate routine access, GitOps ownership, and break-glass recovery. Each diagram has the same relationships in a text list for keyboard and screen-reader users.</p><div id="flow-list"></div><div class="legend" aria-label="Diagram legend"><span>boundary or human-controlled system</span><span>trust or identity boundary</span><span>controller or service</span><span>control-plane layer</span></div></section>
  <section id="physical" aria-labelledby="physical-title"><p class="kicker">02 / deployment</p><h2 id="physical-title">Physical deployment</h2><p class="section-intro">Node names, hardware, and LAN addresses are derived from the current inventory table. Sensitive hardware identifiers stay behind explicit disclosures.</p><div id="node-grid" class="node-grid"></div></section>
  <section id="features" aria-labelledby="features-title"><p class="kicker">03 / ownership</p><h2 id="features-title">Feature map and ownership</h2><p class="section-intro">“Active” describes repository declarations and implemented interfaces. “Observing” and “planned” are not live-health claims.</p><div id="feature-grid" class="feature-grid"></div></section>
  <section id="commands" aria-labelledby="commands-title"><p class="kicker">04 / reference</p><h2 id="commands-title">Command desk</h2><p class="section-intro">Use the smallest routine interface. Break-glass and destructive procedures link to their authoritative runbooks and intentionally have no copy button.</p><div class="command-tools no-print"><div class="search-row"><label for="command-search">Search commands</label><input id="command-search" type="search" autocomplete="off" placeholder="Search health, Flux, Talos, access, cleanup, break glass…"><span id="command-count" aria-live="polite"></span></div><div id="command-chips" class="chips" aria-label="Filter commands"></div><p id="command-feedback" aria-live="polite"></p></div><div id="command-list" class="command-list"></div></section>
  <section id="gaps" aria-labelledby="gaps-title"><p class="kicker">05 / decisions</p><h2 id="gaps-title">Not solved yet</h2><p class="section-intro">These are known capability gaps or deliberately unexecuted exercises, not assertions that the running cluster is broken.</p><div id="gap-grid" class="gap-grid"></div></section>
<footer id="sources"><div class="shell"><p class="kicker">06 / provenance</p><h2>Sources and freshness</h2><p id="freshness"></p><p>This artifact is generated from a small credentialless allowlist. It contains no live API results, generated configs, kubeconfigs, talosconfigs, secret values, network fetches, or external executable assets.</p><p>Regenerate with <code>node scripts/generate-report.mjs</code>; verify with <code>node scripts/generate-report.mjs --check</code>.</p><p>Changing handoff: <a href="../../STATUS.md">STATUS.md</a>. Routine operations: <a href="../../docs/runbooks/portable-administration.md">portable administration</a>.</p><h3>Portable tool pins</h3><ul id="tool-pins" class="reference-list"></ul><ul id="reference-list" class="reference-list"></ul></div></footer>
<script id="report-data" type="application/json">${embedded}</script>
<script>
(function () {
  'use strict';
  var data = JSON.parse(document.getElementById('report-data').textContent);
  var ns = 'http://www.w3.org/2000/svg';
  function make(tag, text, className) { var node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; }
  function link(label, source) { var a = make('a', label, 'source-link'); a.href = source.href; return a; }
  function appendSource(parent, source, label) { var wrap = make('span'); wrap.appendChild(link(label || 'Source', source)); parent.appendChild(wrap); }
  function addText(parent, tag, text, className) { parent.appendChild(make(tag, text, className)); }
  function renderHeader() {
    document.getElementById('snapshot-summary').textContent = data.snapshot.summary;
    var pills = document.getElementById('version-pills');
    Object.keys(data.derived.versions).forEach(function (name) { var pill = make('span', undefined, 'pill'); pill.appendChild(make('b', name)); pill.appendChild(document.createTextNode(data.derived.versions[name])); pills.appendChild(pill); });
    var summary = document.getElementById('summary-grid');
    data.topology.facts.forEach(function (fact) { var card = make('div', undefined, 'summary-card'); addText(card, 'strong', fact.value); addText(card, 'span', fact.label); appendSource(card, fact.source, 'Evidence'); summary.appendChild(card); });
  }
  function renderFlow(flow) {
    var card = make('article', undefined, 'flow-card'); card.id = 'flow-' + flow.id;
    var header = make('header'); var heading = make('div'); addText(heading, 'h3', flow.title); addText(heading, 'p', flow.summary, 'flow-summary'); header.appendChild(heading); appendSource(header, flow.source, 'Source'); card.appendChild(header);
    var width = Math.max(760, flow.nodes.length * 190); var height = 180; var svg = document.createElementNS(ns, 'svg'); svg.setAttribute('class', 'flow-svg'); svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', flow.title + ': ' + flow.summary);
    var defs = document.createElementNS(ns, 'defs'); var marker = document.createElementNS(ns, 'marker'); marker.setAttribute('id', 'arrow-' + flow.id); marker.setAttribute('viewBox', '0 0 10 10'); marker.setAttribute('refX', '9'); marker.setAttribute('refY', '5'); marker.setAttribute('markerWidth', '6'); marker.setAttribute('markerHeight', '6'); marker.setAttribute('orient', 'auto-start-reverse'); var arrow = document.createElementNS(ns, 'path'); arrow.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z'); arrow.setAttribute('fill', 'currentColor'); marker.appendChild(arrow); defs.appendChild(marker); svg.appendChild(defs);
    var positions = {}; flow.nodes.forEach(function (node, index) { positions[node.id] = { x: 15 + index * 190, y: 55 }; });
    flow.relationships.forEach(function (edge) { var from = positions[edge.from]; var to = positions[edge.to]; var line = document.createElementNS(ns, 'line'); line.setAttribute('x1', from.x + 154); line.setAttribute('y1', from.y + 34); line.setAttribute('x2', to.x); line.setAttribute('y2', to.y + 34); line.setAttribute('marker-end', 'url(#arrow-' + flow.id + ')'); svg.appendChild(line); var label = document.createElementNS(ns, 'text'); label.setAttribute('x', (from.x + to.x + 154) / 2); label.setAttribute('y', from.y + 20); label.setAttribute('text-anchor', 'middle'); label.setAttribute('class', 'edge-label'); label.textContent = edge.label; svg.appendChild(label); });
    flow.nodes.forEach(function (node) { var pos = positions[node.id]; var rect = document.createElementNS(ns, 'rect'); rect.setAttribute('x', pos.x); rect.setAttribute('y', pos.y); rect.setAttribute('width', '154'); rect.setAttribute('height', '68'); rect.setAttribute('rx', '10'); svg.appendChild(rect); var text = document.createElementNS(ns, 'text'); text.setAttribute('x', pos.x + 77); text.setAttribute('y', pos.y + 30); text.setAttribute('text-anchor', 'middle'); text.textContent = node.label; svg.appendChild(text); var kind = document.createElementNS(ns, 'text'); kind.setAttribute('x', pos.x + 77); kind.setAttribute('y', pos.y + 51); kind.setAttribute('text-anchor', 'middle'); kind.setAttribute('class', 'edge-label'); kind.textContent = node.kind; svg.appendChild(kind); });
    card.appendChild(svg); var list = make('ol', undefined, 'flow-list'); flow.relationships.forEach(function (edge) { var item = make('li'); var from = flow.nodes.find(function (node) { return node.id === edge.from; }); var to = flow.nodes.find(function (node) { return node.id === edge.to; }); item.textContent = from.label + ' → ' + to.label + ' (' + edge.label + ')'; list.appendChild(item); }); card.appendChild(list); return card;
  }
  function renderPhysical() {
    var grid = document.getElementById('node-grid'); data.nodes.forEach(function (descriptor) { var node = data.derived.nodes.find(function (item) { return item.id === descriptor.id; }); var card = make('article', undefined, 'card'); var header = make('header'); var title = make('div'); addText(title, 'h3', node.id); addText(title, 'p', descriptor.role, 'role'); header.appendChild(title); appendSource(header, descriptor.source, 'Inventory'); card.appendChild(header); addText(card, 'p', descriptor.responsibility, 'meta'); var dl = make('dl'); [['Model', node.model], ['CPU', node.cpu], ['Memory', node.ram], ['LAN address', node.address], ['Network posture', 'Talos + Cilium; kube-proxy retained']].forEach(function (pair) { dl.appendChild(make('dt', pair[0])); dl.appendChild(make('dd', pair[1])); }); card.appendChild(dl); var details = make('details'); var summary = make('summary', 'Hardware details'); details.appendChild(summary); var detailList = make('dl'); [['Storage', node.storage], ['Install disk', node.disk], ['Wired MAC', node.mac], ['Wipe approved', node.wipeApproved]].forEach(function (pair) { detailList.appendChild(make('dt', pair[0])); detailList.appendChild(make('dd', pair[1])); }); details.appendChild(detailList); card.appendChild(details); grid.appendChild(card); });
  }
  function renderFeatures() { var grid = document.getElementById('feature-grid'); data.features.forEach(function (feature) { var card = make('article', undefined, 'card'); var header = make('header'); var heading = make('div'); addText(heading, 'h3', feature.name); addText(heading, 'p', feature.layer, 'role'); header.appendChild(heading); header.appendChild(make('span', feature.state, 'badge ' + feature.state)); card.appendChild(header); addText(card, 'p', feature.summary); var dl = make('dl'); dl.appendChild(make('dt', 'Owner')); dl.appendChild(make('dd', feature.ownedBy)); card.appendChild(dl); appendSource(card, feature.source); grid.appendChild(card); }); }
  function renderGaps() { var grid = document.getElementById('gap-grid'); data.gaps.forEach(function (gap) { var card = make('article', undefined, 'card'); addText(card, 'h3', gap.title); addText(card, 'p', gap.summary); appendSource(card, gap.source); grid.appendChild(card); }); }
  function safetyLabel(safety) { return safety === 'read-only' ? 'Read-only' : safety.replace('-', ' '); }
  var activeCategory = 'all';
  function renderCommands() { var query = document.getElementById('command-search').value.trim().toLowerCase(); var list = document.getElementById('command-list'); while (list.firstChild) list.removeChild(list.firstChild); var matches = data.commands.filter(function (command) { var haystack = [command.title, command.category, command.layer, command.command || '', command.safety].join(' ').toLowerCase(); return (activeCategory === 'all' || command.category === activeCategory) && (!query || haystack.indexOf(query) !== -1); }); document.getElementById('command-count').textContent = matches.length + ' of ' + data.commands.length + ' commands'; if (!matches.length) { list.appendChild(make('p', 'No command matches that search and filter.', 'empty')); return; } matches.forEach(function (command) { var row = make('article', undefined, 'command-row'); row.id = 'command-' + command.id; var head = make('div', undefined, 'command-head'); var heading = make('div'); addText(heading, 'h3', command.title); addText(heading, 'p', command.category + ' · ' + command.layer, 'meta'); head.appendChild(heading); head.appendChild(make('span', safetyLabel(command.safety), 'badge ' + command.safety.replace('-', ' '))); row.appendChild(head); var copy = make('div', undefined, 'command-copy'); if (command.command) { var code = make('code', command.command); copy.appendChild(code); var button = make('button', 'Copy command'); button.type = 'button'; button.addEventListener('click', function () { var done = function () { button.textContent = 'Copied'; document.getElementById('command-feedback').textContent = 'Copied ' + command.title + '.'; window.setTimeout(function () { button.textContent = 'Copy command'; }, 1600); }; if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(command.command).then(done).catch(function () { fallbackCopy(command.command); done(); }); else { fallbackCopy(command.command); done(); } }); copy.appendChild(button); } else { var note = make('p', 'Supervised procedure: open the authoritative runbook.'); note.className = 'small'; copy.appendChild(note); } appendSource(copy, command.source, 'Open runbook / source'); row.appendChild(copy); var grid = make('div', undefined, 'command-grid'); [['Effect', command.effect], ['Success', command.success], ['Recovery', command.recovery]].forEach(function (pair) { var cell = make('div'); addText(cell, 'strong', pair[0]); addText(cell, 'p', pair[1]); grid.appendChild(cell); }); var repeat = make('p', undefined, 'small'); repeat.textContent = command.repeatable ? 'Repeatable: yes' : 'Repeatable: no; follow the runbook boundary.'; grid.appendChild(repeat); row.appendChild(grid); list.appendChild(row); }); }
  function fallbackCopy(text) { var area = make('textarea'); area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0'; document.body.appendChild(area); area.select(); try { document.execCommand('copy'); } finally { area.remove(); } }
  function renderCommandFilters() { var categories = Array.from(new Set(data.commands.map(function (command) { return command.category; }))).sort(); var chips = document.getElementById('command-chips'); [['all', 'All']].concat(categories.map(function (category) { return [category, category]; })).forEach(function (item) { var button = make('button', item[1], 'chip'); button.type = 'button'; button.setAttribute('aria-pressed', String(activeCategory === item[0])); button.addEventListener('click', function () { activeCategory = item[0]; Array.from(chips.children).forEach(function (child) { child.setAttribute('aria-pressed', String(child === button)); }); renderCommands(); }); chips.appendChild(button); }); }
  function renderSources() { var freshness = document.getElementById('freshness'); freshness.textContent = 'Reviewed ' + data.snapshot.reviewedDate + '. Canonical endpoint: ' + data.derived.endpoint + '. Pinned cluster: ' + data.derived.clusterName + '.'; var tools = document.getElementById('tool-pins'); data.derived.tools.forEach(function (tool) { var item = make('li'); item.appendChild(document.createTextNode(tool.name + ' ' + tool.version + ' · ' + tool.platforms + ' platform fixtures · ')); item.appendChild(link('manifest', data.derived.toolSource)); tools.appendChild(item); }); var list = document.getElementById('reference-list'); data.references.forEach(function (reference) { var item = make('li'); item.appendChild(link(reference.title, reference.source)); list.appendChild(item); }); }
  function setupInteractions() { var input = document.getElementById('command-search'); input.addEventListener('input', renderCommands); document.addEventListener('keydown', function (event) { var tag = document.activeElement && document.activeElement.tagName; if (event.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') { event.preventDefault(); input.focus(); } if (event.key === 'Escape' && document.activeElement === input) { input.value = ''; renderCommands(); } }); window.addEventListener('hashchange', function () { if (location.hash.indexOf('#command-') === 0) { var target = document.getElementById(location.hash.slice(1)); if (target) target.scrollIntoView(); } }); }
  renderHeader(); data.flows.forEach(function (flow) { document.getElementById('flow-list').appendChild(renderFlow(flow)); }); renderPhysical(); renderFeatures(); renderCommandFilters(); renderCommands(); renderGaps(); renderSources(); setupInteractions();
})();
</script>
</body>
</html>
`;
}

function load() {
  const input = JSON.parse(readAllowed('docs/report/report-data.json'));
  const validated = validateReportData(input);
  const derived = deriveFacts(
    readAllowed('versions.env'),
    readAllowed('INVENTORY.md'),
    readAllowed('tools/manifest.tsv'),
    readAllowed('infrastructure/controllers/tailscale/helm-release.yaml'),
    readAllowed('infrastructure/configs/tailscale/proxy-group.yaml')
  );
  return renderPage(prepareData(validated, derived));
}

function main() {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== '--check')) return usage();
  const check = args.includes('--check');
  const output = load();
  if (check) {
    assertRegularFile(OUTPUT_PATH, 'generated report');
    const current = fs.readFileSync(OUTPUT_PATH, 'utf8');
    if (current !== output) fail(`generated report is stale: ${path.relative(ROOT, OUTPUT_PATH)}`);
    console.log(`report is deterministic and up to date: ${path.relative(ROOT, OUTPUT_PATH)}`);
    return;
  }
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, output, 'utf8');
  console.log(`generated ${path.relative(ROOT, OUTPUT_PATH)}`);
}

try {
  main();
} catch (error) {
  console.error(`report generator: ${error.message}`);
  process.exitCode = 1;
}
