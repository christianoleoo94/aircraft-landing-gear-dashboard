import { useSyncExternalStore } from 'react'

import { HYD_OPERATING_BAR, HYD_RELIEF_BAR } from '../domain/hydraulics'
import { HISTORY_WINDOW_MS } from '../domain/telemetryHistory'
import type {
  TelemetryHistory,
  TelemetrySample,
} from '../domain/telemetryHistory'
import { MAX_ACTUATOR_STROKE_MM } from '../types/landingGear'

import './TelemetrySparklines.css'

type SeriesKey = 'pressureBar' | 'flowRateLpm' | 'strokeMm'

type SeriesConfig = {
  key: SeriesKey
  label: string
  unit: string
  // Skala Y tetap (bukan auto-scale) supaya bentuk kurva mudah dibandingkan.
  max: number
  tone: 'blue' | 'green' | 'amber'
  // Garis acuan putus-putus (mis. tekanan operasi dan relief valve).
  refs?: number[]
}

const WIDTH = 300
const HEIGHT = 36
const PAD = 2

const SERIES: SeriesConfig[] = [
  {
    key: 'pressureBar',
    label: 'HYD PRESSURE',
    unit: 'BAR',
    max: 250,
    tone: 'blue',
    refs: [HYD_OPERATING_BAR, HYD_RELIEF_BAR],
  },
  {
    key: 'flowRateLpm',
    label: 'FLOW RATE',
    unit: 'L/M',
    max: 16,
    tone: 'green',
  },
  {
    key: 'strokeMm',
    label: 'ACTUATOR STROKE',
    unit: 'MM',
    max: MAX_ACTUATOR_STROKE_MM,
    tone: 'amber',
  },
]

function toY(value: number, max: number): number {
  const ratio = Math.min(1, Math.max(0, value / max))
  return HEIGHT - PAD - ratio * (HEIGHT - PAD * 2)
}

/*
 * Sampel terbaru selalu di tepi kanan; sampel lebih lama bergeser ke kiri.
 * Hanya sampel dalam jendela 60 detik yang digambar.
 */
function buildPoints(
  samples: readonly TelemetrySample[],
  key: SeriesKey,
  max: number,
): string {
  if (samples.length < 2) return ''

  const tEnd = samples[samples.length - 1].t
  const tStart = tEnd - HISTORY_WINDOW_MS

  const points: string[] = []

  for (const sample of samples) {
    if (sample.t < tStart) continue

    const x = ((sample.t - tStart) / HISTORY_WINDOW_MS) * WIDTH
    points.push(`${x.toFixed(1)},${toY(sample[key], max).toFixed(1)}`)
  }

  return points.join(' ')
}

export default function TelemetrySparklines({
  history,
}: {
  history: TelemetryHistory
}) {
  const samples = useSyncExternalStore(history.subscribe, history.getSnapshot)

  const latest = samples.length > 0 ? samples[samples.length - 1] : null

  return (
    <section
      className="sparklines"
      aria-label="Hydraulic telemetry history, last 60 seconds"
    >
      <div className="sparklines__head">
        <span>HYDRAULIC HISTORY</span>
        <span>LAST 60 S</span>
      </div>

      {SERIES.map((series) => {
        const value = latest ? latest[series.key] : 0
        const points = buildPoints(samples, series.key, series.max)

        return (
          <div
            key={series.key}
            className={`sparkline sparkline--${series.tone}`}
          >
            <div className="sparkline__meta">
              <span>{series.label}</span>

              <strong>
                {value.toFixed(1)}
                <small>{series.unit}</small>
              </strong>
            </div>

            <svg
              className="sparkline__chart"
              viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
              preserveAspectRatio="none"
              role="img"
              aria-label={`${series.label} ${value.toFixed(1)} ${series.unit}`}
            >
              {series.refs?.map((ref) => (
                <line
                  key={ref}
                  className="sparkline__ref"
                  x1={0}
                  x2={WIDTH}
                  y1={toY(ref, series.max)}
                  y2={toY(ref, series.max)}
                />
              ))}

              {points && (
                <polyline className="sparkline__line" points={points} />
              )}
            </svg>
          </div>
        )
      })}
    </section>
  )
}
