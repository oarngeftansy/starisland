import { useId, type CSSProperties } from 'react'
import type { PetPose } from './pet-skin'

export type StarislandOrbVariant = 'clay' | 'moss' | 'zip'

type Palette = {
  starCore: string
  starEdge: string
  peakLight: string
  peakMid: string
  baseDark: string
  baseDeep: string
  ring: string
  glow: string
}

const PALETTES: Record<StarislandOrbVariant, Palette> = {
  // 星海晶岛 · Astral Crystal (matches Starisland main app icon)
  clay: {
    starCore: '#67e8f9',
    starEdge: '#fde047',
    peakLight: '#a5f3fc',
    peakMid: '#60a5fa',
    baseDark: '#6366f1',
    baseDeep: '#312e81',
    ring: '#bae6fd',
    glow: 'rgba(56, 189, 248, 0.42)'
  },
  // 极光翡翠 · Aurora Isle
  moss: {
    starCore: '#a7f3d0',
    starEdge: '#5eead4',
    peakLight: '#6ee7b7',
    peakMid: '#10b981',
    baseDark: '#0f766e',
    baseDeep: '#064e3b',
    ring: '#99f6e4',
    glow: 'rgba(16, 185, 129, 0.42)'
  },
  // 日冕琥珀 · Solar Prism
  zip: {
    starCore: '#fef08a',
    starEdge: '#fb923c',
    peakLight: '#fde68a',
    peakMid: '#f59e0b',
    baseDark: '#e11d48',
    baseDeep: '#881337',
    ring: '#fed7aa',
    glow: 'rgba(245, 158, 11, 0.42)'
  }
}

export function isStarislandBuiltinVariant(id: string): id is StarislandOrbVariant {
  return id === 'clay' || id === 'moss' || id === 'zip'
}

