// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  DEFAULT_GEOMETRY,
  KINEMATICS,
  angleFromStroke,
  createKinematics,
  solveFromAngle,
  solveFromStroke,
  strokeFromAngle,
} from './kinematics'
import type { KinematicGeometry, Point } from './kinematics'

const MAX = DEFAULT_GEOMETRY.maxStrokeMm
const dist = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y)

// Cuplikan stroke merata dari 0 sampai MAX (inklusif).
const strokes = (n: number) => Array.from({ length: n + 1 }, (_, i) => (i / n) * MAX)

describe('Geometri default', () => {
  const g = DEFAULT_GEOMETRY

  it('memiliki margin aman sebelum link lurus/terlipat penuh di kedua ujung', () => {
    const joint = (deg: number): Point => ({
      x: g.pivot.x + Math.sin((deg * Math.PI) / 180) * g.braceDistance,
      y: g.pivot.y + Math.cos((deg * Math.PI) / 180) * g.braceDistance,
    })

    // Posisi turun: rantai A-K-S tidak boleh sudah lurus sempurna.
    expect(g.upperArm + g.lowerArm - dist(g.anchor, joint(0))).toBeGreaterThanOrEqual(0.5)
    // Posisi simpan: tidak boleh sudah terlipat sempurna.
    expect(dist(g.anchor, joint(90)) - Math.abs(g.upperArm - g.lowerArm)).toBeGreaterThanOrEqual(5)
  })

  it('seluruh rentang sudut 0..90 terjangkau (tidak ada pose yang di-clamp)', () => {
    for (let a = 0; a <= 90; a += 0.1) {
      expect(solveFromAngle(a).reachable, `sudut ${a}`).toBe(true)
    }
  })

  it('silinder lebih panjang saat turun daripada saat simpan; skala unit/mm masuk akal', () => {
    expect(KINEMATICS.downActuatorLength).toBeGreaterThan(KINEMATICS.stowedActuatorLength)
    expect(KINEMATICS.unitsPerMm).toBeGreaterThan(0.45)
    expect(KINEMATICS.unitsPerMm).toBeLessThan(0.47)
    expect(KINEMATICS.downActuatorLength - KINEMATICS.stowedActuatorLength).toBeCloseTo(
      KINEMATICS.unitsPerMm * MAX,
      9,
    )
  })
})

describe('Batas dan input tidak valid', () => {
  it('stroke 0 -> sudut 90 (simpan); stroke penuh -> sudut 0 (turun), tepat', () => {
    expect(angleFromStroke(0)).toBe(90)
    expect(angleFromStroke(MAX)).toBe(0)
    expect(solveFromStroke(0).strokeMm).toBe(0)
    expect(solveFromStroke(MAX).strokeMm).toBe(MAX)
  })

  it('sudut 90 -> stroke 0 dan sudut 0 -> stroke penuh', () => {
    expect(strokeFromAngle(90)).toBeCloseTo(0, 9)
    expect(strokeFromAngle(0)).toBeCloseTo(MAX, 9)
  })

  it('di luar rentang dijepit ke ujung', () => {
    expect(angleFromStroke(-50)).toBe(90)
    expect(angleFromStroke(MAX + 500)).toBe(0)
    expect(solveFromAngle(-30).angleDeg).toBe(0)
    expect(solveFromAngle(250).angleDeg).toBe(90)
  })

  it('NaN / Infinity diperlakukan sebagai 0 (posisi simpan) dan tidak menghasilkan NaN', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const p = solveFromStroke(bad)
      expect(p.angleDeg).toBe(90)
      expect(Number.isFinite(p.knee.x) && Number.isFinite(p.knee.y)).toBe(true)
      expect(solveFromAngle(bad).angleDeg).toBe(0)
    }
  })
})

