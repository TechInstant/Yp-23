import { useId } from 'react'

/**
 * One parish's shape, drawn small.
 *
 * Hand-rolled SVG rather than Recharts: thirty-seven chart instances, each with
 * its own responsive container and resize observer, would cost far more than
 * the picture is worth. This is a path and a dot.
 *
 * The viewBox leaves three units of padding top and bottom so the stroke and
 * the endpoint dot stay inside the box, and `vector-effect` keeps the line an
 * even weight despite the non-uniform scaling that `preserveAspectRatio="none"`
 * introduces.
 */
export default function Sparkline({
  values,
  color,
  height = 38,
}: {
  values: number[]
  color: string
  height?: number
}) {
  const gradientId = useId()

  if (values.length === 0) {
    return (
      <svg
        viewBox="0 0 100 38"
        preserveAspectRatio="none"
        style={{ height }}
        className="w-full"
        aria-hidden
      >
        <line
          x1="0"
          y1="19"
          x2="100"
          y2="19"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray="3 3"
          className="text-navy-200"
          fill="none"
        />
      </svg>
    )
  }

  // A single return has no shape, so draw it as a level line rather than a dot
  // stranded in the middle of an empty box.
  const points = values.length === 1 ? [values[0], values[0]] : values

  const low = Math.min(...points)
  const high = Math.max(...points)
  const span = high - low || 1
  const x = (i: number) => (i / (points.length - 1)) * 100
  const y = (v: number) => 35 - ((v - low) / span) * 32

  const coords = points.map((v, i) => `${x(i).toFixed(2)},${y(v).toFixed(2)}`)
  const line = `M${coords.join(' L')}`
  const area = `M0,38 L${coords.join(' L')} L100,38 Z`
  const lastY = y(points[points.length - 1])

  return (
    <svg
      viewBox="0 0 100 38"
      preserveAspectRatio="none"
      style={{ height }}
      className="w-full"
      aria-hidden
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gradientId})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="1.8"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle cx="100" cy={lastY} r="2.6" fill={color} stroke="#fff" strokeWidth="1.4" />
    </svg>
  )
}
