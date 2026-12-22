import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { OPENCLAW_TESTED_VERSION } from '../runtime/openclaw.ts';
import { parseArgs, type CliResult } from './args.ts';

const OPTIONS = ['model', 'port', 'agent', 'profile', 'ollama-url', 'timeout', 'prune-after', 'out', 'schema'] as const;

const USAGE = `Prepare a reviewable configuration patch for one employee's dedicated OpenClaw gateway.

  node tools/prepare-gateway.mjs --model "PROVIDER/MODEL" --port 19789 --out private/deskfolk.patch.json

This only writes two files for IT to review:
  <out>              the configuration patch (JSON)
  <out>.review.md    what each setting does, where it is documented, and how to apply it

It never runs OpenClaw, never reads or changes an existing gateway, never touches
credentials and never installs a service.

Options
  --model        Model reference as provider/model (required), e.g. ollama/qwen3:32b
  --port         Gateway port (default 19789; keep 120 away from other gateways)
  --agent        Agent id inside the gateway (default deskfolk)
  --profile      OpenClaw profile name (default deskfolk; lowercase)
  --ollama-url   Add a local Ollama provider at this URL, e.g. http://127.0.0.1:11434 (no /v1)
  --timeout      Seconds allowed per model attempt (default 300)
  --prune-after  How long the gateway keeps request transcripts (default 7d)
  --schema       A file produced by "openclaw config schema --json" on the target version;
                 every key in the patch is checked against it
  --out          File to write (required)
  --force        Overwrite existing files`;

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export interface GatewayPlan {
  model: string;
  port: number;
  agent: string;
  profile: string;
  ollamaUrl: string | null;
  timeoutSeconds: number;
  pruneAfter: string;
}

/**
 * The restricted configuration for a Deskfolk gateway.
 *
 * Every key here was taken from the OpenClaw documentation for the release
 * named in OPENCLAW_TESTED_VERSION (see docs/research/openclaw-gateway-notes.md).
 * It has not been executed against a gateway: IT must dry-run and validate it
 * on the pinned version before applying.
 */
export function buildGatewayPatch(plan: GatewayPlan): { [key: string]: Json } {
  const patch: { [key: string]: Json } = {
    gateway: {
      mode: 'local',
      port: plan.port,
      bind: 'loopback',
      auth: {
        mode: 'token',
        // The token is supplied through the environment; no secret is written to this file.
        token: '${OPENCLAW_GATEWAY_TOKEN}',
        rateLimit: { maxAttempts: 10, windowMs: 60000, lockoutMs: 300000, exemptLoopback: false },
      },
      http: {
        endpoints: {
          responses: { enabled: true, files: { allowUrl: false }, images: { allowUrl: false } },
          chatCompletions: { enabled: false },
        },
      },
      controlUi: { enabled: false },
      terminal: { enabled: false },
      cliAgents: { enabled: false },
      tailscale: { mode: 'off' },
    },
    agents: {
      defaults: {
        workspace: `~/.openclaw-${plan.profile}/workspace`,
        model: { primary: plan.model, fallbacks: [] },
        utilityModel: '',
        models: { [plan.model]: { agentRuntime: { id: 'openclaw' } } },
        timeoutSeconds: plan.timeoutSeconds,
        skipBootstrap: true,
        contextInjection: 'never',
        startupContext: { enabled: false },
        sandbox: { mode: 'off' },
        compaction: { memoryFlush: { enabled: false } },
      },
      entries: {
        [plan.agent]: {
          model: { primary: plan.model, fallbacks: [] },
          skills: [],
          tools: { profile: 'minimal', deny: ['*'] },
        },
      },
    },
    tools: {
      profile: 'minimal',
      deny: ['*'],
      elevated: { enabled: false },
      exec: { security: 'deny', ask: 'always' },
      fs: { workspaceOnly: true },
      sessions: { visibility: 'self' },
      agentToAgent: { enabled: false },
    },
    skills: { allowBundled: [] },
    plugins: { slots: { memory: 'none' } },
    cron: { enabled: false, triggers: { enabled: false } },
    hooks: { enabled: false },
    discovery: { mdns: { mode: 'off' } },
    update: { checkOnStart: false, auto: { enabled: false } },
    session: { maintenance: { mode: 'enforce', pruneAfter: plan.pruneAfter, maxEntries: 500 } },
  };
  if (plan.ollamaUrl) {
    patch.models = { providers: { ollama: { baseUrl: plan.ollamaUrl, api: 'ollama', apiKey: 'ollama-local', timeoutSeconds: 600 } } };
  }
  return patch;
}

/** Every leaf path in the patch, e.g. "gateway.auth.mode". */
export function leafPaths(value: Json, prefix = ''): string[] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  const entries = Object.entries(value);
  if (entries.length === 0) return [prefix];
  return entries.flatMap(([key, child]) => leafPaths(child, prefix ? `${prefix}.${key}` : key));
}

interface SchemaNode {
  properties?: Record<string, SchemaNode>;
  additionalProperties?: boolean | SchemaNode;
  patternProperties?: Record<string, SchemaNode>;
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
  allOf?: SchemaNode[];
  $ref?: string;
}

