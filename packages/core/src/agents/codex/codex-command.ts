import { existsSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RESERVED_MCP_SERVER_NAME } from '@antumi/protocol'
import type { AgentCommand, AgentMcpServer } from '../../agent-command'
import { startNote } from '../../agent-prompt'
import type { AgentLaunch } from '../agent-adapter'
import { codexProviderLaunch } from './codex-provider'
import { lockedCodexCommand } from './codex-lockdown'

let cachedCodexBinary: { value: string; expiresAt: number } | null = null

// On Windows, OpenAI Codex Desktop auto-updates a newer native codex.exe under
// %LOCALAPPDATA%\OpenAI\Codex\bin\<hash>\codex.exe while global npm `codex` often lags behind.
// Prefer the newest desktop-managed binary when present so latest models (e.g. gpt-6.3-astra) stay available.
export function resolveCodexBinary(): string {
  if (process.env.VITEST || process.env.NODE_ENV === 'test' || process.platform !== 'win32') return 'codex'
  const now = Date.now()
  if (cachedCodexBinary && now < cachedCodexBinary.expiresAt) return cachedCodexBinary.value
  let picked = 'codex'
  try {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    const binRoot = path.join(localAppData, 'OpenAI', 'Codex', 'bin')
    if (existsSync(binRoot)) {
      let newestMtime = -1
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
    }
  } catch {
    picked = 'codex'
  }
  cachedCodexBinary = { value: picked, expiresAt: now + 60_000 }
  return picked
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
