// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  PROFILE_ACCEL_FRACTION,
  actuatorVelocityMmS,
  trapezoidPeakVelocity,
  trapezoidProgress,
  trapezoidVelocity,
} from './motionProfile'

describe('Profil kecepatan trapesium', () => {
  it('batas p(0)=0, p(1)=1, titik tengah 0.5, simetris p(t)+p(1-t)=1', () => {
    expect(trapezoidProgress(0)).toBe(0)
    expect(trapezoidProgress(1)).toBe(1)
    expect(trapezoidProgress(-3)).toBe(0)
    expect(trapezoidProgress(7)).toBe(1)
    expect(trapezoidProgress(0.5)).toBeCloseTo(0.5, 12)
    for (let i = 1; i < 100; i++) {
      const t = i / 100
      expect(trapezoidProgress(t) + trapezoidProgress(1 - t)).toBeCloseTo(1, 12)
    }
  })
  it('monoton naik dan kontinu (tidak ada lompatan posisi)', () => {
    let prev = 0
    for (let i = 0; i <= 2000; i++) {
      const p = trapezoidProgress(i / 2000)
      expect(p).toBeGreaterThanOrEqual(prev - 1e-12)
      expect(p - prev).toBeLessThan(0.002)
      prev = p
    }
  })
  it('akselerasi - konstan - deselerasi: v=0 di ujung, puncak 1/(1-a) di tengah', () => {
    const peak = trapezoidPeakVelocity()
    expect(peak).toBeCloseTo(1 / (1 - PROFILE_ACCEL_FRACTION), 12)
    expect(trapezoidVelocity(0)).toBe(0)
    expect(trapezoidVelocity(1)).toBe(0)
    expect(trapezoidVelocity(0.1)).toBeCloseTo(peak / 2, 12)   // setengah ramp
    expect(trapezoidVelocity(0.5)).toBeCloseTo(peak, 12)       // cruise
    expect(trapezoidVelocity(0.9)).toBeCloseTo(peak / 2, 12)
  })
  it('turunan numerik dp/dt = v(t) dan luas di bawah v = 1 (jarak & durasi total tetap)', () => {
    const h = 1e-6
    for (const t of [0.05, 0.15, 0.4, 0.6, 0.85, 0.95]) {
      const d = (trapezoidProgress(t + h) - trapezoidProgress(t - h)) / (2 * h)
      expect(d).toBeCloseTo(trapezoidVelocity(t), 5)
    }
    let area = 0
    const n = 100000
    for (let i = 0; i < n; i++) area += trapezoidVelocity((i + 0.5) / n) / n
    expect(area).toBeCloseTo(1, 4)
  })
  it('bukan linear: 10% waktu pertama hanya menempuh ~3% jarak', () => {
    expect(trapezoidProgress(0.1)).toBeCloseTo(0.03125, 6)
    expect(trapezoidProgress(0.1)).toBeLessThan(0.1)
  })
})

describe('Kecepatan aktuator analitik', () => {
  const mv = { direction: 'EXTEND' as const, travelMm: 280, durationMs: 6000, effectiveMs: 3000 }
  it('cruise = (jarak/durasi) x 1/(1-a) = 58.33 mm/s; retract bertanda negatif', () => {
    expect(actuatorVelocityMmS(mv)).toBeCloseTo((280 / 6) * trapezoidPeakVelocity(), 9)
    expect(actuatorVelocityMmS({ ...mv, direction: 'RETRACT' })).toBeCloseTo(-(280 / 6) * trapezoidPeakVelocity(), 9)
  })
  it('speedFactor 0.5 -> kecepatan setengah; diam di awal/akhir/di luar rentang/jarak 0', () => {
    expect(actuatorVelocityMmS({ ...mv, speedFactor: 0.5 })).toBeCloseTo(actuatorVelocityMmS(mv) / 2, 9)
    expect(actuatorVelocityMmS({ ...mv, effectiveMs: 0 })).toBe(0)
    expect(actuatorVelocityMmS({ ...mv, effectiveMs: 6000 })).toBe(0)
    expect(actuatorVelocityMmS({ ...mv, effectiveMs: 9000 })).toBe(0)
    expect(actuatorVelocityMmS({ ...mv, travelMm: 0 })).toBe(0)
    expect(actuatorVelocityMmS({ ...mv, durationMs: 0 })).toBe(0)
  })
  it('integral kecepatan sepanjang durasi = jarak tempuh (konsisten dengan posisi)', () => {
    let dist = 0; const dt = 1
    for (let t = 0; t < 6000; t += dt) dist += (actuatorVelocityMmS({ ...mv, effectiveMs: t + 0.5 }) * dt) / 1000
    expect(dist).toBeCloseTo(280, 1)
  })
})
