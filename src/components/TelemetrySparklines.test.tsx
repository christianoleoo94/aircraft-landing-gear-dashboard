import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { createTelemetryHistory } from '../domain/telemetryHistory'
import TelemetrySparklines from './TelemetrySparklines'

afterEach(cleanup)

describe('Komponen sparkline', () => {
  it('menggambar 3 kurva + nilai terkini, dan ikut berubah saat sampel baru masuk', () => {
    const history = createTelemetryHistory()
    for (let i = 0; i < 20; i++) history.push({ t: i * 100, pressureBar: 10 + i * 10, flowRateLpm: i * 0.5, strokeMm: i * 5 })
    const { container } = render(<TelemetrySparklines history={history} />)
    expect(container.querySelectorAll('polyline')).toHaveLength(3)
    expect(container.textContent).toContain('200.0')        // 10 + 19*10
    expect(container.textContent).toContain('HYD PRESSURE'); expect(container.textContent).toContain('FLOW RATE'); expect(container.textContent).toContain('ACTUATOR STROKE')
    expect(container.querySelectorAll('.sparkline__ref')).toHaveLength(2)   // 206.8 dan 230 BAR
    act(() => history.push({ t: 2000, pressureBar: 230, flowRateLpm: 0, strokeMm: 140 }))
    expect(container.textContent).toContain('230.0')
  })
  it('sampel terbaru di tepi kanan, sampel lama di luar 60 s tidak digambar, y dibatasi', () => {
    const history = createTelemetryHistory()
    history.push({ t: 0, pressureBar: 100, flowRateLpm: 0, strokeMm: 0 })           // 70 s lebih lama -> dibuang
    history.push({ t: 70000, pressureBar: 9999, flowRateLpm: -5, strokeMm: 0 })
    history.push({ t: 70100, pressureBar: 100, flowRateLpm: 0, strokeMm: 0 })
    const { container } = render(<TelemetrySparklines history={history} />)
    const pts = container.querySelector('polyline')!.getAttribute('points')!.split(' ')
    expect(pts).toHaveLength(2)
    expect(pts[pts.length - 1].startsWith('300.0,')).toBe(true)
    const ys = pts.map((p) => Number(p.split(',')[1])); for (const y of ys) { expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(36) }
  })
  it('tanpa data: tidak error, tidak menggambar garis', () => {
    const { container } = render(<TelemetrySparklines history={createTelemetryHistory()} />)
    expect(container.querySelectorAll('polyline')).toHaveLength(0)
    expect(container.textContent).toContain('0.0')
  })
})
