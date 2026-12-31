import type { CategoryBreakdown, TrendPoint } from '../types'
import { formatMoney, formatShortMoney } from '../lib/format'

export function DonutChart({
  items,
  totalCents,
  centerLabel,
}: {
  items: CategoryBreakdown[]
  totalCents: number
  centerLabel: string
}) {
  const size = 180
  const stroke = 24
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius

  let acc = 0
  const segments = items.map((item) => {
    const frac = totalCents > 0 ? item.amountCents / totalCents : 0
    const len = frac * circumference
    const offset = acc
    acc += len
    return { item, len, offset }
  })

  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--bg-elevated)"
          strokeWidth={stroke}
        />
        {segments.map(({ item, len, offset }) => (
          <circle
            key={item.categoryId}
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={item.categoryColor || '#D97757'}
            strokeWidth={stroke}
            strokeDasharray={`${Math.max(len - 1.5, 0)} ${circumference}`}
            strokeDashoffset={-offset}
            strokeLinecap="butt"
          />
        ))}
      </svg>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          textAlign: 'center',
          padding: 20,
        }}
      >
        <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{centerLabel}</div>
        <div className="num" style={{ fontSize: 17, fontWeight: 800, marginTop: 2 }}>
          {formatMoney(totalCents)}
        </div>
      </div>
    </div>
  )
}

export function TrendChart({
  points,
  period,
}: {
  points: TrendPoint[]
  period: 'month' | 'year'
}) {
  const maxVal = Math.max(
    100,
    ...points.map((p) => Math.max(p.expenseCents, p.incomeCents)),
  )
  const height = 160
  const padTop = 14
  const padBottom = 26
  const chartH = height - padTop - padBottom
  const count = Math.max(points.length, 1)
  const barGroupW = 100 / count

  return (
    <div style={{ width: '100%', overflowX: 'auto' }}>
      <svg
        viewBox={`0 0 600 ${height}`}
        style={{ width: '100%', minWidth: 320, height: 176, display: 'block' }}
        role="img"
        aria-label="收支趋势图"
      >
        {/* Horizontal subtle grid lines */}
        {[0, 0.5, 1].map((ratio) => {
          const y = padTop + chartH * (1 - ratio)
          return (
            <g key={ratio}>
              <line
                x1={0}
                y1={y}
                x2={600}
                y2={y}
                stroke="var(--border)"
                strokeDasharray={ratio === 0 ? undefined : '3 4'}
              />
              {ratio > 0 && (
                <text x={2} y={y - 3} fontSize="10" fill="var(--text-muted)">
                  ¥{formatShortMoney(Math.round(maxVal * ratio))}
                </text>
              )}
            </g>
          )
        })}

        {points.map((pt, idx) => {
          const xCenter = ((idx + 0.5) * barGroupW * 600) / 100
          const barW = period === 'year' ? 14 : 6.5
          const expH = (pt.expenseCents / maxVal) * chartH
          const incH = (pt.incomeCents / maxVal) * chartH
          const showLabel =
            period === 'year' || idx === 0 || idx === points.length - 1 || (idx + 1) % 5 === 0
          const shortLabel = period === 'year' ? `${Number(pt.label.slice(5))}月` : `${Number(pt.label.slice(8))}`

          return (
            <g key={pt.label}>
              {pt.expenseCents > 0 && (
                <rect
                  x={xCenter - barW - 1}
                  y={padTop + chartH - expH}
                  width={barW}
                  height={Math.max(expH, 2)}
                  rx={3}
                  fill="var(--primary)"
                >
                  <title>{`${pt.label} 支出 ${formatMoney(pt.expenseCents)}`}</title>
                </rect>
              )}
              {pt.incomeCents > 0 && (
                <rect
                  x={xCenter + 1}
                  y={padTop + chartH - incH}
                  width={barW}
                  height={Math.max(incH, 2)}
                  rx={3}
                  fill="var(--income)"
                >
                  <title>{`${pt.label} 收入 ${formatMoney(pt.incomeCents)}`}</title>
                </rect>
              )}
              {showLabel && (
                <text
                  x={xCenter}
                  y={height - 6}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill="var(--text-muted)"
                >
                  {shortLabel}
                </text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
