import { createSocket, type Socket as UdpSocket } from 'node:dgram'
import { execFile } from 'node:child_process'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { homedir, hostname, networkInterfaces, userInfo } from 'node:os'
import { dirname, extname, isAbsolute, join, normalize, resolve } from 'node:path'
import { WebSocket, WebSocketServer } from 'ws'
import { PROTOCOL_VERSION, RPC_ERROR, coreUrl, type CoreEndpoint } from '@antumi/protocol'
import type { BackendAccess } from '../shared/backend-location'
import {
  buildLanInviteLink,
  LanCollabJoinRequest,
  LanCollabStatus,
  LanCollabUpdate,
  LanFocusTarget,
  parseLanInviteLink,
  type LanCollabAccess,
  type LanCollaborator,
  type LanCollabJoinResult,
  type LanDiscoveredPeer,
  type LanFirewallResult,
  type LanProjectScope,
  type LanRecentHost
} from '../shared/lan-collab'
import { LAN_PROJECT_FORBIDDEN_MSG, LanProjectScopeFilter } from './lan-project-scope'

type PersistedLanConfig = {
  enabled: boolean
  port: number
  pin: string
  access: LanCollabAccess
  tagSenderName: boolean
  preferredIp: string | null
  roomName: string
  projectScope: LanProjectScope
  allowedProjects: string[]
}

type PersistedSessionRecord = {
  id: string
  token: string
  name: string
  ip: string
  connectedAt: number
}

type CollaboratorSession = PersistedSessionRecord & {
  sockets: Set<WebSocket>
}

type DiscoveryBeacon = {
  type: 'starisland-lan-v1'
  hostId: string
  hostName: string
  port: number
  access: LanCollabAccess
  collaboratorCount: number
}

const DEFAULT_PORT = 18800
const DISCOVERY_PORT = 18801
const DISCOVERY_INTERVAL_MS = 3000
const DISCOVERY_STALE_MS = 12_000
const WS_HEARTBEAT_MS = 15_000
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_RECENT_HOSTS = 6
const COOKIE_NAME = 'antumi_lan_token'

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf'
}

function defaultRoomName(): string {
  try {
    const user = userInfo().username?.trim()
    if (user) return `${user} 的工作台`.slice(0, 32)
  } catch {}
  try {
    const host = hostname().trim()
    if (host) return host.slice(0, 32)
  } catch {}
  return 'Starisland 主机'
}

// Read-only RPC method matcher when the host sets LAN access to `readonly`.
function isReadOnlyRpcMethod(method: string): boolean {
  if (method === 'system.hello' || method === 'system.awakeStatus' || method === 'environment.check') return true
  if (
    method.endsWith('.list') ||
    method.endsWith('.listAll') ||
    method.endsWith('.get') ||
    method.endsWith('.read') ||
    method.endsWith('.readText') ||
    method.endsWith('.status') ||
    method.endsWith('.diff') ||
    method.endsWith('.changes') ||
    method.endsWith('.history') ||
    method.endsWith('.detail') ||
    method.endsWith('.compare') ||
    method.endsWith('.containing') ||
    method.endsWith('.outgoing') ||
    method.endsWith('.branches') ||
    method.endsWith('.branchOptions') ||
    method.endsWith('.configuration') ||
    method.endsWith('.chatCatalog') ||
    method.endsWith('.chatCatalogProblem') ||
    method.endsWith('.chatCommands') ||
    method.endsWith('.mentionTargets') ||
    method.endsWith('.searchFiles') ||
    method.endsWith('.search') ||
    method.endsWith('.chatItems') ||
    method.endsWith('.messages') ||
    method.endsWith('.stages') ||
    method.endsWith('.posts') ||
    method.endsWith('.targets') ||
    method.endsWith('.available') ||
    method.endsWith('.scope') ||
    method.endsWith('.runs') ||
    method.endsWith('.activeRuns') ||
    method.endsWith('.roster') ||
    method.endsWith('.resolve') ||
    method.includes('.watch') ||
    method.includes('.unwatch')
  ) {
    return true
  }
  return false
}

// Safely attach `[CollaboratorName]` without shifting character offsets when inline `references` exist.
function annotateSenderFrame(rawFrame: string, collaboratorName: string): string {
  try {
    const parsed = JSON.parse(rawFrame) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || typeof parsed.method !== 'string') return rawFrame
    const method = parsed.method
    const params = parsed.params as Record<string, unknown> | undefined
    if (!params || typeof params !== 'object') return rawFrame

    const tag = `[${collaboratorName}]`
    if (method === 'conversations.send' || method === 'conversations.continue') {
      if (typeof params.text === 'string' && params.text.trim() && !params.text.includes(tag)) {
        const hasRefs = Array.isArray(params.references) && params.references.length > 0
        params.text = hasRefs ? `${params.text}\n\n— 协作者：${collaboratorName}` : `${tag} ${params.text}`
        return JSON.stringify(parsed)
      }
    } else if (method === 'discussions.post' || method === 'discussions.newTopic') {
      if (typeof params.text === 'string' && params.text.trim() && !params.text.includes(tag)) {
        params.text = `${tag} ${params.text}`
        return JSON.stringify(parsed)
      }
      if (typeof params.message === 'string' && params.message.trim() && !params.message.includes(tag)) {
        params.message = `${tag} ${params.message}`
        return JSON.stringify(parsed)
      }
    }
  } catch {
    // Pass unparseable frames unchanged; core will validate.
  }
  return rawFrame
}

function generatePin(): string {
  return String(randomInt(100000, 999999))
}

function computeBroadcastAddress(ip: string, netmask: string): string | null {
  const ipParts = ip.split('.').map(Number)
  const maskParts = netmask.split('.').map(Number)
  if (ipParts.length !== 4 || maskParts.length !== 4) return null
  if (ipParts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  if (maskParts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
  const bcast = ipParts.map((octet, idx) => (octet | (~maskParts[idx]! & 255)) & 255)
  return bcast.join('.')
}

function listPrivateIpv4(preferredIp?: string | null): string[] {
  const nets = networkInterfaces()
  const lan192: string[] = []
  const lanOther: string[] = []
  const virtuals: string[] = []
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue
    const lower = name.toLowerCase()
    const isVirtual = /tun|tap|utun|wintun|vpn|clash|mihomo|sing-box|zod|proxy|wsl|vethernet|docker|vmware|vbox|hyper-v|loopback|tailscale|zerotier|meta|flclash/i.test(lower)
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue
      const ip = addr.address
      if (ip.startsWith('169.254.') || ip.startsWith('198.18.') || ip.startsWith('198.19.')) continue
      if (isVirtual || /^172\.(?:1[6-9]|2\d|3[01])\.\d+\.1$/.test(ip) || ip.startsWith('192.168.56.')) {
        virtuals.push(ip)
      } else if (ip.startsWith('192.168.')) {
        lan192.push(ip)
      } else {
        lanOther.push(ip)
      }
    }
  }
  const ordered = [...new Set([...lan192, ...lanOther, ...virtuals])]
  if (preferredIp && ordered.includes(preferredIp)) {
    return [preferredIp, ...ordered.filter((ip) => ip !== preferredIp)]
  }
  return ordered
}

function listBroadcastTargets(): string[] {
  const targets = new Set<string>(['255.255.255.255'])
  const nets = networkInterfaces()
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue
    const lower = name.toLowerCase()
    if (/tun|tap|utun|wintun|vpn|clash|mihomo|sing-box|wsl|vethernet|docker|vmware|vbox|hyper-v|loopback/i.test(lower)) continue
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue
      if (addr.address.startsWith('169.254.') || addr.address.startsWith('198.18.')) continue
      const bcast = computeBroadcastAddress(addr.address, addr.netmask)
      if (bcast) targets.add(bcast)
    }
  }
  return [...targets]
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) {
      try {
        out[k] = decodeURIComponent(v)
      } catch {
        out[k] = v
      }
    }
  }
  return out
}