/** Returns the patch paths that the given JSON Schema does not define. */
export function unknownPaths(patch: { [key: string]: Json }, schema: SchemaNode & { $defs?: Record<string, SchemaNode>; definitions?: Record<string, SchemaNode> }): string[] {
  const resolve = (node: SchemaNode): SchemaNode => {
    const name = node.$ref?.replace(/^#\/(\$defs|definitions)\//, '');
    return name ? (schema.$defs?.[name] ?? schema.definitions?.[name] ?? node) : node;
  };
  const step = (node: SchemaNode, key: string): SchemaNode[] => {
    const resolved = resolve(node);
    const found: SchemaNode[] = [];
    if (resolved.properties?.[key]) found.push(resolved.properties[key]);
    for (const [pattern, child] of Object.entries(resolved.patternProperties ?? {})) if (new RegExp(pattern).test(key)) found.push(child);
    if (found.length === 0 && typeof resolved.additionalProperties === 'object') found.push(resolved.additionalProperties);
    if (found.length === 0 && resolved.additionalProperties === true) found.push({ additionalProperties: true });
    for (const branch of [...(resolved.anyOf ?? []), ...(resolved.oneOf ?? []), ...(resolved.allOf ?? [])]) found.push(...step(branch, key));
    return found;
  };
  return leafPaths(patch).filter((path) => {
    let nodes: SchemaNode[] = [schema];
    for (const key of path.split('.')) {
      nodes = nodes.flatMap((node) => step(node, key));
      if (nodes.length === 0) return true;
    }
    return false;
  });
}

function reviewNotes(plan: GatewayPlan, patchFile: string, schemaResult: string): string {
  const p = plan.profile;
  return `# Deskfolk gateway configuration — review before applying

Generated for agent \`${plan.agent}\`, model \`${plan.model}\`, port \`${plan.port}\`, OpenClaw profile \`${p}\`.

**Status of this file.** Assembled from the OpenClaw documentation for **v${OPENCLAW_TESTED_VERSION}**.
It has **not** been run against a gateway. OpenClaw's configuration schema is strict: an unknown key stops the
gateway from starting. Dry-run and validate on the exact version you deploy (steps below).

${schemaResult}

## What it does
| Setting | Effect |
|---|---|
| \`gateway.mode local\`, \`bind loopback\`, \`port ${plan.port}\` | Listens only on this computer. |
| \`gateway.auth.mode token\`, \`token \${OPENCLAW_GATEWAY_TOKEN}\` | Requires a token, supplied by environment variable. No secret is in this file. |
| \`gateway.auth.rateLimit.exemptLoopback false\` | Failed-token lockout also applies on loopback (it is exempt by default). |
| \`gateway.http.endpoints.responses.enabled true\` | Enables \`POST /v1/responses\`, the only endpoint Deskfolk calls. Off by default. |
| \`...responses.files.allowUrl false\`, \`images.allowUrl false\` | The gateway will not fetch URLs on a request's behalf. |
| \`chatCompletions\`, \`controlUi\`, \`terminal\`, \`cliAgents\` disabled; \`tailscale off\` | Removes surfaces Deskfolk does not use. |
| \`agents.defaults.model.fallbacks []\`, \`utilityModel ""\` | One model only. A failure is reported; nothing is silently sent to another provider. |
| \`agents.defaults.models[...].agentRuntime.id openclaw\` | Pins the embedded runtime; no CLI or coding harness. |
| \`contextInjection never\`, \`skipBootstrap\`, \`startupContext off\`, \`skills []\`, \`skills.allowBundled []\`, \`plugins.slots.memory none\` | No workspace files, skills or gateway memory are injected into requests. |
| \`tools.profile minimal\`, \`tools.deny ["*"]\`, \`exec.security deny\`, \`elevated off\`, \`agentToAgent off\` | No model-directed tools: no shell, browser, filesystem or messaging. |
| \`cron\`, \`hooks\`, \`discovery.mdns\`, \`update\` off | No background automation, inbound hooks, network discovery or update checks. |
| \`session.maintenance.pruneAfter ${plan.pruneAfter}\` | Limits how long the gateway keeps request transcripts on disk. |
${plan.ollamaUrl ? `| \`models.providers.ollama.baseUrl ${plan.ollamaUrl}\` | Local Ollama, native API (no \`/v1\`). |\n` : ''}
No \`channels\` block is included: without one, no messaging channel starts.

## Not verified — confirm on the target version
- That \`tools.deny: ["*"]\` behaves as a full deny (wildcards are documented; this literal is not shown as an example). \`tools.profile: "minimal"\` is set as well.
- Whether one-off HTTP requests can avoid being written to the gateway's transcript store. Assume they are stored until pruned.
- The exact per-profile service name on this operating system (\`openclaw --profile ${p} gateway status\` reports it).
- \`sandbox.mode\` is left \`off\` because with every tool denied there is nothing to contain, and \`all\` needs Docker or Podman.

## Apply (IT, on the employee's computer)
Requires Node ${'>='}24.16 and \`openclaw@${OPENCLAW_TESTED_VERSION}\` installed for this user. None of these commands is run by Deskfolk.

\`\`\`
openclaw --profile ${p} setup --baseline
openclaw --profile ${p} config patch --file ${patchFile} --dry-run
openclaw --profile ${p} config patch --file ${patchFile}
openclaw --profile ${p} config validate --json
openclaw --profile ${p} doctor --generate-gateway-token
openclaw --profile ${p} gateway install --port ${plan.port}
openclaw --profile ${p} gateway status --deep --require-rpc
openclaw --profile ${p} security audit --deep
\`\`\`

Then enrol the model provider's credential with \`openclaw --profile ${p} models auth paste-api-key --provider <id>\`
(or point at a local model), and paste the gateway token into Deskfolk → Settings → AI connection.
See \`docs/OPENCLAW-SETUP.md\` for the full procedure and recovery steps.
`;
}