describe('Invarian mekanisme RIGID', () => {
  it('panjang upper arm, lower arm, strut joint, dan strut KONSTAN di seluruh langkah', () => {
    const g = DEFAULT_GEOMETRY

    for (const s of strokes(1000)) {
      const p = solveFromStroke(s)

      expect(dist(g.anchor, p.knee), `upper @${s}`).toBeCloseTo(g.upperArm, 8)
      expect(dist(p.knee, p.strutJoint), `lower @${s}`).toBeCloseTo(g.lowerArm, 8)
      expect(dist(g.pivot, p.strutJoint), `joint @${s}`).toBeCloseTo(g.braceDistance, 8)
      expect(dist(g.pivot, p.wheelCenter), `strut @${s}`).toBeCloseTo(g.strutLength, 8)

      expect(p.upperArmLength).toBeCloseTo(g.upperArm, 8)
      expect(p.lowerArmLength).toBeCloseTo(g.lowerArm, 8)
    }
  })

  it('panjang silinder = fungsi LINEAR dari stroke (stroke mm benar-benar langkah silinder)', () => {
    for (const s of strokes(280)) {
      const p = solveFromStroke(s)

      expect(p.actuatorLength, `@${s}`).toBeCloseTo(
        KINEMATICS.stowedActuatorLength + s * KINEMATICS.unitsPerMm,
        6,
      )
    }
  })

  it('sudut menurun monoton dari 90 ke 0 seiring stroke bertambah', () => {
    let prev = Number.POSITIVE_INFINITY

    for (const s of strokes(2800)) {
      const a = angleFromStroke(s)

      expect(a).toBeLessThanOrEqual(prev + 1e-9)
      prev = a
    }

    expect(angleFromStroke(0)).toBe(90)
    expect(angleFromStroke(MAX)).toBe(0)
  })

  it('knee bergerak kontinu (tidak ada loncatan cabang) dan cabang perpotongan konsisten', () => {
    const g = DEFAULT_GEOMETRY
    let prev = solveFromStroke(0)
    let sign = 0

    for (let i = 1; i <= 2800; i++) {
      const p = solveFromStroke(i * 0.1)

      expect(dist(p.knee, prev.knee), `@${i * 0.1}`).toBeLessThan(0.15)
      prev = p

      // Tanda silang (S-A) x (K-A) harus tetap: knee selalu di sisi garis A-S yang sama.
      const cross =
        (p.strutJoint.x - g.anchor.x) * (p.knee.y - g.anchor.y) -
        (p.strutJoint.y - g.anchor.y) * (p.knee.x - g.anchor.x)

      if (sign === 0) sign = Math.sign(cross)
      expect(Math.sign(cross), `@${i * 0.1}`).toBe(sign)
    }
  })
})

describe('Round-trip stroke <-> sudut', () => {
  it('sudut -> stroke -> sudut', () => {
    for (let a = 1; a <= 89; a += 1) {
      expect(angleFromStroke(strokeFromAngle(a)), `sudut ${a}`).toBeCloseTo(a, 6)
    }
  })

  it('stroke -> sudut -> stroke', () => {
    for (let s = 1; s <= 279; s += 1) {
      expect(strokeFromAngle(angleFromStroke(s)), `stroke ${s}`).toBeCloseTo(s, 5)
    }
  })

  it('pose dari sudut dan dari stroke yang sesuai identik', () => {
    const a = solveFromAngle(33)
    const b = solveFromStroke(a.strokeMm)

    expect(b.angleDeg).toBeCloseTo(33, 6)
    expect(dist(a.knee, b.knee)).toBeLessThan(1e-6)
  })
})

describe('Sifat toggle (gerak halus di ujung)', () => {
  it('25% stroke pertama dan terakhir hanya menggerakkan strut < ~14 derajat; 50% tengah > 60', () => {
    const quarter = MAX * 0.25

    expect(90 - angleFromStroke(quarter)).toBeLessThan(14)
    expect(angleFromStroke(MAX - quarter)).toBeLessThan(14)
    expect(angleFromStroke(quarter) - angleFromStroke(MAX - quarter)).toBeGreaterThan(60)
  })

  it('1 mm stroke terakhir menjelang turun hanya menggeser strut < 0.1 derajat (soft landing)', () => {
    expect(angleFromStroke(MAX - 1)).toBeLessThan(0.1)
  })

  it('strut berayun lebih cepat di tengah daripada di kedua ujung (derajat per mm stroke)', () => {
    const rate = (from: number) => Math.abs(angleFromStroke(from + 1) - angleFromStroke(from))

    expect(rate(MAX / 2)).toBeGreaterThan(rate(5) * 2)
    expect(rate(MAX / 2)).toBeGreaterThan(rate(MAX - 10) * 2)
  })
})

