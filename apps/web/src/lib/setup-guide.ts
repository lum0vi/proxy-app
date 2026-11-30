import { connectionSnippets, exampleKey, sampleRequest } from './setup';
import type { ModelOption, Protocol } from './store';

export type SetupSystem = 'windows' | 'macos' | 'linux';
export type SetupClient = 'codex' | 'claude' | 'opencode' | 'curl' | 'node';

export function acceptsClient(client: SetupClient, protocol: Protocol) {
  if (client === 'codex') return protocol === 'OPENAI';
  if (client === 'claude') return protocol === 'ANTHROPIC';
  if (client === 'opencode') return protocol !== 'IMAGES' && protocol !== 'VIDEOS';
  return true;
}

export function setupOrigin(pageOrigin: string) {
  const url = new URL(pageOrigin);
  // Preview/dev ports should never appear in instructions for the public service.
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ? 'https://ksapi.ru' : url.origin;
}

export const shellName = (system: SetupSystem) => system === 'windows' ? 'PowerShell' : system === 'macos' ? 'Terminal · zsh' : 'Terminal · bash';
export const sdkPackage = (protocol: Protocol) => protocol === 'ANTHROPIC' ? '@anthropic-ai/sdk' : protocol === 'GEMINI' ? '@google/genai' : 'openai';
const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
const psQuote = (value: string) => `'${value.replaceAll("'", "''")}'`;

export function environmentCommand(system: SetupSystem, client: SetupClient) {
  const base = system === 'windows' ? `$env:KSAPI_API_KEY = "${exampleKey}"` : `export KSAPI_API_KEY="${exampleKey}"`;
  return base + (client !== 'claude' ? '' : system === 'windows'
    ? '\n$env:ANTHROPIC_AUTH_TOKEN = $env:KSAPI_API_KEY'
    : '\nexport ANTHROPIC_AUTH_TOKEN="$KSAPI_API_KEY"');
}

export function verifyKeyCommand(origin: string, system: SetupSystem) {
  const url = `${origin.replace(/\/+$/, '')}/v1/models`;
  return system === 'windows'
    ? `curl.exe -i -sS ${psQuote(url)} -H "Authorization: Bearer $env:KSAPI_API_KEY"`
    : `curl -i -sS ${shellQuote(url)} -H "Authorization: Bearer $KSAPI_API_KEY"`;
}

export function curlCommand(origin: string, model: ModelOption, system: SetupSystem) {
  const { url, body, anthropic } = sampleRequest(origin, model);
  const payload = JSON.stringify(body, null, 2);
  const videoHeader = model.protocol === 'VIDEOS' ? '  -H "Idempotency-Key: REPLACE_WITH_A_UNIQUE_REQUEST_ID" ' : '';
  if (system !== 'windows') {
    return `curl -i -N ${shellQuote(url)} \\\n  -H "Authorization: Bearer $KSAPI_API_KEY" \\\n  -H "Content-Type: application/json" \\\n${anthropic ? '  -H "anthropic-version: 2023-06-01" \\\n' : ''}${videoHeader ? videoHeader + '\\\n' : ''}  --data-binary ${shellQuote(payload)}`;
  }
  // Windows PowerShell 5.1 pipes text to native programs using a legacy encoding.
  // Use a UTF-8 file to preserve JSON quotes and non-ASCII text in both PS 5.1/7.
  return `$body = @'\n${payload}\n'@
$requestFile = [System.IO.Path]::GetTempFileName()
try {
  [System.IO.File]::WriteAllText($requestFile, $body, [System.Text.UTF8Encoding]::new($false))
  curl.exe -i -N ${psQuote(url)} \x60
    -H "Authorization: Bearer $env:KSAPI_API_KEY" \x60
    -H "Content-Type: application/json" \x60
${anthropic ? '    -H "anthropic-version: 2023-06-01" \x60\n' : ''}${videoHeader ? '  ' + videoHeader + '\x60\n' : ''}    --data-binary "@$requestFile"
} finally {
  Remove-Item -LiteralPath $requestFile
}`;
}

export function configFile(client: SetupClient, system: SetupSystem) {
  const relative = client === 'codex' ? '.codex/config.toml' : client === 'claude' ? '.claude/settings.json'
    : client === 'opencode' ? '.config/opencode/opencode.json' : '';
  const fileName = relative.split('/').at(-1) || 'index.mjs';
  return { fileName, path: relative ? (system === 'windows' ? '$HOME\\' + relative.replaceAll('/', '\\') : '~/' + relative) : 'index.mjs', relative };
}

export function openConfigCommand(client: SetupClient, system: SetupSystem) {
  const { relative } = configFile(client, system);
  const isConfig = Boolean(relative);
  if (system === 'windows') {
    const file = relative ? `$HOME\\${relative.replaceAll('/', '\\')}` : '.\\index.mjs';
    const directory = relative ? `New-Item -ItemType Directory -Force (Split-Path "${file}") | Out-Null\n` : '';
    return `${directory}${isConfig ? `if (Test-Path "${file}") {
  Copy-Item "${file}" ("${file}.bak." + (Get-Date -Format 'yyyyMMdd-HHmmss'))
}\n` : ''}if (-not (Test-Path "${file}")) { New-Item -ItemType File "${file}" | Out-Null }
notepad.exe "${file}"`;
  }
  const file = relative ? `$HOME/${relative}` : 'index.mjs';
  const directory = relative ? `mkdir -p "$HOME/${relative.slice(0, relative.lastIndexOf('/'))}"\n` : '';
  return `${directory}${isConfig ? `if [ -f "${file}" ]; then
  cp "${file}" "${file}.bak.$(date +%Y%m%d-%H%M%S)"
fi\n` : ''}touch "${file}"
${system === 'macos' ? 'open -e' : 'nano'} "${file}"`;
}

export function installCommand(client: SetupClient, system: SetupSystem) {
  if (client === 'codex') return system === 'windows' ? 'irm https://chatgpt.com/codex/install.ps1 | iex' : 'curl -fsSL https://chatgpt.com/codex/install.sh | sh';
  if (client === 'claude') return system === 'windows' ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash';
  if (client === 'opencode') return system === 'windows'
    ? '$env:Path = "$HOME\\Tools\\OpenCode;$env:Path"'
    : 'curl -fsSL https://opencode.ai/v2/install | bash';
  if (client === 'curl') return system === 'windows' ? 'curl.exe --version' : 'curl --version';
  return `node --version\n${system === 'windows' ? 'npm.cmd' : 'npm'} --version`;
}

export function clientConfig(origin: string, model: ModelOption, client: SetupClient) {
  const snippets = connectionSnippets(origin, model.model, model.protocol, model.mediaOptions);
  return snippets[client];
}

export function nodeProjectCommand(system: SetupSystem, protocol: Protocol) {
  const npm = system === 'windows' ? 'npm.cmd' : 'npm';
  // Work in a new example folder, never replace an existing project's package.json.
  return system === 'windows'
    ? `if (Test-Path ksapi-example) {
  throw 'ksapi-example already exists. Choose a new folder name.'
} else {
  New-Item -ItemType Directory ksapi-example -ErrorAction Stop | Out-Null
  Set-Location ksapi-example -ErrorAction Stop
  ${npm} init -y
  if ($LASTEXITCODE -eq 0) { ${npm} install ${sdkPackage(protocol)} }
}`
    : `mkdir ksapi-example && cd ksapi-example &&
  ${npm} init -y &&
  ${npm} install ${sdkPackage(protocol)}`;
}
