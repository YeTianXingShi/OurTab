import { useEffect, useState } from 'react'
import type { CategoryBreakdown, TrendPoint } from '../types'
import { formatMoney, formatShortMoney } from '../lib/format'

export function DonutChart({
  items,
  totalCents,
  centerLabel,
  selectedCategoryId,
  onSelectCategory,
}: {
  items: CategoryBreakdown[]
  totalCents: number
  centerLabel: string
  selectedCategoryId?: string | null
  onSelectCategory?: (categoryId: string | null) => void
}) {
  const size = 188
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

  const selected = selectedCategoryId ? items.find((i) => i.categoryId === selectedCategoryId) || null : null

  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0 }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        style={{ transform: 'rotate(-90deg)' }}
        role="img"
        aria-label={`${centerLabel}分布图`}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--bg-elevated)"
          strokeWidth={stroke}
        />
        {segments.map(({ item, len, offset }) => {
          const isSelected = selected?.categoryId === item.categoryId
          const dimmed = Boolean(selected) && !isSelected
          return (
            <circle
              key={item.categoryId}
              cx={size / 2}
              cy={size / 2}
              r={radius}
              fill="none"
              stroke={item.categoryColor || 'var(--primary)'}
              strokeWidth={isSelected ? stroke + 4 : stroke}
              strokeDasharray={`${Math.max(len - 1.5, 0)} ${circumference}`}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
              opacity={dimmed ? 0.35 : 1}
              style={{
                cursor: onSelectCategory ? 'pointer' : 'default',
                transition: 'opacity 140ms ease, stroke-width 140ms ease',
              }}
              onClick={() => {
                if (!onSelectCategory) return
                onSelectCategory(isSelected ? null : item.categoryId)
              }}
            />
          )
        })}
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
          padding: 24,
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            fontSize: 11.5,
            color: 'var(--text-muted)',
            maxWidth: '100%',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {selected ? `${selected.categoryName} · ${selected.percent}%` : centerLabel}
        </div>
        <div className="num" style={{ fontSize: 17, fontWeight: 800, marginTop: 2 }}>
          {formatMoney(selected ? selected.amountCents : totalCents)}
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
  const [activeIdx, setActiveIdx] = useState<number | null>(null)

  useEffect(() => {
    setActiveIdx(null)
  }, [points, period])

  const hasSideCost = points.some((p) => (p.sideCostCents || 0) > 0)
  const maxVal = Math.max(
    100,
    ...points.map((p) => Math.max(p.expenseCents, p.incomeCents, p.sideCostCents || 0)),
  )
  const svgW = 600
  const padLeft = 42
  const padRight = 8
  const plotW = svgW - padLeft - padRight
  const height = 166
  const padTop = 14
  const padBottom = 26
  const chartH = height - padTop - padBottom
  const count = Math.max(points.length, 1)
  const slotW = plotW / count

  const activePoint = activeIdx !== null ? points[activeIdx] || null : null
  const activeLabel = activePoint
    ? period === 'year'
      ? `${activePoint.label.slice(0, 4)}年${Number(activePoint.label.slice(5))}月`
      : activePoint.label
    : ''

  return (
    <div style={{ width: '100%' }}>
      {activePoint && (
        <div className="chart-readout num">
          <strong style={{ color: 'var(--text)' }}>{activeLabel}</strong>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <span style={{ color: 'var(--primary)', fontWeight: 600 }}>
              支 {formatMoney(activePoint.expenseCents)}
            </span>
            <span style={{ color: 'var(--income)', fontWeight: 600 }}>
              收 {formatMoney(activePoint.incomeCents)}
            </span>
            {(activePoint.sideCostCents || 0) > 0 && (
              <span style={{ color: 'var(--warning)', fontWeight: 600 }}>
                本 {formatMoney(activePoint.sideCostCents || 0)}
              </span>
            )}
          </div>
        </div>
      )}

      <div style={{ width: '100%', overflowX: 'auto' }}>
        <svg
          viewBox={`0 0 ${svgW} ${height}`}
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
                  x1={padLeft}
                  y1={y}
                  x2={svgW - padRight}
                  y2={y}
                  stroke="var(--border)"
                  strokeDasharray={ratio === 0 ? undefined : '3 4'}
                />
                {ratio > 0 && (
                  <text x={padLeft - 6} y={y + 3} textAnchor="end" fontSize="10" fill="var(--text-muted)">
                    ¥{formatShortMoney(Math.round(maxVal * ratio))}
                  </text>
                )}
              </g>
            )
          })}

          {points.map((pt, idx) => {
            const xLeft = padLeft + idx * slotW
            const xCenter = xLeft + slotW / 2
            const barW = hasSideCost ? (period === 'year' ? 10 : 4.5) : period === 'year' ? 13 : 6
            const expH = (pt.expenseCents / maxVal) * chartH
            const incH = (pt.incomeCents / maxVal) * chartH
            const costCents = pt.sideCostCents || 0
            const costH = (costCents / maxVal) * chartH
            const showLabel =
              period === 'year' || idx === 0 || idx === points.length - 1 || (idx + 1) % 5 === 0
            const shortLabel = period === 'year' ? `${Number(pt.label.slice(5))}月` : `${Number(pt.label.slice(8))}`
            const isSelected = activeIdx === idx
            const dimmed = activeIdx !== null && !isSelected

            const expX = hasSideCost ? xCenter - barW * 1.5 - 1 : xCenter - barW - 1
            const incX = hasSideCost ? xCenter - barW / 2 : xCenter + 1
            const costX = xCenter + barW / 2 + 1

            return (
              <g
                key={pt.label}
                style={{ cursor: 'pointer' }}
                onClick={() => setActiveIdx(isSelected ? null : idx)}
              >
                {isSelected && (
                  <rect
                    x={xLeft + 1}
                    y={padTop - 2}
                    width={Math.max(slotW - 2, 4)}
                    height={chartH + 4}
                    rx={6}
                    fill="var(--primary-soft)"
                  />
                )}
                {pt.expenseCents > 0 && (
                  <rect
                    x={expX}
                    y={padTop + chartH - expH}
                    width={barW}
                    height={Math.max(expH, 2)}
                    rx={3}
                    fill="var(--primary)"
                    opacity={dimmed ? 0.35 : 1}
                  />
                )}
                {pt.incomeCents > 0 && (
                  <rect
                    x={incX}
                    y={padTop + chartH - incH}
                    width={barW}
                    height={Math.max(incH, 2)}
                    rx={3}
                    fill="var(--income)"
                    opacity={dimmed ? 0.35 : 1}
                  />
                )}
                {costCents > 0 && (
                  <rect
                    x={costX}
                    y={padTop + chartH - costH}
                    width={barW}
                    height={Math.max(costH, 2)}
                    rx={3}
                    fill="var(--warning)"
                    opacity={dimmed ? 0.35 : 1}
                  />
                )}
                {showLabel && (
                  <text
                    x={xCenter}
                    y={height - 6}
                    textAnchor="middle"
                    fontSize="10.5"
                    fontWeight={isSelected ? 700 : 500}
                    fill={isSelected ? 'var(--primary)' : 'var(--text-muted)'}
                  >
                    {shortLabel}
                  </text>
                )}
                {/* Full-column invisible touch hit target */}
                <rect
                  x={xLeft}
                  y={padTop - 4}
                  width={slotW}
                  height={chartH + padBottom}
                  fill="transparent"
                />
              </g>
            )
          })}
        </svg>
      </div>
    </div>
  )
}
