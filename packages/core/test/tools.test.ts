import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseProfileJson } from '../src/contracts/profile.ts';
import { buildGatewayPatch, leafPaths, runGatewayCli, unknownPaths } from '../src/tools/gateway-cli.ts';
import { runProfileCli } from '../src/tools/profile-cli.ts';
import { FIXTURES, tempDir } from './helpers.ts';

describe('profile generator', () => {
  const base = ['--name', 'Arta Demo', '--company', 'Northline Supply', '--role', 'b2b-sales', '--workspace', 'Arta Sales Office', '--monogram', 'NS', '--accent', '#16685A', '--avatar', 'cedar', '--ui', 'sq', '--reply', 'match-client', '--tone', 'concise', '--days', '2'];

  it('writes a valid profile with private file permissions', () => {
    const out = join(tempDir(), 'nested', 'arta.deskfolk.json');
    const result = runProfileCli([...base, '--out', out]);
    expect(result).toMatchObject({ code: 0 });
    const parsed = parseProfileJson(readFileSync(out, 'utf8'));
    expect(parsed).toMatchObject({ ok: true, profile: { employee: { displayName: 'Arta Demo', role: 'b2b-sales' }, preferences: { uiLanguage: 'sq', followUpBusinessDays: 2, timeZone: 'Europe/Belgrade' } } });
    expect(statSync(out).mode & 0o777).toBe(0o600);
    expect(runProfileCli(['--check', out])).toMatchObject({ code: 0 });
  });

  it('refuses to overwrite unless forced', () => {
    const out = join(tempDir(), 'arta.deskfolk.json');
    expect(runProfileCli([...base, '--out', out]).code).toBe(0);
    const again = runProfileCli([...base, '--out', out]);
    expect(again.code).toBe(1);
    expect(again.stderr.join(' ')).toMatch(/already exists/);
    expect(runProfileCli([...base, '--out', out, '--force']).code).toBe(0);
  });

  it('rejects invalid values, unknown options and bad files', () => {
    const out = join(tempDir(), 'bad.json');
    expect(runProfileCli(['--name', 'X', '--company', 'Y', '--role', 'admin', '--out', out]).code).toBe(1);
    expect(existsSync(out)).toBe(false);
    expect(runProfileCli(['--name', 'X', '--company', 'Y', '--token', 'secret', '--out', out]).code).toBe(2);
    expect(runProfileCli(['--name', 'X']).code).toBe(2);
    const tampered = join(tempDir(), 'tampered.json');
    writeFileSync(tampered, JSON.stringify({ ...JSON.parse(readFileSync(join(FIXTURES, 'profiles/arta-sales.deskfolk.json'), 'utf8')), permissions: ['shell-execution'] }));
    const check = runProfileCli(['--check', tampered]);
    expect(check.code).toBe(1);
    expect(check.stderr.join(' ')).toMatch(/Unrecognized key/i);
  });

  it('ships four valid example profiles', () => {
    for (const name of ['arta-sales', 'dren-operations', 'iris-accounts', 'koral-general']) {
      expect(runProfileCli(['--check', join(FIXTURES, `profiles/${name}.deskfolk.json`)]).code, name).toBe(0);
    }
  });
});

/** Just the parts of the generated patch these tests look at. */
interface GatewayPatchShape {
  gateway: { bind: string; port: number; auth: Record<string, unknown>; http: { endpoints: { responses: { enabled: boolean }; chatCompletions: { enabled: boolean } } } };
  agents: { list?: unknown; defaults: { model: unknown; heartbeat?: unknown }; entries: Record<string, { tools: unknown }> };
  tools: { deny: string[]; exec: { security: string } };
  cron: { enabled: boolean };
  plugins: { slots: { memory: string } };
  channels?: unknown;
  models: { providers: { ollama: { baseUrl: string } } };
}

