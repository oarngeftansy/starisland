import { z } from 'zod'

export const LanCollabAccess = z.enum(['collaborate', 'readonly'])
export type LanCollabAccess = z.infer<typeof LanCollabAccess>

export const LanProjectScope = z.enum(['selected', 'all'])
export type LanProjectScope = z.infer<typeof LanProjectScope>

export const LanFocusTarget = z.object({
  kind: z.enum(['task', 'conversation', 'discussion']),
  id: z.string(),
  title: z.string().max(120)
})
export type LanFocusTarget = z.infer<typeof LanFocusTarget>

export const LanCollaborator = z.object({
  id: z.string(),
  name: z.string(),
  ip: z.string(),
  access: LanCollabAccess,
  connectedAt: z.number(),
  activeConnections: z.number().int().nonnegative()
})
export type LanCollaborator = z.infer<typeof LanCollaborator>

export const LanDiscoveredPeer = z.object({
  hostId: z.string(),
  hostName: z.string(),
  ip: z.string(),
  port: z.number().int(),
  collaboratorCount: z.number().int().nonnegative(),
  access: LanCollabAccess,
  lastSeenAt: z.number()
})
export type LanDiscoveredPeer = z.infer<typeof LanDiscoveredPeer>

export const LanRecentHost = z.object({
  hostPort: z.string(),
  hostName: z.string(),
  pin: z.string(),
  lastConnectedAt: z.number()
})
export type LanRecentHost = z.infer<typeof LanRecentHost>

export const LanCollabUpdate = z.object({
  enabled: z.boolean().optional(),
  port: z.number().int().min(1024).max(65535).optional(),
  pin: z.string().min(4).max(32).optional(),
  access: LanCollabAccess.optional(),
  tagSenderName: z.boolean().optional(),
  regeneratePin: z.boolean().optional(),
  preferredIp: z.string().nullable().optional(),
  roomName: z.string().trim().min(1).max(32).optional(),
  projectScope: LanProjectScope.optional(),
  allowedProjects: z.array(z.string().trim().min(1).max(4096)).max(100).optional()
})
export type LanCollabUpdate = z.infer<typeof LanCollabUpdate>

export const LanCollabJoinRequest = z.object({
  invite: z.string().trim().min(1).max(1000),
  name: z.string().trim().min(1).max(24),
  pin: z.string().trim().max(32).optional(),
  hostName: z.string().trim().max(32).optional()
})
export type LanCollabJoinRequest = z.infer<typeof LanCollabJoinRequest>

export const LanCollabJoinResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), host: z.string(), name: z.string() }),
  z.object({ ok: z.literal(false), error: z.string() })
])
export type LanCollabJoinResult = z.infer<typeof LanCollabJoinResult>

export const LanFirewallResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), message: z.string() }),
  z.object({ ok: z.literal(false), error: z.string() })
])
export type LanFirewallResult = z.infer<typeof LanFirewallResult>

export const LanCollabStatus = z.object({
  enabled: z.boolean(),
  state: z.enum(['off', 'running', 'failed']),
  port: z.number().int(),
  pin: z.string(),
  access: LanCollabAccess,
  tagSenderName: z.boolean(),
  error: z.string().nullable(),
  urls: z.array(z.string()),
  inviteLinks: z.array(z.string()).default([]),
  collaborators: z.array(LanCollaborator),
  selfRole: z.enum(['host', 'collaborator']),
  selfName: z.string(),
  remoteHost: z.string().nullable().default(null),
  savedNickname: z.string().default(''),
  hostName: z.string().default(''),
  preferredIp: z.string().nullable().default(null),
  projectScope: LanProjectScope.default('selected'),
  allowedProjects: z.array(z.string()).default([]),
  allowedProjectNames: z.array(z.string()).default([]),
  hostFocus: LanFocusTarget.nullable().default(null),
  discoveredPeers: z.array(LanDiscoveredPeer).default([]),
  recentHosts: z.array(LanRecentHost).default([]),
  connectionState: z.enum(['connected', 'reconnecting', 'disconnected']).default('connected'),
  disconnectReason: z.string().nullable().default(null)
})
export type LanCollabStatus = z.infer<typeof LanCollabStatus>

