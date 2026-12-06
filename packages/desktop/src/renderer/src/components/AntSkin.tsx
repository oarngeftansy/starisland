import type { ReactNode } from 'react'
import type { PetSkin, PetSkinProps } from './pet-skin'
import { StarislandOrb } from './StarislandOrb'
import './ant-skin.css'

export function Parcel({ width = 26, height = 18 }: { width?: number; height?: number }) {
  const half = width / 2
  const depth = 4
  return (
    <g className="ant-parcel">
      <path className="ant-parcel-top" d={`M${-half} ${-height}l${depth} ${-depth}h${width}l${-depth} ${depth}z`} />
      <path className="ant-parcel-side" d={`M${half} 0v${-height}l${depth} ${-depth}v${height}z`} />
      <rect className="ant-parcel-front" x={-half} y={-height} width={width} height={height} rx="1.5" />
    </g>
  )
}

export function AntFigure({ asleep = false }: { asleep?: boolean }) {
  return (
    <g className="ant-figure" opacity={asleep ? 0.6 : 1}>
      <path d="M48 4L51 15L62 18L51 21L48 32L45 21L34 18L45 15L48 4Z" fill="#67e8f9" stroke="#fde047" strokeWidth="1.5" />
      <polygon points="20,46 48,34 76,46 48,68" fill="#6366f1" stroke="#a5f3fc" strokeWidth="1.5" strokeLinejoin="round" />
    </g>
  )
}

const HEIGHT = 36

function OrbSkinBody(props: PetSkinProps): ReactNode {
  return <StarislandOrb {...props} variant="clay" size={HEIGHT} />
}

export const antSkin: PetSkin = {
  id: 'ant',
  width: HEIGHT,
  height: HEIGHT,
  render: (props) => <OrbSkinBody {...props} />
}