export function runGatewayCli(argv: string[]): CliResult {
  const { values, flags, errors } = parseArgs(argv, OPTIONS, ['force', 'help']);
  if (flags.has('help') || argv.length === 0) return { code: 0, stdout: [USAGE], stderr: [] };
  if (errors.length > 0) return { code: 2, stdout: [], stderr: [...errors, '', 'Run with --help for usage.'] };

  const problems: string[] = [];
  const model = values.model ?? '';
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(model)) problems.push('--model must look like provider/model, e.g. ollama/qwen3:32b');
  const port = Number(values.port ?? '19789');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) problems.push('--port must be a whole number between 1024 and 65535');
  if (Math.abs(port - 18789) < 120) problems.push('--port must be at least 120 away from the default OpenClaw port 18789');
  const agent = values.agent ?? 'deskfolk';
  if (!/^[a-z0-9][a-z0-9_-]{0,40}$/.test(agent)) problems.push('--agent must be lowercase letters, digits, "-" or "_"');
  const profile = values.profile ?? 'deskfolk';
  if (!/^[a-z0-9][a-z0-9-]{0,30}$/.test(profile) || profile === 'gateway' || profile === 'node') problems.push('--profile must be lowercase and not "gateway" or "node"');
  const timeoutSeconds = Number(values.timeout ?? '300');
  if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 10 || timeoutSeconds > 3600) problems.push('--timeout must be between 10 and 3600 seconds');
  const pruneAfter = values['prune-after'] ?? '7d';
  if (!/^\d{1,3}[hd]$/.test(pruneAfter)) problems.push('--prune-after must look like 24h or 7d');
  let ollamaUrl: string | null = null;
  if (values['ollama-url'] !== undefined) {
    try {
      const url = new URL(values['ollama-url']);
      if (/\/v1\/?$/.test(url.pathname)) problems.push('--ollama-url must be the native Ollama address without /v1');
      ollamaUrl = url.origin;
    } catch {
      problems.push('--ollama-url is not a valid URL');
    }
  }
  if (!values.out) problems.push('Missing required option: --out');
  if (problems.length > 0) return { code: 2, stdout: [], stderr: problems };

  const out = values.out ?? '';
  const review = `${out}.review.md`;
  for (const file of [out, review]) {
    if (existsSync(file) && !flags.has('force')) return { code: 1, stdout: [], stderr: [`${file} already exists. Choose another --out, or pass --force to replace it.`] };
  }

  const plan: GatewayPlan = { model, port, agent, profile, ollamaUrl, timeoutSeconds, pruneAfter };
  const patch = buildGatewayPatch(plan);

  let schemaResult = '**Schema check: not performed.** Re-run with `--schema <file>` after exporting `openclaw config schema --json` on the target version.';
  let code = 0;
  const stderr: string[] = [];
  if (values.schema !== undefined) {
    try {
      const unknown = unknownPaths(patch, JSON.parse(readFileSync(values.schema, 'utf8')) as SchemaNode);
      if (unknown.length === 0) schemaResult = `**Schema check: passed.** Every key in the patch is defined in \`${values.schema}\`.`;
      else {
        schemaResult = `**Schema check: FAILED.** These keys are not in \`${values.schema}\` and must be removed or corrected before applying:\n${unknown.map((path) => `- \`${path}\``).join('\n')}`;
        stderr.push('Schema check failed. These keys are not defined by the supplied schema:', ...unknown.map((path) => `  ${path}`));
        code = 1;
      }
    } catch {
      return { code: 1, stdout: [], stderr: [`Could not read ${values.schema} as a JSON Schema.`] };
    }
  }

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, `${JSON.stringify(patch, null, 2)}\n`, { mode: 0o600 });
  writeFileSync(review, reviewNotes(plan, out, schemaResult), { mode: 0o600 });
  return {
    code,
    stdout: [
      `Wrote ${out}`,
      `Wrote ${review}`,
      'Nothing was applied. Give both files to IT for review.',
      values.schema === undefined ? 'No schema was supplied, so the keys were not checked against a real OpenClaw schema.' : '',
      model === 'PROVIDER/MODEL' ? 'Note: "PROVIDER/MODEL" is a placeholder. Replace it with the approved model before applying.' : '',
    ].filter(Boolean),
    stderr,
  };
}