function safeEqualText(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

function clientIp(req: IncomingMessage): string {
  const raw = req.socket.remoteAddress ?? ''
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw
}

function formatConnectError(hostPort: string, err: unknown): string {
  const port = hostPort.split(':')[1] || String(DEFAULT_PORT)
  const msg = err instanceof Error ? err.message : String(err)
  const causeCode = (err as { cause?: { code?: string }; code?: string })?.cause?.code ?? (err as { code?: string })?.code ?? ''
  if (err instanceof Error && err.name === 'AbortError') {
    return `连接 ${hostPort} 超时（8 秒无响应）：通常是主机 Windows 防火墙拦截了端口 ${port}，请在主机协作设置里点「一键放行防火墙」，或确认双方在同一局域网。`
  }
  if (causeCode === 'ECONNREFUSED' || /ECONNREFUSED/i.test(msg)) {
    return `目标主机已可达，但端口 ${port} 未开启协作服务：请确认主机已开启「局域网协作」开关且端口号一致。`
  }
  if (causeCode === 'EHOSTUNREACH' || causeCode === 'ENETUNREACH' || /EHOSTUNREACH|ENETUNREACH/i.test(msg)) {
    return `无法路由到 ${hostPort}：请确认双方连在同一个 Wi-Fi/局域网，且主机没有选错虚拟网卡 IP。`
  }
  return `无法连接到主机 ${hostPort}（请确认同局域网、已开启协作并放行防火墙）：${msg}`
}

export async function allowWindowsLanFirewall(port: number): Promise<LanFirewallResult> {
  if (process.platform !== 'win32') {
    return { ok: true, message: '当前系统无需配置 Windows 防火墙规则' }
  }
  const safePort = Math.max(1024, Math.min(65535, Math.floor(port)))
  const psCmd = [
    `$script = @'`,
    `netsh advfirewall firewall delete rule name="Starisland LAN Collab" >$null 2>&1`,
    `netsh advfirewall firewall delete rule name="Starisland LAN Discovery" >$null 2>&1`,
    `netsh advfirewall firewall add rule name="Starisland LAN Collab" dir=in action=allow protocol=TCP localport=${safePort} profile=any`,
    `netsh advfirewall firewall add rule name="Starisland LAN Discovery" dir=in action=allow protocol=UDP localport=${DISCOVERY_PORT} profile=any`,
    `'@`,
    `$p = Start-Process -FilePath "powershell.exe" -ArgumentList @("-NoProfile","-ExecutionPolicy","Bypass","-Command",$script) -Verb RunAs -PassThru -Wait`,
    `exit $p.ExitCode`
  ].join('\n')

  return new Promise<LanFirewallResult>((resolveResult) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', psCmd], { timeout: 60_000 }, (err) => {
      if (err) {
        const msg = err.message || String(err)
        if (/canceled|cancelled|1223|取消/i.test(msg)) {
          resolveResult({ ok: false, error: '已取消管理员授权，防火墙规则未修改' })
          return
        }
        resolveResult({ ok: false, error: `放行防火墙失败：${msg}` })
        return
      }
      resolveResult({ ok: true, message: `已放行端口 TCP ${safePort} 与局域网发现 UDP ${DISCOVERY_PORT}` })
    })
  })
}

