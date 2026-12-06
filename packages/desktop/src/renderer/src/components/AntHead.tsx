// Starisland crystal & Polaris 4-point star mark for the top request island ear.
export function AntHead({ asleep = false }: { asleep?: boolean }) {
  return (
    <svg className="ant-head-mark" viewBox="0 0 16 16" fill="none" aria-hidden="true" data-asleep={asleep}>
      <path
        d="M8 1.2L9.1 4.4L12.3 5.5L9.1 6.6L8 9.8L6.9 6.6L3.7 5.5L6.9 4.4L8 1.2Z"
        fill={asleep ? 'currentColor' : '#38bdf8'}
        fillOpacity={asleep ? 0.55 : 1}
      />
      <path
        d="M2.6 10.6L8 8.4L13.4 10.6L8 14.8L2.6 10.6Z"
        fill="#818cf8"
        fillOpacity={asleep ? 0.45 : 0.9}
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
    </svg>
  )
}

export type AntMood = 'sun' | 'star' | 'heart' | 'sleep'

export function antMood(hour: number): AntMood {
  if (hour >= 5 && hour < 11) return 'sun'
  if (hour < 18) return 'star'
  if (hour < 23) return 'heart'
  return 'sleep'
}

const MOOD_PIXELS: Record<AntMood, readonly (readonly [x: number, y: number, w: number, h?: number])[]> = {
  sun: [[6, 6, 4, 4], [7, 3, 2, 1], [7, 12, 2, 1], [3, 7, 1, 2], [12, 7, 1, 2], [4, 4, 1], [11, 4, 1], [4, 11, 1], [11, 11, 1]],
  star: [[7, 3, 2], [7, 4, 2], [6, 5, 4], [3, 6, 10], [4, 7, 8], [5, 8, 6], [5, 9, 6], [4, 10, 3], [9, 10, 3], [3, 11, 3], [10, 11, 3]],
  heart: [[4, 4, 3], [9, 4, 3], [3, 5, 10], [3, 6, 10], [3, 7, 10], [4, 8, 8], [5, 9, 6], [6, 10, 4], [7, 11, 2]],
  sleep: [[3, 5, 6], [7, 6, 1], [6, 7, 1], [5, 8, 1], [4, 9, 1], [3, 10, 6], [10, 2, 4], [12, 3, 1], [11, 4, 1], [10, 5, 4]]
}

export function AntMoodMark({ mood }: { mood: AntMood }) {
  return (
    <svg className="ant-mood-mark" viewBox="0 0 16 16" aria-hidden="true" data-mood={mood}>
      {MOOD_PIXELS[mood].map(([x, y, w, h = 1]) => <rect key={`${x},${y}`} x={x} y={y} width={w} height={h} />)}
    </svg>
  )
}