describe('Silinder berputar di basisnya', () => {
  it('kemiringan silinder monoton naik dan tetap dalam rentang yang wajar', () => {
    let prev = Number.NEGATIVE_INFINITY

    for (const s of strokes(1000)) {
      const tilt = solveFromStroke(s).actuatorTiltDeg

      expect(tilt).toBeGreaterThanOrEqual(prev - 1e-9)
      expect(tilt).toBeGreaterThan(-22)
      expect(tilt).toBeLessThan(-3)
      prev = tilt
    }
  })

  it('seluruh titik mekanisme berhingga dan berada dalam envelope gambar', () => {
    for (const s of strokes(1000)) {
      const p = solveFromStroke(s)

      for (const q of [p.knee, p.strutJoint, p.wheelCenter]) {
        expect(Number.isFinite(q.x) && Number.isFinite(q.y)).toBe(true)
        expect(q.x).toBeGreaterThan(200)
        expect(q.x).toBeLessThan(520)
        expect(q.y).toBeGreaterThan(50)
        expect(q.y).toBeLessThan(400)
      }
    }
  })
})

describe('createKinematics: dimensi lain (mis. dimensi rig nyata)', () => {
  it('skala seragam semua panjang/titik tidak mengubah hubungan stroke -> sudut', () => {
    const k = 2.5
    const g = DEFAULT_GEOMETRY
    const scale = (p: Point): Point => ({ x: p.x * k, y: p.y * k })

    const scaled = createKinematics({
      ...g,
      pivot: scale(g.pivot),
      anchor: scale(g.anchor),
      actuatorBase: scale(g.actuatorBase),
      strutLength: g.strutLength * k,
      braceDistance: g.braceDistance * k,
      upperArm: g.upperArm * k,
      lowerArm: g.lowerArm * k,
    })

    for (const s of strokes(40)) {
      expect(scaled.angleFromStroke(s), `stroke ${s}`).toBeCloseTo(angleFromStroke(s), 6)
    }

    expect(scaled.unitsPerMm).toBeCloseTo(KINEMATICS.unitsPerMm * k, 9)
  })

  it('kneeSide = -1 memberi cabang cermin, tetapi link tetap rigid', () => {
    const mirrored: KinematicGeometry = { ...DEFAULT_GEOMETRY, kneeSide: -1 }
    const k = createKinematics(mirrored)
    const p = k.solveFromAngle(40)
    const q = solveFromAngle(40)

    expect(dist(p.knee, q.knee)).toBeGreaterThan(1)
    expect(p.upperArmLength).toBeCloseTo(mirrored.upperArm, 8)
    expect(p.lowerArmLength).toBeCloseTo(mirrored.lowerArm, 8)
  })

  it('geometri terlalu pendek (tak terjangkau): reachable=false, tetap berhingga, upper arm tetap rigid', () => {
    const short = createKinematics({ ...DEFAULT_GEOMETRY, upperArm: 20, lowerArm: 20 })

    for (let a = 0; a <= 90; a += 15) {
      const p = short.solveFromAngle(a)

      expect(p.reachable, `sudut ${a}`).toBe(false)
      expect(Number.isFinite(p.knee.x) && Number.isFinite(p.knee.y)).toBe(true)
      expect(Number.isFinite(p.strokeMm)).toBe(true)
      // Di-clamp ke "lurus penuh": link yang tersisa tidak boleh memanjang.
      expect(p.upperArmLength, `sudut ${a}`).toBeCloseTo(20, 8)
    }

    expect(Number.isFinite(short.angleFromStroke(100))).toBe(true)
  })

  it('geometri terlalu panjang (terlipat tak mungkin): reachable=false dan upper arm tetap rigid', () => {
    const long = createKinematics({ ...DEFAULT_GEOMETRY, upperArm: 300, lowerArm: 20 })

    for (let a = 0; a <= 90; a += 15) {
      const p = long.solveFromAngle(a)

      expect(p.reachable, `sudut ${a}`).toBe(false)
      expect(Number.isFinite(p.knee.x) && Number.isFinite(p.knee.y)).toBe(true)
      expect(p.upperArmLength, `sudut ${a}`).toBeCloseTo(300, 8)
    }
  })

  it('stroke maksimum 0 tidak menyebabkan pembagian nol', () => {
    const k = createKinematics({ ...DEFAULT_GEOMETRY, maxStrokeMm: 0 })

    expect(k.unitsPerMm).toBe(0)
    expect(Number.isFinite(k.angleFromStroke(10))).toBe(true)
  })
})