function renderLoginHtml(roomName: string): string {
  const safeTitle = roomName.replace(/[<>&"]/g, (ch) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch] ?? ch))
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle} · Starisland 协作接入</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f7f7f6; --card: #ffffff; --fg: #141413; --muted: #6b6a65;
      --border: #e3e2dd; --inp: #f2f1ed; --btn: #141413; --btn-fg: #ffffff; --err: #c93b3b;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0f1012; --card: #17181c; --fg: #f2f3f5; --muted: #8b8f98;
        --border: #282b32; --inp: #111216; --btn: #f2f3f5; --btn-fg: #0f1012; --err: #f87171;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px;
      background: var(--bg); color: var(--fg);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    .card {
      width: min(380px, 100%); background: var(--card); border: 1px solid var(--border);
      border-radius: 14px; padding: 28px 24px; box-shadow: 0 18px 48px rgba(0,0,0,0.12);
    }
    h1 { margin: 0 0 6px; font-size: 18px; font-weight: 600; letter-spacing: -0.01em; }
    p { margin: 0 0 20px; font-size: 13px; color: var(--muted); line-height: 1.5; }
    label { display: block; font-size: 12px; font-weight: 500; color: var(--muted); margin: 0 0 6px; }
    input {
      width: 100%; background: var(--inp); color: var(--fg); border: 1px solid var(--border);
      border-radius: 8px; padding: 9px 12px; font-size: 14px; outline: none; margin-bottom: 14px;
    }
    input:focus { border-color: var(--fg); }
    button {
      width: 100%; background: var(--btn); color: var(--btn-fg); border: none;
      border-radius: 8px; padding: 10px 14px; font-size: 13.5px; font-weight: 600; cursor: pointer;
    }
    button:disabled { opacity: 0.5; cursor: default; }
    .err { color: var(--err); font-size: 12.5px; margin-bottom: 12px; min-height: 18px; }
  </style>
</head>
<body>
  <form class="card" id="loginForm">
    <h1>加入「${safeTitle}」</h1>
    <p>输入你的昵称和协作口令，即可进入实时同步的 Starisland 工作台。</p>
    <label for="nameInp">你的昵称</label>
    <input id="nameInp" name="name" type="text" maxlength="24" placeholder="例如：策划-阿明" required autocomplete="nickname" />
    <label for="pinInp">协作口令（PIN）</label>
    <input id="pinInp" name="pin" type="password" maxlength="32" placeholder="主机显示的协作口令" required autocomplete="current-password" />
    <div class="err" id="errBox"></div>
    <button type="submit" id="submitBtn">连接并进入</button>
  </form>
  <script>
    const savedName = localStorage.getItem('antumi_lan_name') || '';
    if (savedName) document.getElementById('nameInp').value = savedName;
    const qs = new URLSearchParams(location.search);
    const invitePin = qs.get('invite') || qs.get('pin') || '';
    if (invitePin) document.getElementById('pinInp').value = invitePin;
    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('errBox');
      const btn = document.getElementById('submitBtn');
      const name = document.getElementById('nameInp').value.trim();
      const pin = document.getElementById('pinInp').value.trim();
      if (!name || !pin) return;
      btn.disabled = true;
      errBox.textContent = '';
      try {
        const res = await fetch('/lan-api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, pin })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          errBox.textContent = data.error || '口令错误或连接被拒绝';
          btn.disabled = false;
          return;
        }
        localStorage.setItem('antumi_lan_name', name);
        location.replace('/');
      } catch (err) {
        errBox.textContent = '无法连接主机：' + (err.message || err);
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`
}

function renderLanBridgeScript(protocolVersion: number, appVersion: string): string {
  return `(function () {
  if (window.antumi) return;
  const listeners = new Set();
  let es = null;
  function ensureSse() {
    if (es) return;
    es = new EventSource('/lan-events');
    es.addEventListener('status', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        listeners.forEach((fn) => { try { fn(data); } catch {} });
      } catch {}
    });
    es.onerror = () => {};
  }
  window.antumi = {
    platform: 'web',
    desktopPetSupported: false,
    onFullScreenChange: () => () => {},
    appVersion: async () => ${JSON.stringify(appVersion)},
    getCoreEndpoint: async () => {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      return {
        port: Number(location.port) || 80,
        token: 'lan-session',
        pid: 0,
        protocolVersion: ${protocolVersion},
        wsUrl: proto + '//' + location.host + '/lan-rpc'
      };
    },
    backendAccess: async () => ({
      where: { kind: 'ssh', host: location.host },
      filesHere: false
    }),
    pickFolder: async () => null,
    setTheme: async () => {},
    setLanguage: async () => {},
    lanCollabStatus: async () => {
      const r = await fetch('/lan-api/status', { cache: 'no-store' });
      if (r.status === 401) { location.reload(); return null; }
      return r.ok ? r.json() : null;
    },
    lanCollabLogout: async () => {
      await fetch('/lan-api/logout', { method: 'POST' }).catch(() => {});
      location.reload();
    },
    onLanCollabChanged: (fn) => {
      listeners.add(fn);
      ensureSse();
      return () => { listeners.delete(fn); };
    }
  };
})();\n`
}

/**
 * Lightweight UDP LAN discovery service (port 18801).
 * Broadcasts host availability (WITHOUT PIN) and discovers nearby Starisland hosts.
 */
export class LanDiscovery {
  private readonly hostId = randomBytes(8).toString('hex')
  private socket: UdpSocket | null = null
  private beaconTimer: ReturnType<typeof setInterval> | null = null
  private pruneTimer: ReturnType<typeof setInterval> | null = null
  private readonly peers = new Map<string, LanDiscoveredPeer>()
  private readonly listeners = new Set<() => void>()
  private beaconSource: (() => Omit<DiscoveryBeacon, 'type' | 'hostId'> | null) | null = null

  start(getBeacon: () => Omit<DiscoveryBeacon, 'type' | 'hostId'> | null): void {
    this.beaconSource = getBeacon
    if (this.socket) return
    const sock = createSocket({ type: 'udp4', reuseAddr: true })
    sock.on('error', () => {
      // Discovery is best-effort; never crash the app on UDP errors.
    })
    sock.on('message', (msg, rinfo) => {
      if (!rinfo.address) return
      try {
        const data = JSON.parse(msg.toString('utf8')) as Partial<DiscoveryBeacon>
        if (data?.type !== 'starisland-lan-v1') return
        if (!data.hostId || data.hostId === this.hostId) return
        if (typeof data.port !== 'number' || data.port < 1024 || data.port > 65535) return
        const ip = rinfo.address.startsWith('::ffff:') ? rinfo.address.slice(7) : rinfo.address
        const prev = this.peers.get(data.hostId)
        const next: LanDiscoveredPeer = {
          hostId: data.hostId,
          hostName: (typeof data.hostName === 'string' && data.hostName.trim() ? data.hostName.trim() : ip).slice(0, 32),
          ip,
          port: data.port,
          collaboratorCount: typeof data.collaboratorCount === 'number' && data.collaboratorCount >= 0 ? data.collaboratorCount : 0,
          access: data.access === 'readonly' ? 'readonly' : 'collaborate',
          lastSeenAt: Date.now()
        }
        this.peers.set(data.hostId, next)
        const changed = !prev || prev.ip !== next.ip || prev.port !== next.port || prev.hostName !== next.hostName || prev.collaboratorCount !== next.collaboratorCount || prev.access !== next.access
        if (changed) this.notify()
      } catch {
        // Ignore malformed datagrams.
      }
    })
    sock.bind(DISCOVERY_PORT, '0.0.0.0', () => {
      try {
        sock.setBroadcast(true)
      } catch {}
      this.sendBeacon()
    })
    this.socket = sock

    this.beaconTimer = setInterval(() => this.sendBeacon(), DISCOVERY_INTERVAL_MS)
    this.beaconTimer.unref?.()
    this.pruneTimer = setInterval(() => this.pruneStale(), 4000)
    this.pruneTimer.unref?.()
  }

  stop(): void {
    if (this.beaconTimer) {
      clearInterval(this.beaconTimer)
      this.beaconTimer = null
    }
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer)
      this.pruneTimer = null
    }
    if (this.socket) {
      try {
        this.socket.close()
      } catch {}
      this.socket = null
    }
    this.peers.clear()
  }

  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  listPeers(): LanDiscoveredPeer[] {
    const now = Date.now()
    const live: LanDiscoveredPeer[] = []
    for (const [id, peer] of this.peers.entries()) {
      if (now - peer.lastSeenAt > DISCOVERY_STALE_MS) {
        this.peers.delete(id)
        continue
      }
      live.push(peer)
    }
    live.sort((a, b) => b.collaboratorCount - a.collaboratorCount || a.hostName.localeCompare(b.hostName))
    return live
  }

  sendBeacon(): void {
    const sock = this.socket
    if (!sock || !this.beaconSource) return
    const payload = this.beaconSource()
    if (!payload) return
    const frame = Buffer.from(JSON.stringify({
      type: 'starisland-lan-v1',
      hostId: this.hostId,
      ...payload
    } satisfies DiscoveryBeacon))
    for (const target of listBroadcastTargets()) {
      try {
        sock.send(frame, 0, frame.length, DISCOVERY_PORT, target)
      } catch {}
    }
  }

  private pruneStale(): void {
    const now = Date.now()
    let removed = false
    for (const [id, peer] of this.peers.entries()) {
      if (now - peer.lastSeenAt > DISCOVERY_STALE_MS) {
        this.peers.delete(id)
        removed = true
      }
    }
    if (removed) this.notify()
  }

  private notify(): void {
    for (const fn of this.listeners) {
      try {
        fn()
      } catch {}
    }
  }
}

export class LanCollabHost {
  private config: PersistedLanConfig = {
    enabled: true,
    port: DEFAULT_PORT,
    pin: generatePin(),
    access: 'collaborate',
    tagSenderName: true,
    preferredIp: null,
    roomName: defaultRoomName(),
    projectScope: 'selected',
    allowedProjects: []
  }
  private server: Server | null = null
  private wss: WebSocketServer | null = null
  private state: 'off' | 'running' | 'failed' = 'off'
  private lastError: string | null = null
  private hostFocus: LanFocusTarget | null = null
  private readonly sessions = new Map<string, CollaboratorSession>()
  private readonly sseClients = new Map<ServerResponse, CollaboratorSession>()
  private readonly failedAttempts = new Map<string, { count: number; resetAt: number }>()
  private readonly statusListeners = new Set<(status: LanCollabStatus) => void>()
  private readonly sessionsFile: string
  private readonly scopeFilter: LanProjectScopeFilter
  private scopePrimed = false
  private scopePriming: Promise<void> | null = null

  constructor(
    private readonly options: {
      configFile: string
      rendererDir: string
      appVersion: string
      getCoreEndpoint: () => Promise<CoreEndpoint | null>
    }
  ) {
    this.sessionsFile = join(dirname(options.configFile), 'lan-sessions.json')
    const antumiHome = process.env.ANTUMI_HOME?.trim() || join(homedir(), '.antumi')
    this.scopeFilter = new LanProjectScopeFilter(join(antumiHome, 'sessions'))
  }

  onStatusChanged(listener: (status: LanCollabStatus) => void): () => void {
    this.statusListeners.add(listener)
    return () => this.statusListeners.delete(listener)
  }

  async init(): Promise<void> {
    await this.loadConfig()
    this.scopeFilter.configure(this.config.projectScope, this.config.allowedProjects)
    this.scopePrimed = false
    await this.loadSessions()
    if (this.config.enabled) {
      await this.startServer()
    }
  }

  discoveryBeacon(): Omit<DiscoveryBeacon, 'type' | 'hostId'> | null {
    if (!this.config.enabled || this.state !== 'running') return null
    let activeCount = 0
    for (const s of this.sessions.values()) {
      if (s.sockets.size > 0) activeCount += 1
    }
    return {
      hostName: this.config.roomName,
      port: this.config.port,
      access: this.config.access,
      collaboratorCount: activeCount
    }
  }

  setFocus(raw: unknown): void {
    const next = raw === null ? null : LanFocusTarget.safeParse(raw)
    if (next !== null && !next.success) return
    const value = next === null ? null : next.data
    if (
      this.hostFocus?.kind === value?.kind &&
      this.hostFocus?.id === value?.id &&
      this.hostFocus?.title === value?.title
    ) {
      return
    }
    this.hostFocus = value
    this.broadcastStatus()
  }

  port(): number {
    return this.config.port
  }

  status(
    selfRole: 'host' | 'collaborator' = 'host',
    selfName = '主机',
    savedNickname = '',
    discoveredPeers: LanDiscoveredPeer[] = [],
    recentHosts: LanRecentHost[] = [],
    disconnectReason: string | null = null
  ): LanCollabStatus {
    const ips = listPrivateIpv4(this.config.preferredIp)
    const urls = this.state === 'running' ? ips.map((ip) => `http://${ip}:${this.config.port}`) : []
    const inviteLinks = selfRole === 'host' && this.state === 'running'
      ? urls.map((u) => buildLanInviteLink(u, this.config.pin))
      : []
    const collaborators: LanCollaborator[] = []
    for (const s of this.sessions.values()) {
      collaborators.push({
        id: s.id,
        name: s.name,
        ip: s.ip,
        access: this.config.access,
        connectedAt: s.connectedAt,
        activeConnections: s.sockets.size
      })
    }
    collaborators.sort((a, b) => b.activeConnections - a.activeConnections || b.connectedAt - a.connectedAt)
    const isCollab = selfRole === 'collaborator'
    return {
      enabled: this.config.enabled,
      state: this.config.enabled ? this.state : 'off',
      port: this.config.port,
      pin: this.config.pin,
      access: this.config.access,
      tagSenderName: this.config.tagSenderName,
      error: this.lastError,
      urls,
      inviteLinks,
      collaborators,
      selfRole,
      selfName,
      remoteHost: null,
      savedNickname,
      hostName: this.config.roomName,
      preferredIp: this.config.preferredIp,
      projectScope: this.config.projectScope,
      allowedProjects: isCollab ? [] : this.scopeFilter.allowedProjects(),
      allowedProjectNames: this.scopeFilter.allowedProjectNames(),
      hostFocus: isCollab ? this.scopeFilter.filterHostFocus(this.hostFocus) : this.hostFocus,
      discoveredPeers,
      recentHosts,
      connectionState: 'connected',
      disconnectReason
    }
  }

  async update(raw: unknown): Promise<LanCollabStatus> {
    const parsed = LanCollabUpdate.safeParse(raw)
    if (!parsed.success) return this.status()
    const patch = parsed.data
    const prevEnabled = this.config.enabled
    const prevPort = this.config.port
    const prevPin = this.config.pin
    const prevScope = this.config.projectScope
    const prevProjectsKey = this.config.allowedProjects.join('\0')

    if (patch.enabled !== undefined) this.config.enabled = patch.enabled
    if (patch.port !== undefined) this.config.port = patch.port
    if (patch.access !== undefined) this.config.access = patch.access
    if (patch.tagSenderName !== undefined) this.config.tagSenderName = patch.tagSenderName
    if (patch.preferredIp !== undefined) this.config.preferredIp = patch.preferredIp || null
    if (patch.roomName !== undefined && patch.roomName.trim()) this.config.roomName = patch.roomName.trim().slice(0, 32)
    if (patch.projectScope !== undefined) this.config.projectScope = patch.projectScope
    if (patch.allowedProjects !== undefined) {
      this.scopeFilter.configure(this.config.projectScope, patch.allowedProjects)
      this.config.allowedProjects = this.scopeFilter.allowedProjects()
    } else if (patch.projectScope !== undefined) {
      this.scopeFilter.configure(this.config.projectScope, this.config.allowedProjects)
    }
    if (patch.regeneratePin) this.config.pin = generatePin()
    else if (patch.pin !== undefined && patch.pin.trim().length >= 4) this.config.pin = patch.pin.trim()

    await this.saveConfig()

    const scopeChanged = this.config.projectScope !== prevScope || this.config.allowedProjects.join('\0') !== prevProjectsKey
    if (scopeChanged) {
      this.scopePrimed = false
      if (this.scopeFilter.isScoped()) {
        await this.primeScopeIndex()
      }
      // Bounce collaborator RPC sockets so their UI immediately re-fetches only the newly allowed projects without re-entering PIN.
      this.reconnectAllCollaboratorSockets('scope-changed')
    }

    if (this.config.pin !== prevPin) {
      this.disconnectAllSessions('pin-changed')
      await this.saveSessions()
    }

    if (!this.config.enabled) {
      if (prevEnabled || this.server) {
        await this.stopServer()
      }
    } else if (!prevEnabled || this.config.port !== prevPort || this.state !== 'running') {
      await this.stopServer()
      await this.startServer()
    }

    this.broadcastStatus()
    return this.status()
  }

  kickCollaborator(id: string): LanCollabStatus {
    let changed = false
    for (const [token, sess] of this.sessions.entries()) {
      if (sess.id === id) {
        for (const ws of sess.sockets) {
          try {
            ws.close(4003, 'removed by host')
          } catch {}
        }
        this.sessions.delete(token)
        changed = true
      }
    }
    if (changed) void this.saveSessions()
    this.broadcastStatus()
    return this.status()
  }

  async stop(): Promise<void> {
    await this.stopServer(false)
  }

  private async loadConfig(): Promise<void> {
    try {
      if (!existsSync(this.options.configFile)) {
        await this.saveConfig()
        return
      }
      const raw = JSON.parse((await readFile(this.options.configFile, 'utf8')).replace(/^\uFEFF/, '')) as Partial<PersistedLanConfig>
      if (typeof raw.enabled === 'boolean') this.config.enabled = raw.enabled
      if (typeof raw.port === 'number' && raw.port >= 1024 && raw.port <= 65535) this.config.port = raw.port
      if (typeof raw.pin === 'string' && raw.pin.length >= 4) this.config.pin = raw.pin
      if (raw.access === 'collaborate' || raw.access === 'readonly') this.config.access = raw.access
      if (typeof raw.tagSenderName === 'boolean') this.config.tagSenderName = raw.tagSenderName
      if (typeof raw.preferredIp === 'string' || raw.preferredIp === null) this.config.preferredIp = raw.preferredIp
      if (typeof raw.roomName === 'string' && raw.roomName.trim()) this.config.roomName = raw.roomName.trim().slice(0, 32)
      if (raw.projectScope === 'selected' || raw.projectScope === 'all') this.config.projectScope = raw.projectScope
      if (Array.isArray(raw.allowedProjects)) {
        this.config.allowedProjects = raw.allowedProjects.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      }
    } catch {
      // Keep safe defaults on corrupt file.
    }
  }

  private async saveConfig(): Promise<void> {
    try {
      await mkdir(dirname(this.options.configFile), { recursive: true })
      await writeFile(this.options.configFile, JSON.stringify(this.config, null, 2), { encoding: 'utf8', mode: 0o600 })
    } catch (err) {
      console.error('[starisland-lan] failed to persist config', err)
    }
  }

  private async loadSessions(): Promise<void> {
    try {
      if (!existsSync(this.sessionsFile)) return
      const raw = JSON.parse(await readFile(this.sessionsFile, 'utf8')) as { pin?: string; sessions?: PersistedSessionRecord[] }
      if (!raw || raw.pin !== this.config.pin || !Array.isArray(raw.sessions)) return
      const cutoff = Date.now() - SESSION_TTL_MS
      for (const rec of raw.sessions) {
        if (!rec?.token || !rec.id || !rec.name || typeof rec.connectedAt !== 'number' || rec.connectedAt < cutoff) continue
        this.sessions.set(rec.token, {
          id: rec.id,
          token: rec.token,
          name: rec.name.slice(0, 24),
          ip: rec.ip || '',
          connectedAt: rec.connectedAt,
          sockets: new Set()
        })
      }
    } catch {
      // Ignore corrupt session cache.
    }
  }

  private async saveSessions(): Promise<void> {
    try {
      const cutoff = Date.now() - SESSION_TTL_MS
      const list: PersistedSessionRecord[] = []
      for (const s of this.sessions.values()) {
        if (s.connectedAt < cutoff) continue
        list.push({ id: s.id, token: s.token, name: s.name, ip: s.ip, connectedAt: s.connectedAt })
      }
      await mkdir(dirname(this.sessionsFile), { recursive: true })
      await writeFile(this.sessionsFile, JSON.stringify({ pin: this.config.pin, sessions: list }, null, 2), { encoding: 'utf8', mode: 0o600 })
    } catch {}
  }

  private disconnectAllSessions(reason: string): void {
    for (const sess of this.sessions.values()) {
      for (const ws of sess.sockets) {
        try {
          ws.close(4001, reason)
        } catch {}
      }
    }
    this.sessions.clear()
  }

  private reconnectAllCollaboratorSockets(reason: string): void {
    for (const sess of this.sessions.values()) {
      for (const ws of sess.sockets) {
        try {
          ws.close(4002, reason)
        } catch {}
      }
    }
  }

  private async primeScopeIndex(): Promise<void> {
    if (!this.scopeFilter.isScoped()) {
      this.scopePrimed = true
      return
    }
    if (this.scopePriming) return this.scopePriming
    const work = (async () => {
      const endpoint = await this.options.getCoreEndpoint().catch(() => null)
      if (!endpoint) return
      await new Promise<void>((resolveDone) => {
        const ws = new WebSocket(coreUrl(endpoint), { maxPayload: 8 * 1024 * 1024 })
        const queries: Array<{ id: number; method: string; params: Record<string, unknown> }> = [
          { id: 1, method: 'conversations.list', params: { includeArchived: true } },
          { id: 2, method: 'discussions.list', params: {} },
          { id: 3, method: 'tasks.list', params: {} },
          { id: 4, method: 'worktrees.list', params: {} },
          { id: 5, method: 'terminals.list', params: {} }
        ]
        const remaining = new Map(queries.map((q) => [q.id, q.method]))
        let finished = false
        const finish = () => {
          if (finished) return
          finished = true
          clearTimeout(timer)
          try { ws.close() } catch {}
          resolveDone()
        }
        const timer = setTimeout(finish, 2500)
        ws.on('open', () => {
          for (const q of queries) {
            ws.send(JSON.stringify({ jsonrpc: '2.0', id: q.id, method: q.method, params: q.params }))
          }
        })
        ws.on('message', (raw) => {
          try {
            const msg = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')) as { id?: number; result?: unknown }
            if (typeof msg.id === 'number' && remaining.has(msg.id)) {
              const method = remaining.get(msg.id)!
              remaining.delete(msg.id)
              if (msg.result !== undefined) {
                this.scopeFilter.filterResponse(method, msg.result)
              }
              if (remaining.size === 0) {
                this.scopePrimed = true
                finish()
              }
            }
          } catch {}
        })
        ws.on('error', finish)
        ws.on('close', finish)
      })
    })().finally(() => {
      this.scopePriming = null
    })
    this.scopePriming = work
    return work
  }

  private broadcastStatus(): void {
    const hostStatus = this.status('host', '主机')
    this.statusListeners.forEach((fn) => {
      try {
        fn(hostStatus)
      } catch {}
    })
    for (const [res, collab] of this.sseClients.entries()) {
      try {
        const snap = { ...this.status('collaborator', collab.name), pin: '******' }
        res.write(`event: status\ndata: ${JSON.stringify(snap)}\n\n`)
      } catch {
        this.sseClients.delete(res)
      }
    }
  }

  private sessionFromRequest(req: IncomingMessage): CollaboratorSession | null {
    const cookies = parseCookies(req.headers.cookie)
    let tok = cookies[COOKIE_NAME] ?? ''
    if (!tok && req.url) {
      try {
        tok = new URL(req.url, 'http://localhost').searchParams.get('lan_token') ?? ''
      } catch {}
    }
    return tok ? (this.sessions.get(tok) ?? null) : null
  }

  private checkRateLimit(ip: string): boolean {
    const now = Date.now()
    const rec = this.failedAttempts.get(ip)
    if (!rec || now > rec.resetAt) return true
    return rec.count < 10
  }

  private recordFailure(ip: string): void {
    const now = Date.now()
    const rec = this.failedAttempts.get(ip)
    if (!rec || now > rec.resetAt) {
      this.failedAttempts.set(ip, { count: 1, resetAt: now + 60_000 })
    } else {
      rec.count += 1
    }
  }

  private async startServer(): Promise<void> {
    const server = createServer((req, res) => {
      void this.handleHttp(req, res).catch((err) => {
        console.error('[starisland-lan] HTTP error', err)
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: 'internal error' }))
        }
      })
    })
    const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 })

    server.on('upgrade', (req, socket, head) => {
      const urlPath = (req.url ?? '/').split('?')[0]
      if (urlPath !== '/lan-rpc') {
        socket.destroy()
        return
      }
      const collab = this.sessionFromRequest(req)
      if (!collab || !this.config.enabled) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
        socket.destroy()
        return
      }
      wss.handleUpgrade(req, socket, head, (clientWs) => {
        void this.bridgeWebSocket(clientWs, collab)
      })
    })

    await new Promise<void>((resolveStart) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        this.state = 'failed'
        this.lastError = err.code === 'EADDRINUSE' ? `端口 ${this.config.port} 已被占用` : err.message
        this.server = null
        this.wss = null
        resolveStart()
      })
      server.listen(this.config.port, '0.0.0.0', () => {
        this.server = server
        this.wss = wss
        this.state = 'running'
        this.lastError = null
        resolveStart()
      })
    })
  }

  private async stopServer(clearSessions = false): Promise<void> {
    if (clearSessions) {
      this.disconnectAllSessions('server-stopped')
    } else {
      // Keep persisted sessions so teammates auto-reconnect seamlessly after host restart!
      for (const sess of this.sessions.values()) {
        for (const ws of sess.sockets) {
          try {
            ws.close(1012, 'host restarting')
          } catch {}
        }
        sess.sockets.clear()
      }
    }
    for (const res of this.sseClients.keys()) {
      try {
        res.end()
      } catch {}
    }
    this.sseClients.clear()
    const wss = this.wss
    const srv = this.server
    this.wss = null
    this.server = null
    this.state = 'off'
    if (wss) {
      await new Promise<void>((r) => wss.close(() => r()))
    }
    if (srv) {
      await new Promise<void>((r) => srv.close(() => r()))
    }
  }

  private async bridgeWebSocket(clientWs: WebSocket, collab: CollaboratorSession): Promise<void> {
    // Attach message/close listeners synchronously before any await so frames sent immediately
    // after the WebSocket handshake are never dropped while core endpoint or scope index initializes.
    const earlyFrames: string[] = []
    let readyHandler: ((text: string) => void) | null = null
    let clientClosed = false
    let alive = true

    clientWs.on('pong', () => {
      alive = true
    })
    clientWs.on('message', (data) => {
      alive = true
      const text = typeof data === 'string' ? data : data.toString('utf8')
      if (readyHandler) {
        readyHandler(text)
      } else if (earlyFrames.length < 64) {
        earlyFrames.push(text)
      }
    })
    clientWs.on('close', () => {
      clientClosed = true
    })

    const endpoint = await this.options.getCoreEndpoint()
    if (!endpoint || clientClosed || clientWs.readyState !== WebSocket.OPEN) {
      if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
        clientWs.close(1013, 'core starting')
      }
      return
    }

    if (this.scopeFilter.isScoped() && !this.scopePrimed) {
      await this.primeScopeIndex()
    }
    if (clientClosed || clientWs.readyState !== WebSocket.OPEN) return

    const upstream = new WebSocket(coreUrl(endpoint), { maxPayload: 8 * 1024 * 1024 })
    const queuedToCore: string[] = []
    const pendingMethods = new Map<number | string, string>()
    let upstreamOpen = false

    collab.sockets.add(clientWs)
    this.broadcastStatus()

    const heartbeat = setInterval(() => {
      if (clientWs.readyState !== WebSocket.OPEN) return
      if (!alive) {
        try {
          clientWs.terminate()
        } catch {}
        return
      }
      alive = false
      try {
        clientWs.ping()
      } catch {}
    }, WS_HEARTBEAT_MS)
    heartbeat.unref?.()

    const cleanup = () => {
      clearInterval(heartbeat)
      if (collab.sockets.delete(clientWs)) {
        this.broadcastStatus()
      }
      if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
        try {
          upstream.close()
        } catch {}
      }
      if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
        try {
          clientWs.close()
        } catch {}
      }
    }

    upstream.on('open', () => {
      upstreamOpen = true
      while (queuedToCore.length > 0 && upstream.readyState === WebSocket.OPEN) {
        const frame = queuedToCore.shift()!
        upstream.send(frame)
      }
    })

    upstream.on('message', (data) => {
      if (clientWs.readyState !== WebSocket.OPEN) return
      const text = typeof data === 'string' ? data : data.toString('utf8')
      if (!this.scopeFilter.isScoped()) {
        clientWs.send(text)
        return
      }
      try {
        const msg = JSON.parse(text) as { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: unknown }
        if (msg && msg.id !== undefined && pendingMethods.has(msg.id)) {
          const method = pendingMethods.get(msg.id)!
          pendingMethods.delete(msg.id)
          if (msg.error === undefined && msg.result !== undefined) {
            const filtered = this.scopeFilter.filterResponse(method, msg.result)
            if (filtered.forbidden) {
              clientWs.send(JSON.stringify({
                jsonrpc: '2.0',
                id: msg.id,
                error: {
                  code: RPC_ERROR.rejected,
                  message: LAN_PROJECT_FORBIDDEN_MSG,
                  data: { reason: 'lan-project-forbidden' }
                }
              }))
              return
            }
            clientWs.send(JSON.stringify({ ...msg, result: filtered.result }))
            return
          }
          clientWs.send(text)
          return
        }
        if (msg && typeof msg.method === 'string' && msg.id === undefined) {
          if (!this.scopeFilter.shouldForwardEvent(msg.method, msg.params)) return
        }
      } catch {
        // Non-JSON frame: forward unchanged
      }
      clientWs.send(text)
    })

    upstream.on('close', () => cleanup())
    upstream.on('error', () => cleanup())

    readyHandler = (text: string) => {
      let parsed: { id?: number | string; method?: string; params?: unknown } | null = null
      try {
        parsed = JSON.parse(text) as { id?: number | string; method?: string; params?: unknown }
      } catch {}

      if (parsed && typeof parsed.method === 'string') {
        if (this.config.access === 'readonly' && !isReadOnlyRpcMethod(parsed.method)) {
          const errFrame = JSON.stringify({
            jsonrpc: '2.0',
            id: parsed.id ?? null,
            error: {
              code: RPC_ERROR.rejected,
              message: '主机已将局域网协作设为「仅查看」模式，如需发消息或修改任务请让主机切换为「完全协同」。',
              data: { reason: 'lan-readonly' }
            }
          })
          if (clientWs.readyState === WebSocket.OPEN) clientWs.send(errFrame)
          return
        }
        if (this.scopeFilter.isScoped()) {
          const denied = this.scopeFilter.checkRequest(parsed.method, parsed.params)
          if (denied) {
            const errFrame = JSON.stringify({
              jsonrpc: '2.0',
              id: parsed.id ?? null,
              error: {
                code: RPC_ERROR.rejected,
                message: denied,
                data: { reason: 'lan-project-forbidden' }
              }
            })
            if (clientWs.readyState === WebSocket.OPEN) clientWs.send(errFrame)
            return
          }
        }
        if (parsed.id !== undefined) {
          pendingMethods.set(parsed.id, parsed.method)
        }
      }

      const outgoing = this.config.tagSenderName ? annotateSenderFrame(text, collab.name) : text
      if (upstreamOpen && upstream.readyState === WebSocket.OPEN) {
        upstream.send(outgoing)
      } else if (queuedToCore.length < 64) {
        queuedToCore.push(outgoing)
      }
    }

    while (earlyFrames.length > 0) {
      readyHandler(earlyFrames.shift()!)
    }

    clientWs.on('close', () => cleanup())
    clientWs.on('error', () => cleanup())
  }

  private async readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of req) {
      const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += b.length
      if (total > 64 * 1024) throw new Error('payload too large')
      chunks.push(b)
    }
    if (!chunks.length) return {}
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
  }

  private sendJson(res: ServerResponse, status: number, payload: unknown, extraHeaders?: Record<string, string>): void {
    const body = JSON.stringify(payload)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    })
    res.end(body)
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const urlObj = new URL(req.url ?? '/', 'http://localhost')
    const pathname = urlObj.pathname

    if (pathname === '/lan-api/login' && req.method === 'POST') {
      const ip = clientIp(req)
      if (!this.checkRateLimit(ip)) {
        this.sendJson(res, 429, { error: '尝试次数过多，请 1 分钟后再试' })
        return
      }
      const body = await this.readJsonBody(req).catch((): Record<string, unknown> => ({}))
      const name = String(body.name ?? '').trim().slice(0, 24)
      const pin = String(body.pin ?? '').trim()
      if (!name) {
        this.sendJson(res, 400, { error: '请填写你的协作昵称' })
        return
      }
      if (!pin || !safeEqualText(pin, this.config.pin)) {
        this.recordFailure(ip)
        this.sendJson(res, 401, { error: '协作口令（PIN）不正确' })
        return
      }
      // Deduplicate stale idle session from same IP + same nickname so online list stays clean.
      for (const [oldTok, oldSess] of this.sessions.entries()) {
        if (oldSess.ip === ip && oldSess.name === name && oldSess.sockets.size === 0) {
          this.sessions.delete(oldTok)
        }
      }
      const token = randomBytes(24).toString('hex')
      const session: CollaboratorSession = {
        id: randomBytes(8).toString('hex'),
        token,
        name,
        ip,
        connectedAt: Date.now(),
        sockets: new Set()
      }
      this.sessions.set(token, session)
      void this.saveSessions()
      this.broadcastStatus()
      this.sendJson(
        res,
        200,
        { ok: true, id: session.id, name: session.name, token, hostName: this.config.roomName },
        {
          'Set-Cookie': `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`
        }
      )
      return
    }

    const collab = this.sessionFromRequest(req)

    if (pathname === '/lan-api/logout' && req.method === 'POST') {
      if (collab) {
        for (const ws of collab.sockets) {
          try {
            ws.close(4000, 'logout')
          } catch {}
        }
        this.sessions.delete(collab.token)
        void this.saveSessions()
        this.broadcastStatus()
      }
      this.sendJson(
        res,
        200,
        { ok: true },
        { 'Set-Cookie': `${COOKIE_NAME}=; Path=/; HttpOnly; Max-Age=0` }
      )
      return
    }

    if (pathname === '/lan-api/status' && req.method === 'GET') {
      if (!collab) {
        this.sendJson(res, 401, { error: 'unauthorized' })
        return
      }
      const st = this.status('collaborator', collab.name)
      this.sendJson(res, 200, { ...st, pin: '******' })
      return
    }

    if (pathname === '/lan-events' && req.method === 'GET') {
      if (!collab) {
        res.writeHead(401)
        res.end()
        return
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store',
        Connection: 'keep-alive'
      })
      const snap = { ...this.status('collaborator', collab.name), pin: '******' }
      res.write(`event: status\ndata: ${JSON.stringify(snap)}\n\n`)
      this.sseClients.set(res, collab)
      req.on('close', () => {
        this.sseClients.delete(res)
      })
      return
    }

    if (pathname === '/lan-file' && req.method === 'GET') {
      if (!collab) {
        res.writeHead(401)
        res.end('Unauthorized')
        return
      }
      const rawPath = urlObj.searchParams.get('path')?.trim() ?? ''
      const normalizedPath = process.platform === 'win32' && /^\/[a-zA-Z]:\//.test(rawPath) ? rawPath.slice(1) : rawPath
      if (!normalizedPath || !isAbsolute(normalizedPath)) {
        res.writeHead(400)
        res.end('Invalid path')
        return
      }
      try {
        const real = await realpath(normalizedPath)
        if (this.scopeFilter.isScoped()) {
          if (!this.scopePrimed) await this.primeScopeIndex()
          if (!this.scopeFilter.isPathAllowed(real)) {
            res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
            res.end(LAN_PROJECT_FORBIDDEN_MSG)
            return
          }
        }
        const info = await stat(real)
        if (!info.isFile() || info.size > 32 * 1024 * 1024) {
          res.writeHead(404)
          res.end('Not Found')
          return
        }
        const ext = extname(real).toLowerCase()
        const mime = MIME_BY_EXT[ext] ?? (ext === '.htm' || ext === '.xhtml' ? 'text/html; charset=utf-8' : ext === '.avif' ? 'image/avif' : ext === '.bmp' ? 'image/bmp' : 'application/octet-stream')
        const bytes = await readFile(real)
        res.writeHead(200, {
          'Content-Type': mime,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        })
        res.end(bytes)
      } catch {
        res.writeHead(404)
        res.end('Not Found')
      }
      return
    }

    if (pathname === '/lan-bridge.js' && req.method === 'GET') {
      if (!collab) {
        res.writeHead(401)
        res.end()
        return
      }
      const js = renderLanBridgeScript(PROTOCOL_VERSION, this.options.appVersion)
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-store'
      })
      res.end(js)
      return
    }

    if (!collab) {
      if (pathname === '/' || pathname === '/index.html') {
        const html = renderLoginHtml(this.config.roomName)
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(html)
        return
      }
      res.writeHead(401)
      res.end('Unauthorized')
      return
    }

    const rootDir = resolve(this.options.rendererDir)
    const relReq = pathname === '/' ? 'index.html' : normalize(pathname).replace(/^[/\\]+/, '')
    const fullPath = resolve(rootDir, relReq)
    if (!fullPath.startsWith(rootDir) || !existsSync(fullPath)) {
      res.writeHead(404)
      res.end('Not Found')
      return
    }

    const ext = extname(fullPath).toLowerCase()
    const mime = MIME_BY_EXT[ext] ?? 'application/octet-stream'
    const data = await readFile(fullPath)

    if (relReq === 'index.html') {
      let html = data.toString('utf8')
      if (!html.includes('/lan-bridge.js')) {
        html = html.replace('<head>', '<head>\n  <script src="/lan-bridge.js"></script>')
      }
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' })
      res.end(html)
      return
    }

    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': ext === '.js' || ext === '.css' || ext === '.woff2' ? 'public, max-age=3600' : 'no-store'
    })
    res.end(data)
  }
}