export type ParsedLanInvite = {
  hostPort: string
  httpOrigin: string
  wsOrigin: string
  pin: string | null
}

/**
 * Parses any Starisland collaboration invite string:
 * - starisland://join?host=192.168.50.67:18800&pin=123456
 * - starisland://192.168.50.67:18800?pin=123456
 * - http://192.168.50.67:18800/?invite=123456
 * - Full copied chat snippet containing a URL + PIN
 * - Bare 192.168.50.67:18800
 */
export function parseLanInviteLink(rawInput: string): ParsedLanInvite | null {
  const text = rawInput.trim()
  if (!text) return null

  const inlinePinMatch = /(?:口令|PIN|pin|invite|密码)\s*[:：=]\s*([A-Za-z0-9_-]{4,32})/i.exec(text)
  const fallbackPin = inlinePinMatch?.[1] ?? null

  const customMatch = /(?:starisland|antumi-collab):\/\/([^\s"'<>]+)/i.exec(text)
  if (customMatch) {
    try {
      const parsed = new URL(`http://${customMatch[1]}`)
      const hostParam = parsed.searchParams.get('host')?.trim()
      const hostPort = (hostParam && /^[A-Za-z0-9.-]+(?::\d{2,5})?$/.test(hostParam))
        ? (hostParam.includes(':') ? hostParam : `${hostParam}:18800`)
        : (parsed.host && parsed.hostname !== 'join' ? (parsed.port ? parsed.host : `${parsed.hostname}:18800`) : '')
      if (hostPort) {
        const pin = parsed.searchParams.get('pin')?.trim() || parsed.searchParams.get('invite')?.trim() || fallbackPin
        return {
          hostPort,
          httpOrigin: `http://${hostPort}`,
          wsOrigin: `ws://${hostPort}`,
          pin: pin || null
        }
      }
    } catch {
      // fall through
    }
  }

  const httpMatch = /(https?:\/\/[^\s"'<>）)]+)/i.exec(text)
  if (httpMatch?.[1]) {
    try {
      const u = new URL(httpMatch[1])
      const secure = u.protocol === 'https:'
      const hostPort = u.host
      const pin = u.searchParams.get('invite')?.trim() || u.searchParams.get('pin')?.trim() || fallbackPin
      return {
        hostPort,
        httpOrigin: `${secure ? 'https' : 'http'}://${hostPort}`,
        wsOrigin: `${secure ? 'wss' : 'ws'}://${hostPort}`,
        pin: pin || null
      }
    } catch {
      // fall through
    }
  }

  const bareMatch = /\b((?:\d{1,3}\.){3}\d{1,3}|localhost|[a-zA-Z0-9.-]+)(?::(\d{2,5}))?\b/.exec(text)
  const bareHost = bareMatch?.[1]
  if (bareHost && (bareMatch[2] || /^\d+\.\d+\.\d+\.\d+$/.test(bareHost) || bareHost === 'localhost')) {
    const port = bareMatch[2] || '18800'
    const hostPort = `${bareHost}:${port}`
    return {
      hostPort,
      httpOrigin: `http://${hostPort}`,
      wsOrigin: `ws://${hostPort}`,
      pin: fallbackPin
    }
  }

  return null
}

export function buildLanInviteLink(httpUrl: string, pin: string): string {
  try {
    const u = new URL(httpUrl)
    return `starisland://join?host=${u.host}&pin=${encodeURIComponent(pin)}`
  } catch {
    return `starisland://join?host=${httpUrl}&pin=${encodeURIComponent(pin)}`
  }
}