describe('gateway configuration generator', () => {
  const plan = { model: 'ollama/qwen3:32b', port: 19789, agent: 'deskfolk', profile: 'deskfolk', ollamaUrl: 'http://127.0.0.1:11434', timeoutSeconds: 300, pruneAfter: '7d' };

  it('produces a loopback-only, tool-less, single-model configuration with no secret in it', () => {
    const patch = buildGatewayPatch(plan) as unknown as GatewayPatchShape;
    expect(patch.gateway.bind).toBe('loopback');
    expect(patch.gateway.auth).toMatchObject({ mode: 'token', token: '${OPENCLAW_GATEWAY_TOKEN}' });
    expect(patch.gateway.http.endpoints.responses.enabled).toBe(true);
    expect(patch.gateway.http.endpoints.chatCompletions.enabled).toBe(false);
    expect(patch.agents.defaults.model).toEqual({ primary: 'ollama/qwen3:32b', fallbacks: [] });
    expect(patch.agents.entries.deskfolk?.tools).toEqual({ profile: 'minimal', deny: ['*'] });
    expect(patch.tools.deny).toEqual(['*']);
    expect(patch.tools.exec.security).toBe('deny');
    expect(patch.cron.enabled).toBe(false);
    expect(patch.plugins.slots.memory).toBe('none');
    expect(patch.channels).toBeUndefined();
    expect(patch.agents.defaults.heartbeat).toBeUndefined();
    expect(patch.agents.list).toBeUndefined();
    expect(patch.models.providers.ollama.baseUrl).toBe('http://127.0.0.1:11434');
  });

  it('writes a patch and review notes, applies nothing, and refuses to overwrite', () => {
    const out = join(tempDir(), 'deskfolk.patch.json');
    const result = runGatewayCli(['--model', 'PROVIDER/MODEL', '--port', '19789', '--out', out]);
    expect(result.code).toBe(0);
    expect(result.stdout.join(' ')).toMatch(/Nothing was applied/);
    expect(result.stdout.join(' ')).toMatch(/placeholder/);
    const patch = JSON.parse(readFileSync(out, 'utf8')) as GatewayPatchShape;
    expect(patch.gateway.port).toBe(19789);
    const review = readFileSync(`${out}.review.md`, 'utf8');
    expect(review).toMatch(/has \*\*not\*\* been run against a gateway/);
    expect(review).toMatch(/config patch --file .* --dry-run/);
    expect(review).toMatch(/Schema check: not performed/);
    expect(runGatewayCli(['--model', 'a/b', '--out', out]).code).toBe(1);
  });

  it('validates its inputs', () => {
    const out = join(tempDir(), 'x.json');
    expect(runGatewayCli(['--model', 'no-slash', '--out', out]).code).toBe(2);
    expect(runGatewayCli(['--model', 'a/b', '--port', '18800', '--out', out]).stderr.join(' ')).toMatch(/120 away/);
    expect(runGatewayCli(['--model', 'a/b', '--profile', 'Gateway', '--out', out]).code).toBe(2);
    expect(runGatewayCli(['--model', 'ollama/x', '--ollama-url', 'http://127.0.0.1:11434/v1', '--out', out]).stderr.join(' ')).toMatch(/without \/v1/);
    expect(existsSync(out)).toBe(false);
  });

  it('checks every key against a supplied OpenClaw schema', () => {
    const patch = buildGatewayPatch({ ...plan, ollamaUrl: null });
    const paths = leafPaths(patch);
    expect(paths).toContain('gateway.auth.rateLimit.exemptLoopback');

    // A schema that knows everything except one key.
    const permissive = { type: 'object', additionalProperties: true };
    expect(unknownPaths(patch, permissive)).toEqual([]);
    const strict = {
      properties: {
        gateway: { additionalProperties: true },
        agents: { additionalProperties: true },
        tools: { properties: { profile: {}, deny: {}, elevated: { additionalProperties: true }, exec: { additionalProperties: true }, fs: { additionalProperties: true }, sessions: { additionalProperties: true } } },
        skills: { additionalProperties: true },
        plugins: { additionalProperties: true },
        cron: { additionalProperties: true },
        hooks: { additionalProperties: true },
        discovery: { additionalProperties: true },
        update: { additionalProperties: true },
        session: { additionalProperties: true },
      },
    };
    expect(unknownPaths(patch, strict)).toEqual(['tools.agentToAgent.enabled']);

    const dir = tempDir();
    writeFileSync(join(dir, 'schema.json'), JSON.stringify(strict));
    const result = runGatewayCli(['--model', 'a/b', '--schema', join(dir, 'schema.json'), '--out', join(dir, 'p.json')]);
    expect(result.code).toBe(1);
    expect(result.stderr.join(' ')).toMatch(/tools\.agentToAgent\.enabled/);
    expect(readFileSync(join(dir, 'p.json.review.md'), 'utf8')).toMatch(/Schema check: FAILED/);
  });
});