type RemoteConnection = {
  hostPort: string
  hostName: string
  httpOrigin: string
  wsOrigin: string
  port: number
  pin: string
  token: string
  name: string
  connectionState: 'connected' | 'reconnecting' | 'disconnected'
  lastStatus: LanCollabStatus | null
}

type PersistedClientState = {
  nickname?: string
  recentHosts?: LanRecentHost[]
}

function defaultSystemNickname(): string {
  try {
    return (userInfo().username || '协作者').slice(0, 24)
  } catch {
    return '协作者'
  }
}

export class LanCollabRemoteClient {
  private active: RemoteConnection | null = null
  private pollTimer: ReturnType<typeof setInterval> | null = null
  private savedNickname = defaultSystemNickname()
  private recentHosts: LanRecentHost[] = []
  private lastDisconnectReason: string | null = null
  private readonly listeners = new Set<(status: LanCollabStatus | null) => void>()

  constructor(
    private readonly options: {
      clientFile: string
      onWorkspaceSwitched: () => void
    }
  ) {}

  async init(): Promise<void> {
    try {
      if (existsSync(this.options.clientFile)) {
        const raw = JSON.parse(await readFile(this.options.clientFile, 'utf8')) as PersistedClientState
        if (typeof raw.nickname === 'string' && raw.nickname.trim()) {
          this.savedNickname = raw.nickname.trim().slice(0, 24)
        }
        if (Array.isArray(raw.recentHosts)) {
          this.recentHosts = raw.recentHosts
            .filter((each): each is LanRecentHost => Boolean(each?.hostPort && each?.pin))
            .slice(0, MAX_RECENT_HOSTS)
        }
      }
    } catch {
      // keep defaults
    }
  }

