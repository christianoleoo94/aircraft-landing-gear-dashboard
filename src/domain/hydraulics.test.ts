// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  AREA_ANNULUS_CM2,
  AREA_BORE_CM2,
  HYD_LEAK_BAR,
  HYD_OPERATING_BAR,
  HYD_RELIEF_BAR,
  HYD_STANDBY_BAR,
  PRESSURE_BLEED_TAU_S,
  PRESSURE_DUMP_TAU_S,
  PRESSURE_RISE_TAU_S,
  createInitialHydraulicState,
  flowFromVelocity,
  stepHydraulics,
} from './hydraulics'
import type { HydraulicInput, HydraulicState } from './hydraulics'

const inp = (o: Partial<HydraulicInput> = {}): HydraulicInput => ({
  moving: false, emergencyLatched: false, hydPressureLow: false, jamBlocked: false, strokeVelocityMmS: 0, ...o,
})
const run = (s: HydraulicState, i: HydraulicInput, seconds: number, dt = 0.05) => {
  let x = s
  for (let k = 0; k < Math.round(seconds / dt); k++) x = stepHydraulics(x, i, dt)
  return x
}

describe('Model hidrolik orde-1 (fungsi murni)', () => {
  it('awal: standby 10 BAR, pompa mati, aliran 0', () => {
    const s = createInitialHydraulicState()
    expect([s.pressureBar, s.flowRateLpm, s.pumpOn, s.reliefOpen]).toEqual([HYD_STANDBY_BAR, 0, false, false])
  })
  it('lag orde-1: setelah SATU konstanta waktu menempuh 63.2% menuju 206.8', () => {
    const s = stepHydraulics(createInitialHydraulicState(), inp({ moving: true }), PRESSURE_RISE_TAU_S)
    const expected = HYD_OPERATING_BAR + (HYD_STANDBY_BAR - HYD_OPERATING_BAR) * Math.exp(-1)
    expect(s.pressureBar).toBeCloseTo(expected, 9)
    expect((s.pressureBar - HYD_STANDBY_BAR) / (HYD_OPERATING_BAR - HYD_STANDBY_BAR)).toBeCloseTo(0.632, 3)
  })
  it('hasil step tidak bergantung cara membagi waktu (satu langkah 1 s = 20 langkah 0.05 s)', () => {
    const a = stepHydraulics(createInitialHydraulicState(), inp({ moving: true }), 1)
    const b = run(createInitialHydraulicState(), inp({ moving: true }), 1)
    expect(a.pressureBar).toBeCloseTo(b.pressureBar, 9)
  })
  it('naik monoton dari 10 ke 206.8 tanpa overshoot', () => {
    let s = createInitialHydraulicState(); let prev = s.pressureBar
    for (let k = 0; k < 200; k++) {
      s = stepHydraulics(s, inp({ moving: true }), 0.05)
      expect(s.pressureBar).toBeGreaterThanOrEqual(prev)
      expect(s.pressureBar).toBeLessThanOrEqual(HYD_OPERATING_BAR)
      prev = s.pressureBar
    }
    expect(s.pressureBar).toBe(HYD_OPERATING_BAR)
  })
  it('pompa mati: meluruh ke standby dengan tau bleed; pompa tetap menyala 2 s (hold)', () => {
    const hot: HydraulicState = { ...createInitialHydraulicState(), pressureBar: HYD_OPERATING_BAR, pumpOn: true, pumpHoldMs: 2000 }
    const held = run(hot, inp(), 1.9)
    expect(held.pumpOn).toBe(true); expect(held.pressureBar).toBe(HYD_OPERATING_BAR)
    const after = run(held, inp(), 0.2)
    expect(after.pumpOn).toBe(false)
    const cold = run({ ...hot, pumpHoldMs: 0 }, inp(), PRESSURE_BLEED_TAU_S)
    expect(cold.pressureBar).toBeCloseTo(HYD_STANDBY_BAR + (HYD_OPERATING_BAR - HYD_STANDBY_BAR) * Math.exp(-1), 1)
    expect(run({ ...hot, pumpHoldMs: 0 }, inp(), 40).pressureBar).toBe(HYD_STANDBY_BAR)
  })
  it('E-STOP: pompa mati seketika, tekanan meluruh LEBIH CEPAT dari bleed normal', () => {
    const hot: HydraulicState = { ...createInitialHydraulicState(), pressureBar: HYD_OPERATING_BAR, pumpOn: true, pumpHoldMs: 2000 }
    const e = run(hot, inp({ emergencyLatched: true }), 1)
    const n = run({ ...hot, pumpHoldMs: 0 }, inp(), 1)
    expect(e.pumpOn).toBe(false); expect(e.pumpHoldMs).toBe(0)
    expect(e.pressureBar).toBeLessThan(n.pressureBar)
    expect(PRESSURE_DUMP_TAU_S).toBeLessThan(PRESSURE_BLEED_TAU_S)
  })
  it('HYD_PRESSURE_LOW: menuju 48.2 gradual, dari bawah maupun dari atas', () => {
    const up = run(createInitialHydraulicState(), inp({ hydPressureLow: true }), 10)
    expect(up.pressureBar).toBe(HYD_LEAK_BAR)
    const one = stepHydraulics({ ...createInitialHydraulicState(), pressureBar: HYD_OPERATING_BAR }, inp({ hydPressureLow: true }), 0.05)
    expect(one.pressureBar).toBeLessThan(HYD_OPERATING_BAR); expect(one.pressureBar).toBeGreaterThan(190) // bukan lompatan
    expect(run({ ...createInitialHydraulicState(), pressureBar: HYD_OPERATING_BAR }, inp({ hydPressureLow: true }), 10).pressureBar).toBe(HYD_LEAK_BAR)
  })
  it('JAM (aliran tersumbat): melonjak ke relief 230 BAR, tidak pernah melebihinya, relief terbuka', () => {
    let s: HydraulicState = { ...createInitialHydraulicState(), pressureBar: HYD_OPERATING_BAR, pumpOn: true }
    let max = 0; let openedAt = -1
    for (let k = 0; k < 100; k++) {
      s = stepHydraulics(s, inp({ jamBlocked: true }), 0.05)
      max = Math.max(max, s.pressureBar)
      if (s.reliefOpen && openedAt < 0) openedAt = k * 0.05
      expect(s.flowRateLpm).toBe(0)
    }
    expect(max).toBeLessThanOrEqual(HYD_RELIEF_BAR)
    expect(s.pressureBar).toBe(HYD_RELIEF_BAR)
    expect(s.reliefOpen).toBe(true)
    expect(openedAt).toBeGreaterThan(0.5); expect(openedAt).toBeLessThan(1.2)
  })
  it('relief punya histeresis dan menutup saat jam hilang', () => {
    const hot: HydraulicState = { ...createInitialHydraulicState(), pressureBar: HYD_RELIEF_BAR, pumpOn: true, reliefOpen: true }
    const closed = stepHydraulics(hot, inp({ jamBlocked: false }), 0.05)
    expect(closed.reliefOpen).toBe(false)
  })
  it('prioritas: kebocoran mengalahkan relief (tekanan tidak bisa terbentuk)', () => {
    const s = run(createInitialHydraulicState(), inp({ hydPressureLow: true, jamBlocked: true }), 10)
    expect(s.pressureBar).toBe(HYD_LEAK_BAR); expect(s.reliefOpen).toBe(false)
  })
  it('Q = A x v: bore saat extend, annulus saat retract', () => {
    expect(AREA_BORE_CM2).toBeCloseTo(38.48, 2)
    expect(AREA_ANNULUS_CM2).toBeCloseTo(28.3, 1)
    expect(flowFromVelocity(58.3333)).toBeCloseTo((AREA_BORE_CM2 * 5.83333 * 60) / 1000, 6)
    expect(flowFromVelocity(58.3333)).toBeCloseTo(13.47, 1)
    expect(flowFromVelocity(-38.8889)).toBeCloseTo(6.6, 1)
    expect(flowFromVelocity(0)).toBe(0)
    expect(flowFromVelocity(Number.NaN)).toBe(0)
    expect(flowFromVelocity(-10)).toBeCloseTo(flowFromVelocity(10) * (AREA_ANNULUS_CM2 / AREA_BORE_CM2), 9)
  })
  it('aliran dihaluskan (lag 0.08 s) saat bergerak, tetapi LANGSUNG 0 saat diam', () => {
    const raw = flowFromVelocity(58.3333)
    const s = stepHydraulics(createInitialHydraulicState(), inp({ moving: true, strokeVelocityMmS: 58.3333 }), 0.08)
    expect(s.flowRateLpm).toBeCloseTo(raw * (1 - Math.exp(-1)), 6)
    const stopped = stepHydraulics({ ...s, flowRateLpm: 13 }, inp({ moving: false }), 0.001)
    expect(stopped.flowRateLpm).toBe(0)
  })
  it('dt = 0 atau negatif tidak mengubah apa pun', () => {
    const base: HydraulicState = { ...createInitialHydraulicState(), pressureBar: 100 }
    expect(stepHydraulics(base, inp({ moving: true }), 0).pressureBar).toBe(100)
    expect(stepHydraulics(base, inp({ moving: true }), -5).pressureBar).toBe(100)
  })
})
