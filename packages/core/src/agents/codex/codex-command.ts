import { execFile } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { access, constants } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { RESERVED_MCP_SERVER_NAME } from '@antumi/protocol'
import { launchFile, nodeLaunchHost } from '@antumi/protocol/node'
import type { AgentCommand, AgentMcpServer } from '../../agent-command'
import { startNote } from '../../agent-prompt'
import type { AgentDetection, AgentLaunch } from '../agent-adapter'
import { codexProviderLaunch } from './codex-provider'
import { lockedCodexCommand } from './codex-lockdown'

const execFileAsync = promisify(execFile)
const WINDOWS_EXTENSIONS = ['.exe', '.cmd', '.bat', '.ps1']

let cachedCodexBinary: { value: string; expiresAt: number } | null = null

export function findCodexDesktopBinary(platform: NodeJS.Platform = process.platform): string | null {
  if (process.env.VITEST || process.env.NODE_ENV === 'test' || platform !== 'win32') return null
  try {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    const binRoot = path.join(localAppData, 'OpenAI', 'Codex', 'bin')
    if (!existsSync(binRoot)) return null
    let newestMtime = -1
    let picked: string | null = null
    for (const entry of readdirSync(binRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const candidate = path.join(binRoot, entry.name, 'codex.exe')
      if (!existsSync(candidate)) continue
      const mtime = statSync(candidate).mtimeMs
      if (mtime > newestMtime) {
        newestMtime = mtime
        picked = candidate
      }
    }
    return picked
  } catch {
    return null
  }
}

// On Windows, OpenAI Codex Desktop auto-updates a newer native codex.exe under
// %LOCALAPPDATA%\OpenAI\Codex\bin\<hash>\codex.exe while global npm `codex` often lags behind or is absent.
// Prefer the newest desktop-managed binary when present so latest models (e.g. gpt-6.3-astra) stay available.
export function resolveCodexBinary(): string {
  if (process.env.VITEST || process.env.NODE_ENV === 'test' || process.platform !== 'win32') return 'codex'
  const now = Date.now()
  if (cachedCodexBinary && now < cachedCodexBinary.expiresAt && (cachedCodexBinary.value === 'codex' || existsSync(cachedCodexBinary.value))) {
    return cachedCodexBinary.value
  }
  const picked = findCodexDesktopBinary('win32') ?? 'codex'
  cachedCodexBinary = { value: picked, expiresAt: now + 60_000 }
  return picked
}

async function findCodexOnPath(pathEnv: string, platform: NodeJS.Platform): Promise<string | null> {
  const names = platform === 'win32' ? WINDOWS_EXTENSIONS.map((ext) => `codex${ext}`) : ['codex']
  for (const dir of pathEnv.split(path.delimiter).filter(Boolean)) {
    for (const file of names) {
      const candidate = path.join(dir, file)
      const ok = await access(candidate, platform === 'win32' ? constants.F_OK : constants.X_OK).then(() => true, () => false)
      if (ok) return candidate
    }
  }
  return null
}

// Environment detection hook: recognize Windows Codex Desktop's auto-updated native binary even when
// global npm `codex` is not on PATH, falling back to PATH discovery on all platforms.
export async function detectCodex(pathEnv: string, platform: NodeJS.Platform): Promise<AgentDetection> {
  const found = findCodexDesktopBinary(platform) ?? await findCodexOnPath(pathEnv, platform)
  if (!found) return { status: 'missing', version: null, path: null, signedIn: null }
  if (platform === 'win32' && /\.ps1$/i.test(found)) {
    return { status: 'unknown', version: null, path: found, signedIn: null, problem: 'probe-failed' }
  }
  try {
    const launch = launchFile(found, ['--version'], process.env, { ...nodeLaunchHost, platform })
    const pending = execFileAsync(launch.file, launch.args, { env: launch.env, timeout: 5_000, windowsHide: true })
    pending.child.stdin?.end()
    const { stdout, stderr } = await pending
    const version = /\d+\.\d+\.\d+/.exec(`${stdout}\n${stderr}`)?.[0] ?? null
    return {
      status: version === null ? 'unknown' : 'ok',
      version,
      path: found,
      signedIn: null,
      ...(version === null ? { problem: 'probe-failed' as const } : {})
    }
  } catch {
    return { status: 'unknown', version: null, path: found, signedIn: null, problem: 'probe-failed' }
  }
}

// The ChatGPT app's own browser, which its unified-computer-use plugin gives every Codex as the
// cua_repl MCP server: beside Starisland's browser tools Codex reached for it first, and its policy,
// kept in that app, refuses a Codex that Starisland runs. A whole entry, disabled, overrides the
// plugin's; enabled=false alone is an incomplete server that Codex refuses to start with, and a
// whole one is harmless where the plugin is not installed.
const HIDDEN_CODEX_BROWSERS: readonly string[] = ['-c', 'mcp_servers.cua_repl={command="/usr/bin/true",enabled=false}']

// Codex's memories off (AgentLaunch.nativeMemory): neither read into the thread nor written from
// it, whatever the user's config.toml turned on. The locked command already has the feature off,
// in a home of its own.
const NO_CODEX_MEMORIES: readonly string[] = ['-c', 'features.memories=false', '-c', 'memories.generate_memories=false', '-c', 'memories.use_memories=false']

const tomlTable = (values: Record<string, string>) => `{${Object.entries(values).map(([key, value]) => `${JSON.stringify(key)}=${JSON.stringify(value)}`).join(',')}}`

// A whole entry, as an inline table: it replaces one of the same name in the user's config.toml
// rather than merging with it. JSON arrays of strings are TOML arrays too.
function codexServer(server: AgentMcpServer): string {
  return server.type === 'stdio'
    ? `{command=${JSON.stringify(server.command)},args=${JSON.stringify(server.args)}${server.env ? `,env=${tomlTable(server.env)}` : ''}}`
    : `{url=${JSON.stringify(server.url)}}`
}

// app-server takes the thread, sandbox and extra roots over the protocol instead; Starisland's MCP
// server goes in as a config override, as does the start note (the user's vault itself is a
// writable root of each turn, see CodexAppServer). A JSON string is a TOML basic string. A skills
// bundle (AgentLaunch.skills) is not given: Codex reads skills from fixed folders only; the places
// to try are skills.config in its config and the cwds of skills/list (CodexAppServer).
export function codexCommand(launch: AgentLaunch): AgentCommand {
  if (launch.lockdown) return lockedCodexCommand(launch, launch.lockdown)
  const { mcp, userMcp = [], knowledgeBase, instructions, todos = true, provider, preferred, account } = launch
  const note = startNote({ knowledgeBase, instructions, todos: Boolean(mcp) && todos, generativeUi: Boolean(mcp) })
  const onProvider = provider ? codexProviderLaunch(provider, preferred?.model) : null
  // A provider is reached with a key, not an account: it takes the place of one.
  const env = onProvider ? onProvider.env : account?.env
  return { command: resolveCodexBinary(), ...(env ? { env } : {}), args: [
    'app-server',
    ...(mcp ? ['-c', `mcp_servers.${RESERVED_MCP_SERVER_NAME}.command=${JSON.stringify(mcp.command)}`, '-c', `mcp_servers.${RESERVED_MCP_SERVER_NAME}.args=${JSON.stringify(mcp.args)}`, ...(mcp.env ? ['-c', `mcp_servers.${RESERVED_MCP_SERVER_NAME}.env=${tomlTable(mcp.env)}`] : []), ...HIDDEN_CODEX_BROWSERS] : []),
    ...userMcp.flatMap((server) => ['-c', `mcp_servers.${server.name}=${codexServer(server)}`]),
    ...(note ? ['-c', `developer_instructions=${JSON.stringify(note)}`] : []),
    ...(launch.nativeMemory === 'off' ? NO_CODEX_MEMORIES : []),
    ...(onProvider?.args ?? [])
  ] }
}
