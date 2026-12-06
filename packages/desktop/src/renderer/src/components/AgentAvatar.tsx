import type { AgentKind } from '@antumi/protocol'
import { useCore } from '../core-store'
import { AgentIcon } from './icons'

type BadgeTheme = { c1: string; c2: string; glyph: string }

function resolveRoleBadge(id: string, name?: string): BadgeTheme {
  const label = (name || '').trim()
  const lower = label.toLowerCase()
  if (lower.includes('carbon')) return { c1: '#7e22ce', c2: '#c084fc', glyph: 'C' }
  if (lower.includes('neon')) return { c1: '#0284c7', c2: '#38bdf8', glyph: 'N' }
  if (lower.includes('prism')) return { c1: '#db2777', c2: '#f472b6', glyph: 'P' }
  if (lower.includes('astra')) return { c1: '#059669', c2: '#34d399', glyph: 'A' }
  if (lower.includes('atlas')) return { c1: '#d97706', c2: '#fb923c', glyph: 'L' }

  const palette: readonly [string, string][] = [
    ['#4338ca', '#818cf8'],
    ['#0f766e', '#2dd4bf'],
    ['#be123c', '#fb7185'],
    ['#1d4ed8', '#60a5fa'],
    ['#6d28d9', '#a78bfa']
  ]
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0
  const [c1, c2] = palette[Math.abs(hash) % palette.length]!
  const ascii = /[A-Za-z]/.exec(label)?.[0]?.toUpperCase()
  const firstChar = ascii || Array.from(label)[0] || 'S'
  return { c1, c2, glyph: firstChar }
}

const cache = new Map<string, string>()

export function avatarUri(id: string, nameOverride?: string): string {
  const profileName = nameOverride ?? useCore.getState().agentProfiles[id]?.name ?? ''
  const cacheKey = `${id}|${profileName}`
  const hit = cache.get(cacheKey)
  if (hit) return hit

  const { c1, c2, glyph } = resolveRoleBadge(id, profileName)
  const safeGlyph = glyph.replace(/[<>&"']/g, '')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
    <defs>
      <linearGradient id="g" x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="100%" stop-color="${c2}"/>
      </linearGradient>
    </defs>
    <rect x="2" y="2" width="60" height="60" rx="16" fill="url(#g)"/>
    <rect x="3" y="3" width="58" height="58" rx="15" stroke="#ffffff" stroke-opacity="0.28" stroke-width="2"/>
    <path d="M50 11L51.3 14.7L55 16L51.3 17.3L50 21L48.7 17.3L45 16L48.7 14.7Z" fill="#ffffff" fill-opacity="0.72"/>
    <text x="32" y="42" text-anchor="middle" fill="#ffffff" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', sans-serif" font-size="28" font-weight="700">${safeGlyph}</text>
  </svg>`
  const uri = `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
  cache.set(cacheKey, uri)
  return uri
}

export function AgentAvatar({ id }: { id: string }) {
  const name = useCore((s) => s.agentProfiles[id]?.name ?? '')
  return <img className="agent-avatar" src={avatarUri(id, name)} alt="" draggable={false} />
}

export function ProfileAvatar({ profile }: { profile: { id: string; agent: AgentKind } }) {
  const saved = useCore((s) => Boolean(s.agentProfiles[profile.id]))
  return saved ? <AgentAvatar id={profile.id} /> : <AgentIcon agent={profile.agent} />
}
