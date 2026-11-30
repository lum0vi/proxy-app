import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { connectionSnippets, sampleRequest } from './setup';
import { acceptsClient, clientConfig, configFile, curlCommand, environmentCommand, nodeProjectCommand, openConfigCommand, setupOrigin, verifyKeyCommand } from './setup-guide';
import type { Protocol } from './store';

const protocols: Protocol[] = ['OPENAI', 'OPENAI_CHAT', 'ANTHROPIC', 'GEMINI', 'IMAGES', 'VIDEOS'];
const origin = 'https://ksapi.example.test';

describe('connection guide commands', () => {
  it('uses the public domain in previews and preserves deployed origins', () => {
    expect(setupOrigin('http://localhost:5180')).toBe('https://ksapi.ru');
    expect(setupOrigin('http://127.0.0.1:8081')).toBe('https://ksapi.ru');
    expect(setupOrigin('http://[::1]:8080')).toBe('https://ksapi.ru');
    expect(setupOrigin(origin)).toBe(origin);
    expect(sampleRequest(origin + '/', { model: 'model', protocol: 'OPENAI' }).url).toBe(origin + '/v1/responses');
  });

  it('does not offer incompatible models to coding clients', () => {
    expect(protocols.filter(protocol => acceptsClient('codex', protocol))).toEqual(['OPENAI']);
    expect(protocols.filter(protocol => acceptsClient('claude', protocol))).toEqual(['ANTHROPIC']);
    expect(protocols.filter(protocol => acceptsClient('opencode', protocol))).toEqual(protocols.slice(0, 4));
    expect(protocols.every(protocol => acceptsClient('node', protocol) && acceptsClient('curl', protocol))).toBe(true);
  });

  it('uses the correct shell, native editor and config path on each OS', () => {
    expect(configFile('codex', 'windows').path).toBe('$HOME\\.codex\\config.toml');
    expect(configFile('claude', 'macos').path).toBe('~/.claude/settings.json');
    expect(configFile('opencode', 'linux').path).toBe('~/.config/opencode/opencode.json');
    expect(openConfigCommand('codex', 'windows')).toContain('notepad.exe');
    expect(openConfigCommand('codex', 'windows')).toContain('Copy-Item');
    expect(openConfigCommand('codex', 'macos')).toContain('open -e');
    expect(openConfigCommand('codex', 'linux')).toContain('nano');
    expect(nodeProjectCommand('windows', 'ANTHROPIC')).toContain('npm.cmd install @anthropic-ai/sdk');
    expect(nodeProjectCommand('linux', 'GEMINI')).toContain('npm install @google/genai');
    expect(environmentCommand('windows', 'claude')).toContain('$env:ANTHROPIC_AUTH_TOKEN = $env:KSAPI_API_KEY');
    expect(environmentCommand('macos', 'claude')).toContain('export ANTHROPIC_AUTH_TOKEN="$KSAPI_API_KEY"');
    expect(verifyKeyCommand(origin, 'windows')).toContain('curl.exe');
    expect(verifyKeyCommand(origin, 'linux')).not.toContain('--data');
  });

  for (const protocol of protocols) {
    it(`preserves JSON and shell quoting for ${protocol} without sending a request`, () => {
      const model = { model: 'test-кириллица\'"$(false)', protocol };
      const script = curlCommand(origin, model, 'linux');
      // A local function captures argv; no curl process or HTTP request is made.
      const capture = `curl() { '${process.execPath}' -e 'console.log(JSON.stringify(process.argv.slice(1)))' -- "$@"; }\n`;
      const result = spawnSync('bash', ['-c', capture + script], {
        encoding: 'utf8', env: { PATH: process.env.PATH, KSAPI_API_KEY: 'pk_live_fixture' },
      });
      expect(result.status, result.stderr).toBe(0);
      const args: string[] = JSON.parse(result.stdout);
      expect(args).toContain('Authorization: Bearer pk_live_fixture');
      expect(args).toContain(sampleRequest(origin, model).url);
      const body = JSON.parse(args[args.indexOf('--data-binary') + 1]!);
      expect(body).toEqual(sampleRequest(origin, model).body);
      if (protocol === 'VIDEOS') expect(args).toContain('Idempotency-Key: REPLACE_WITH_A_UNIQUE_REQUEST_ID');
    });

    it(`keeps Windows ${protocol} JSON UTF-8 and outside native argument quoting`, () => {
      const model = { model: 'test-model', protocol };
      const script = curlCommand(origin, model, 'windows');
      expect(script).toContain('curl.exe');
      expect(script).toContain('[System.Text.UTF8Encoding]::new($false)');
      expect(script).toContain('--data-binary "@$requestFile"');
      expect(script).toContain('finally {\n  Remove-Item -LiteralPath $requestFile');
      expect(script).not.toContain('| curl');
      const body = script.split("$body = @'\n")[1]?.split("\n'@")[0];
      expect(JSON.parse(body!)).toEqual(sampleRequest(origin, model).body);
      expect(script).not.toMatch(/`[ \t]+\n/);
    });

    it(`produces runnable JavaScript syntax for the ${protocol} SDK example`, () => {
      const code = clientConfig(origin, { model: 'selected-model', protocol }, 'node');
      const result = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: code, encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(0);
      expect(code).toContain('console.log(');
      expect(code).toContain('process.env.KSAPI_API_KEY');
    });
  }

  it('downloads secret-free client configs with the selected model and protocol', () => {
    const snippets = connectionSnippets(origin, 'my-claude', 'ANTHROPIC');
    const claude = JSON.parse(snippets.claude);
    expect(claude.env.ANTHROPIC_MODEL).toBe('my-claude');
    expect(claude.env.ANTHROPIC_BASE_URL).toBe(origin);
    expect(claude.env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(claude.env.ANTHROPIC_DEFAULT_HAIKU_MODEL).toBe('my-claude');
    const opencode = JSON.parse(snippets.opencode);
    expect(opencode.providers.ksapi.package).toBe('@opencode/ai/providers/anthropic-compatible');
    expect(opencode.providers.ksapi.env).toEqual(['KSAPI_API_KEY']);
    expect(opencode.providers.ksapi.settings.baseURL).toBe(origin + '/v1');
    expect(snippets.codex).toContain('env_key = "KSAPI_API_KEY"');
    expect(snippets.codex).toContain('requires_openai_auth = false');
    expect(snippets.codex + snippets.claude + snippets.opencode).not.toContain('pk_live_');
  });

  it('keeps shell config preparation syntactically valid without touching files', () => {
    for (const system of ['macos', 'linux'] as const) {
      for (const client of ['codex', 'claude', 'opencode', 'node'] as const) {
        const script = openConfigCommand(client, system);
        const result = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' });
        expect(result.status, result.stderr).toBe(0);
      }
    }
  });
});