export function StarislandOrb({
  variant = 'clay',
  pose = 'idle',
  walking = false,
  lookX = 0,
  lookY = 0,
  reduced = false,
  size = 80
}: {
  variant?: string
  pose?: PetPose
  walking?: boolean
  lookX?: number
  lookY?: number
  reduced?: boolean
  size?: number
}) {
  const uid = useId().replace(/:/g, '')
  const pal = PALETTES[isStarislandBuiltinVariant(variant) ? variant : 'clay']
  const active = pose === 'running' || pose === 'sprint' || walking
  const alert = pose === 'waiting' || pose === 'review'
  const failed = pose === 'failed'
  const asleep = pose === 'nap'

  const tiltX = reduced ? 0 : Math.max(-4, Math.min(4, lookX * 3.5))
  const shiftY = reduced ? 0 : Math.max(-2.5, Math.min(2.5, lookY * 2))

  const starFill = failed ? '#fda4af' : pal.starCore
  const starStroke = failed ? '#f43f5e' : pal.starEdge
  const auraColor = failed ? 'rgba(244, 63, 94, 0.48)' : alert ? 'rgba(250, 204, 21, 0.5)' : pal.glow

  const wrapStyle: CSSProperties = {
    display: 'inline-flex',
    width: size,
    height: size,
    alignItems: 'center',
    justifyContent: 'center',
    pointerEvents: 'none',
    userSelect: 'none',
    filter: asleep ? 'saturate(0.72) brightness(0.88)' : `drop-shadow(0 6px 14px ${auraColor})`,
    transition: 'filter 240ms ease, transform 180ms ease',
    transform: `translate(${tiltX * 0.6}px, ${shiftY}px) rotate(${tiltX}deg)`
  }

  return (
    <span className="starisland-orb" data-pose={pose} style={wrapStyle} aria-hidden="true">
      <style>{`
        @keyframes siFloat_${uid} {
          0%, 100% { transform: translateY(0px); }
          50% { transform: translateY(-3.5px); }
        }
        @keyframes siPulse_${uid} {
          0%, 100% { transform: scale(1); opacity: 0.96; }
          50% { transform: scale(1.16); opacity: 1; }
        }
        @keyframes siOrbit_${uid} {
          0% { stroke-dashoffset: 0; }
          100% { stroke-dashoffset: -44; }
        }
      `}</style>
      <svg
        width={size}
        height={size}
        viewBox="0 0 96 96"
        fill="none"
        style={
          reduced
            ? undefined
            : {
                animation: `siFloat_${uid} ${active ? '1.35s' : asleep ? '4.2s' : '2.8s'} ease-in-out infinite`
              }
        }
      >
        <defs>
          <linearGradient id={`peak_${uid}`} x1="48" y1="26" x2="48" y2="56" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={pal.peakLight} />
            <stop offset="100%" stopColor={pal.peakMid} />
          </linearGradient>
          <linearGradient id={`base_${uid}`} x1="48" y1="54" x2="48" y2="86" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={pal.baseDark} />
            <stop offset="100%" stopColor={pal.baseDeep} />
          </linearGradient>
        </defs>

        {/* Back half of tilted orbital ring */}
        <path
          d="M 15 59 A 35 10.5 -15 0 1 81 42"
          stroke={pal.ring}
          strokeOpacity={asleep ? 0.28 : 0.55}
          strokeWidth="2"
          strokeLinecap="round"
        />

        {/* Side crystalline spires */}
        <polygon points="34,39 27,54 41,54" fill={pal.peakMid} fillOpacity="0.88" stroke={pal.peakLight} strokeWidth="1" />
        <polygon points="62,37 54,54 69,54" fill={pal.peakMid} fillOpacity="0.88" stroke={pal.peakLight} strokeWidth="1" />
        <polygon points="24,46 18,55 31,55" fill={pal.baseDark} fillOpacity="0.82" stroke={pal.peakLight} strokeWidth="0.9" />
        <polygon points="72,46 65,55 78,55" fill={pal.baseDark} fillOpacity="0.82" stroke={pal.peakLight} strokeWidth="0.9" />

        {/* Central crystal peak */}
        <polygon points="48,26 36,55 48,57" fill={`url(#peak_${uid})`} stroke="#ffffff" strokeOpacity="0.7" strokeWidth="1" />
        <polygon points="48,26 60,55 48,57" fill={pal.peakMid} fillOpacity="0.92" stroke={pal.peakLight} strokeWidth="1" />

        {/* Floating island inverted crystal base */}
        <polygon points="18,55 48,57 48,85" fill={`url(#base_${uid})`} stroke={pal.peakLight} strokeOpacity="0.65" strokeWidth="1" />
        <polygon points="78,55 48,57 48,85" fill={pal.baseDeep} stroke={pal.baseDark} strokeWidth="1" />
        <polygon points="33,56 48,57 48,85" fill={pal.peakMid} fillOpacity="0.35" />

        {/* Horizon light seam */}
        <line x1="19" y1="55.5" x2="77" y2="55.5" stroke="#ffffff" strokeOpacity="0.85" strokeWidth="1.4" />

        {/* Front half of tilted orbital ring with streaming energy dash when active */}
        <path
          d="M 81 42 A 35 10.5 -15 0 1 15 59"
          stroke="#ffffff"
          strokeOpacity={asleep ? 0.4 : 0.92}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeDasharray={active && !reduced ? '14 8' : undefined}
          style={
            active && !reduced
              ? { animation: `siOrbit_${uid} 0.9s linear infinite` }
              : undefined
          }
        />
        <circle cx="26" cy="61.5" r="2.1" fill="#ffffff" opacity={asleep ? 0.35 : 0.95} />

        {/* Hovering 4-point Polaris Star */}
        <g
          style={{
            transformOrigin: '48px 15px',
            transform: `translate(${tiltX * 0.5}px, ${asleep ? 2 : 0}px)`,
            animation:
              !reduced && (active || alert)
                ? `siPulse_${uid} ${alert ? '0.85s' : '1.2s'} ease-in-out infinite`
                : undefined
          }}
        >
          <path
            d="M 48 4 L 50.6 12.2 L 59 14.8 L 50.6 17.4 L 48 25.6 L 45.4 17.4 L 37 14.8 L 45.4 12.2 Z"
            fill={starFill}
            stroke={starStroke}
            strokeWidth="1.4"
            strokeLinejoin="round"
            opacity={asleep ? 0.5 : 1}
          />
        </g>

        {/* Active / Alert micro-sparkles */}
        {(active || alert) && !asleep && (
          <g fill={starStroke} opacity="0.9">
            <circle cx="31" cy="21" r="1.4" />
            <circle cx="65" cy="23" r="1.6" />
            <circle cx="48" cy="90" r="1.5" />
          </g>
        )}
      </svg>
    </span>
  )
}