  nickname(): string {
    return this.savedNickname
  }

  recent(): LanRecentHost[] {
    return [...this.recentHosts]
  }

  disconnectReason(): string | null {
    return this.lastDisconnectReason
  }

  isActive(): boolean {
    return this.active !== null
  }

  async fetchRemoteFile(filePath: string): Promise<{ bytes: Buffer; contentType: string } | null> {
    const cur = this.active
    if (!cur) return null
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10_000)
    try {
      const res = await fetch(
        `${cur.httpOrigin}/lan-file?path=${encodeURIComponent(filePath)}&lan_token=${encodeURIComponent(cur.token)}`,
        { cache: 'no-store', signal: controller.signal }
      )
      if (!res.ok) return null
      const buf = Buffer.from(await res.arrayBuffer())
      return { bytes: buf, contentType: res.headers.get('content-type') || 'application/octet-stream' }
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  onStatusChanged(listener: (status: LanCollabStatus | null) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  coreEndpoint(): CoreEndpoint | null {
    if (!this.active) return null
    return {
      port: this.active.port,
      token: 'lan-session',
      pid: 0,
      protocolVersion: PROTOCOL_VERSION,
      wsUrl: `${this.active.wsOrigin}/lan-rpc?lan_token=${encodeURIComponent(this.active.token)}`
    }
  }

  backendAccess(): BackendAccess | null {
    if (!this.active) return null
    return {
      where: { kind: 'ssh', host: this.active.hostPort },
      filesHere: false
    }
  }

  status(discoveredPeers: LanDiscoveredPeer[] = []): LanCollabStatus | null {
    if (!this.active) return null
    const base = this.active.lastStatus
    if (base) {
      return {
        ...base,
        selfRole: 'collaborator',
        selfName: this.active.name,
        remoteHost: this.active.hostPort,
        hostName: base.hostName || this.active.hostName,
        savedNickname: this.savedNickname,
        discoveredPeers,
        recentHosts: this.recent(),
        connectionState: this.active.connectionState,
        disconnectReason: null
      }
    }
    return {
      enabled: true,
      state: 'running',
      port: this.active.port,
      pin: '******',
      access: 'collaborate',
      tagSenderName: true,
      error: null,
      urls: [this.active.httpOrigin],
      inviteLinks: [],
      collaborators: [],
      selfRole: 'collaborator',
      selfName: this.active.name,
      remoteHost: this.active.hostPort,
      hostName: this.active.hostName,
      preferredIp: null,
      projectScope: 'selected',
      allowedProjects: [],
      allowedProjectNames: [],
      hostFocus: null,
      savedNickname: this.savedNickname,
      discoveredPeers,
      recentHosts: this.recent(),
      connectionState: this.active.connectionState,
      disconnectReason: null
    }
  }

  async forgetRecent(hostPort: string): Promise<void> {
    this.recentHosts = this.recentHosts.filter((each) => each.hostPort !== hostPort)
    await this.saveClientState()
    this.emit(this.status())
  }

  async join(raw: unknown): Promise<LanCollabJoinResult> {
    const parsedReq = LanCollabJoinRequest.safeParse(raw)
    if (!parsedReq.success) {
      return { ok: false, error: '请填写有效的房间地址并输入你的协作昵称' }
    }
    const { invite, name } = parsedReq.data
    const link = parseLanInviteLink(invite)
    if (!link) {
      return { ok: false, error: '无法识别该地址，请直接点选在线主机或粘贴如 starisland://join?host=...&pin=... 的链接' }
    }
    // Auto-fill saved PIN if user is reconnecting to a known host without typing PIN again.
    const savedHost = this.recentHosts.find((each) => each.hostPort === link.hostPort)
    const pin = (parsedReq.data.pin?.trim() || link.pin || savedHost?.pin || '').trim()
    if (!pin) {
      return { ok: false, error: '请输入该主机的协作口令（PIN）' }
    }

    try {
      const loginData = await this.loginRequest(link.httpOrigin, name, pin, 8000)
      if (!loginData.ok) {
        return { ok: false, error: loginData.error }
      }

      if (this.active) {
        await this.logoutRemoteQuietly(this.active)
      }
      this.stopPolling()
      this.lastDisconnectReason = null

      const resolvedHostName = loginData.hostName || parsedReq.data.hostName?.trim() || savedHost?.hostName || link.hostPort.split(':')[0] || link.hostPort
      this.savedNickname = name
      this.recordRecentHost({
        hostPort: link.hostPort,
        hostName: resolvedHostName,
        pin,
        lastConnectedAt: Date.now()
      })
      await this.saveClientState()

      const portNum = Number(link.hostPort.split(':')[1]) || DEFAULT_PORT
      this.active = {
        hostPort: link.hostPort,
        hostName: resolvedHostName,
        httpOrigin: link.httpOrigin,
        wsOrigin: link.wsOrigin,
        port: portNum,
        pin,
        token: loginData.token,
        name,
        connectionState: 'connected',
        lastStatus: null
      }

      await this.pollOnce()
      this.pollTimer = setInterval(() => {
        void this.pollOnce()
      }, 4000)
      this.pollTimer.unref?.()

      this.options.onWorkspaceSwitched()
      return { ok: true, host: link.hostPort, name }
    } catch (err) {
      return { ok: false, error: formatConnectError(link.hostPort, err) }
    }
  }

  async leave(reason: string | null = null): Promise<void> {
    const prev = this.active
    this.active = null
    this.lastDisconnectReason = reason
    this.stopPolling()
    if (prev) {
      await this.logoutRemoteQuietly(prev)
      this.emit(null)
      this.options.onWorkspaceSwitched()
    }
  }

  stop(): void {
    this.stopPolling()
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
  }

  private async loginRequest(
    httpOrigin: string,
    name: string,
    pin: string,
    timeoutMs: number
  ): Promise<{ ok: true; token: string; hostName: string } | { ok: false; error: string }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetch(`${httpOrigin}/lan-api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, pin }),
        signal: controller.signal
      })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      if (!res.ok || typeof data.token !== 'string' || !data.token) {
        return {
          ok: false,
          error: typeof data.error === 'string' && data.error ? data.error : `连接被拒绝 (HTTP ${res.status})`
        }
      }
      const hostName = typeof data.hostName === 'string' ? data.hostName.trim() : ''
      return { ok: true, token: data.token, hostName }
    } finally {
      clearTimeout(timer)
    }
  }

  private async pollOnce(): Promise<void> {
    const cur = this.active
    if (!cur) return
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 3500)
    try {
      const res = await fetch(`${cur.httpOrigin}/lan-api/status?lan_token=${encodeURIComponent(cur.token)}`, {
        cache: 'no-store',
        signal: controller.signal
      })
      if (res.status === 401) {
        // Host may have restarted and cleared memory sessions: silently re-authenticate with saved PIN first!
        try {
          const renewed = await this.loginRequest(cur.httpOrigin, cur.name, cur.pin, 5000)
          if (renewed.ok && this.active === cur) {
            cur.token = renewed.token
            cur.connectionState = 'connected'
            if (renewed.hostName) cur.hostName = renewed.hostName
            this.emit(this.status())
            this.options.onWorkspaceSwitched()
            return
          }
        } catch {
          // Network hiccup during renewal; stay in reconnecting state instead of kicking user out!
          if (this.active === cur && cur.connectionState !== 'reconnecting') {
            cur.connectionState = 'reconnecting'
            this.emit(this.status())
          }
          return
        }
        // PIN truly changed or host kicked this collaborator -> return to local workspace with clear reason.
        if (this.active === cur) {
          this.active = null
          this.lastDisconnectReason = '主机已更换协作口令或已将你移出，已自动返回本地工作台'
          this.stopPolling()
          this.emit(null)
          this.options.onWorkspaceSwitched()
        }
        return
      }
      if (!res.ok) {
        if (this.active === cur && cur.connectionState !== 'reconnecting') {
          cur.connectionState = 'reconnecting'
          this.emit(this.status())
        }
        return
      }
      const json = await res.json().catch(() => null)
      const parsed = LanCollabStatus.safeParse(json)
      if (parsed.success && this.active === cur) {
        cur.connectionState = 'connected'
        if (parsed.data.hostName) cur.hostName = parsed.data.hostName
        cur.lastStatus = parsed.data
        this.emit(this.status())
      }
    } catch {
      // Transient host restart or Wi-Fi hiccup: show gentle reconnecting banner instead of kicking out.
      if (this.active === cur && cur.connectionState !== 'reconnecting') {
        cur.connectionState = 'reconnecting'
        this.emit(this.status())
      }
    } finally {
      clearTimeout(timer)
    }
  }

  private recordRecentHost(entry: LanRecentHost): void {
    this.recentHosts = [
      entry,
      ...this.recentHosts.filter((each) => each.hostPort !== entry.hostPort)
    ].slice(0, MAX_RECENT_HOSTS)
  }

  private emit(status: LanCollabStatus | null): void {
    for (const fn of this.listeners) {
      try {
        fn(status)
      } catch {}
    }
  }

  private async logoutRemoteQuietly(conn: RemoteConnection): Promise<void> {
    try {
      await fetch(`${conn.httpOrigin}/lan-api/logout?lan_token=${encodeURIComponent(conn.token)}`, {
        method: 'POST'
      })
    } catch {}
  }

  private async saveClientState(): Promise<void> {
    try {
      await mkdir(dirname(this.options.clientFile), { recursive: true })
      const payload: PersistedClientState = {
        nickname: this.savedNickname,
        recentHosts: this.recentHosts
      }
      await writeFile(this.options.clientFile, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 })
    } catch {}
  }
}
