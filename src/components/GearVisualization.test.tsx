import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { DEFAULT_GEOMETRY, solveFromStroke } from '../domain/kinematics'
import { MAX_ACTUATOR_STROKE_MM } from '../types/landingGear'
import GearVisualization from './GearVisualization'

afterEach(cleanup)

const G = DEFAULT_GEOMETRY

// Konstanta gambar (harus sama dengan GearVisualization.tsx).
const BARREL_OFFSET = 10
const BARREL_LENGTH = 60
const ROD_END_LENGTH = 16
const BARREL_END = G.actuatorBase.y + BARREL_OFFSET + BARREL_LENGTH
const ROD_START = BARREL_END + 2

const POSITIONS = [0, 5, 10, 25, 40, 50, 60, 75, 90, 95, 100]

const poseAt = (position: number) =>
  solveFromStroke((position / 100) * MAX_ACTUATOR_STROKE_MM)

function part(container: HTMLElement, name: string): Element {
  const el = container.querySelector(`[data-part="${name}"]`)

  if (!el) throw new Error(`elemen data-part="${name}" tidak ditemukan`)

  return el
}

const num = (el: Element, attr: string) => Number(el.getAttribute(attr))

const lineLength = (el: Element) =>
  Math.hypot(num(el, 'x2') - num(el, 'x1'), num(el, 'y2') - num(el, 'y1'))

// "translate(235 125) rotate(-90)" -> -90
function strutRotation(el: Element): number {
  const m = /rotate\((-?[\d.e+-]+)\)/.exec(el.getAttribute('transform') ?? '')

  if (!m) throw new Error('rotate() tidak ditemukan pada strut')

  return Number(m[1])
}

// "rotate(a cx cy)" -> { a, cx, cy }
function actuatorRotation(el: Element) {
  const m = /rotate\((-?[\d.e+-]+) (-?[\d.e+-]+) (-?[\d.e+-]+)\)/.exec(
    el.getAttribute('transform') ?? '',
  )

  if (!m) throw new Error('rotate(a cx cy) tidak ditemukan pada silinder')

  return { a: Number(m[1]), cx: Number(m[2]), cy: Number(m[3]) }
}

// Titik lokal silinder (tegak) -> koordinat gambar, memakai transform yang benar-benar dirender.
function rotated(container: HTMLElement, lx: number, ly: number) {
  const { a, cx, cy } = actuatorRotation(part(container, 'actuator'))
  const rad = (a * Math.PI) / 180
  const dx = lx - cx
  const dy = ly - cy

  return {
    x: cx + dx * Math.cos(rad) - dy * Math.sin(rad),
    y: cy + dx * Math.sin(rad) + dy * Math.cos(rad),
  }
}

const hudValue = (container: HTMLElement, label: string) => {
  const item = Array.from(container.querySelectorAll('.gear-hud-item')).find(
    (el) => el.querySelector('.gear-label')?.textContent === label,
  )

  return item?.querySelector('strong')?.textContent
}

const draw = (position: number, props: { actuatorStrokeMm?: number; sensedAngleDeg?: number } = {}) =>
  render(<GearVisualization position={position} status="STOPPED" {...props} />)

describe('GearVisualization: mekanisme rigid dari solver (diukur dari koordinat SVG)', () => {
  it('panjang upper arm dan lower arm di SVG KONSTAN di semua posisi', () => {
    for (const p of POSITIONS) {
      const { container, unmount } = draw(p)

      expect(lineLength(part(container, 'upper-arm')), `upper @${p}%`).toBeCloseTo(G.upperArm, 6)
      expect(lineLength(part(container, 'lower-arm')), `lower @${p}%`).toBeCloseTo(G.lowerArm, 6)

      unmount()
    }
  })

  it('knee dan sambungan strut di SVG sama dengan pose solver', () => {
    for (const p of POSITIONS) {
      const pose = poseAt(p)
      const { container, unmount } = draw(p)

      const upper = part(container, 'upper-arm')
      const lower = part(container, 'lower-arm')
      const knee = part(container, 'knee')
      const joint = part(container, 'strut-joint')

      expect(num(upper, 'x1')).toBe(G.anchor.x)
      expect(num(upper, 'x2')).toBeCloseTo(pose.knee.x, 9)
      expect(num(upper, 'y2')).toBeCloseTo(pose.knee.y, 9)
      expect(num(lower, 'x2')).toBeCloseTo(pose.strutJoint.x, 9)
      expect(num(lower, 'y2')).toBeCloseTo(pose.strutJoint.y, 9)
      expect(num(knee, 'cx')).toBeCloseTo(pose.knee.x, 9)
      expect(num(joint, 'cy')).toBeCloseTo(pose.strutJoint.y, 9)

      unmount()
    }
  })

  it('strut berputar sebesar sudut solver (bukan rumus linear lama)', () => {
    for (const p of POSITIONS) {
      const { container, unmount } = draw(p)

      expect(strutRotation(part(container, 'strut')), `@${p}%`).toBeCloseTo(-poseAt(p).angleDeg, 9)

      unmount()
    }

    // Titik yang membedakan solver dari model linear lama: 25% stroke.
    const { container } = draw(25)
    expect(-strutRotation(part(container, 'strut'))).toBeGreaterThan(78)
  })

  it('silinder berputar di eye: ujung rod (setelah rotasi) tepat berada di knee', () => {
    for (const p of POSITIONS) {
      const pose = poseAt(p)
      const { container, unmount } = draw(p)

      const { a, cx, cy } = actuatorRotation(part(container, 'actuator'))
      const rad = (a * Math.PI) / 180

      // Ujung silinder dalam koordinat lokal (tegak lurus ke bawah dari eye).
      const dx = G.actuatorBase.x - cx
      const dy = G.actuatorBase.y + pose.actuatorLength - cy

      // Rumus rotate() SVG.
      const worldX = cx + dx * Math.cos(rad) - dy * Math.sin(rad)
      const worldY = cy + dx * Math.sin(rad) + dy * Math.cos(rad)

      expect(worldX, `x @${p}%`).toBeCloseTo(pose.knee.x, 6)
      expect(worldY, `y @${p}%`).toBeCloseTo(pose.knee.y, 6)

      // Pusat rotasi = eye belakang yang tetap.
      expect(cx).toBe(G.actuatorBase.x)
      expect(cy).toBe(G.actuatorBase.y)

      unmount()
    }
  })

  it('silinder miring (tidak lagi selalu vertikal)', () => {
    const rot = (p: number) => {
      const { container, unmount } = draw(p)
      const a = actuatorRotation(part(container, 'actuator')).a

      unmount()

      return a
    }

    expect(rot(0)).toBeGreaterThan(15)
    expect(rot(100)).toBeGreaterThan(2)
    expect(rot(0)).toBeGreaterThan(rot(100))
  })

  it('panjang rod = panjang silinder solver dikurangi bagian tetap', () => {
    for (const p of POSITIONS) {
      const pose = poseAt(p)
      const { container, unmount } = draw(p)

      const expected = G.actuatorBase.y + pose.actuatorLength - ROD_END_LENGTH - ROD_START

      expect(num(part(container, 'rod'), 'height'), `@${p}%`).toBeCloseTo(expected, 9)
      expect(expected).toBeGreaterThan(0)

      unmount()
    }
  })

  it('barrel 60 unit (dipendekkan dari 72 agar muat di panjang minimum silinder)', () => {
    const { container } = draw(50)
    const barrel = container.querySelector('rect[width="30"][fill="url(#gearMetal)"]')

    expect(barrel?.getAttribute('height')).toBe(String(BARREL_LENGTH))
  })

  it('ujung selang tetap menempel di bracket rangka; pangkalnya ikut berputar', () => {
    const fixedEnds = new Set([
      `${G.actuatorBase.x + 46} ${G.actuatorBase.y - 13}`,
      `${G.actuatorBase.x - 46} ${G.actuatorBase.y - 13}`,
    ])

    const startsAt = (p: number) => {
      const { container, unmount } = draw(p)
      const hoses = Array.from(container.querySelectorAll('path')).filter((el) => /^M .* C /.test(el.getAttribute('d') ?? ''))

      expect(hoses).toHaveLength(4)

      for (const h of hoses) {
        const nums = (h.getAttribute('d') ?? '').match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g)!.map(Number)

        expect(fixedEnds.has(`${nums[nums.length - 2]} ${nums[nums.length - 1]}`), `ujung selang @${p}%`).toBe(true)
      }

      const start = (hoses[0].getAttribute('d') ?? '').match(/^M (\S+) (\S+)/)!
      unmount()

      return [Number(start[1]), Number(start[2])]
    }

    const [x0, y0] = startsAt(0)
    const [x100, y100] = startsAt(100)

    // Port belakang bergeser mengikuti rotasi barrel antara posisi simpan dan turun.
    expect(Math.hypot(x0 - x100, y0 - y100)).toBeGreaterThan(3)
  })

  it('pangkal dan titik kontrol selang = posisi port setelah barrel berputar (bukan sekadar bergeser)', () => {
    const hx = G.actuatorBase.x
    const barrelTop = G.actuatorBase.y + BARREL_OFFSET

    // [indeks path, port lokal, kontrol-1 lokal, kontrol-2 lokal]
    const hoseSpecs: Array<[number, [number, number], [number, number], [number, number]]> = [
      [0, [hx + 23, barrelTop + 12], [hx + 40, barrelTop + 12], [hx + 46, barrelTop - 4]],
      [1, [hx + 23, barrelTop + 12], [hx + 40, barrelTop + 12], [hx + 46, barrelTop - 4]],
      [2, [hx - 23, BARREL_END - 20], [hx - 40, BARREL_END - 20], [hx - 46, BARREL_END - 40]],
      [3, [hx - 23, BARREL_END - 20], [hx - 40, BARREL_END - 20], [hx - 46, BARREL_END - 40]],
    ]

    for (const p of POSITIONS) {
      const { container, unmount } = draw(p)
      const hoses = Array.from(container.querySelectorAll('path')).filter((el) => /^M .* C /.test(el.getAttribute('d') ?? ''))

      for (const [i, port, c1, c2] of hoseSpecs) {
        const n = (hoses[i].getAttribute('d') ?? '').match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g)!.map(Number)

        for (const [k, local] of [[0, port], [2, c1], [4, c2]] as const) {
          const w = rotated(container, local[0], local[1])

          expect(n[k], `selang ${i} x[${k}] @${p}%`).toBeCloseTo(w.x, 6)
          expect(n[k + 1], `selang ${i} y[${k}] @${p}%`).toBeCloseTo(w.y, 6)
        }
      }

      unmount()
    }
  })

  it('label HYD ACTUATOR menempel pada barrel yang berputar (leader dan teks ikut bergeser)', () => {
    const hx = G.actuatorBase.x
    const barrelTop = G.actuatorBase.y + BARREL_OFFSET

    const ys: number[] = []

    for (const p of [0, 50, 100]) {
      const { container, unmount } = draw(p)

      const leader = Array.from(container.querySelectorAll('line.gear-svg-leader')).find(
        (el) => num(el, 'x2') === hx + 66,
      )!
      const label = Array.from(container.querySelectorAll('text.gear-svg-label')).find(
        (el) => el.textContent === 'HYD ACTUATOR',
      )!

      const expected = rotated(container, hx + 18, barrelTop + 30)

      expect(num(leader, 'x1'), `x1 @${p}%`).toBeCloseTo(expected.x, 6)
      expect(num(leader, 'y1'), `y1 @${p}%`).toBeCloseTo(expected.y, 6)
      expect(num(leader, 'y2')).toBeCloseTo(expected.y, 6)
      expect(num(label, 'x')).toBe(hx + 72)
      expect(num(label, 'y')).toBeCloseTo(expected.y + 5, 6)

      ys.push(expected.y)
      unmount()
    }

    // Posisi label benar-benar berubah mengikuti rotasi (bukan tetap di tempat lama).
    expect(Math.abs(ys[0] - ys[2])).toBeGreaterThan(0.5)
  })

  it('posisi di luar rentang dijepit; tidak ada NaN di seluruh atribut SVG', () => {
    for (const p of [-10, 150]) {
      const { container, unmount } = draw(p)

      for (const el of Array.from(container.querySelectorAll('*'))) {
        for (const attr of Array.from(el.attributes)) {
          expect(attr.value, `<${el.tagName.toLowerCase()} ${attr.name}> @${p}`).not.toContain('NaN')
        }
      }

      expect(lineLength(part(container, 'upper-arm'))).toBeCloseTo(G.upperArm, 6)

      unmount()
    }
  })

  it('label solver kini benar', () => {
    const { container } = draw(50)

    expect(container.textContent).toContain('KINEMATIC SOLVER ACTIVE')
  })
})

describe('GearVisualization: HUD menampilkan nilai SENSOR, gambar menampilkan kondisi NYATA', () => {
  it('sensor sehat (tanpa prop): HUD = solver, tanpa tag', () => {
    const { container } = draw(50)
    const pose = poseAt(50)

    expect(hudValue(container, 'STRUT ANGLE')).toBe(`${pose.angleDeg.toFixed(1)}°`)
    expect(hudValue(container, 'STROKE')).toBe(`${pose.strokeMm.toFixed(1)} mm`)
    expect(container.querySelector('.gear-sensor-flag')).toBeNull()
  })

  it('sensor rusak: HUD pakai nilai sensor + tag SENSOR != ACTUAL, tetapi gambar TETAP nyata', () => {
    const healthy = draw(50)
    const healthyKnee = part(healthy.container, 'knee').getAttribute('cx')
    const healthyRot = part(healthy.container, 'strut').getAttribute('transform')
    healthy.unmount()

    const { container } = draw(50, { actuatorStrokeMm: 0, sensedAngleDeg: 90 })

    expect(hudValue(container, 'STRUT ANGLE')).toBe('90.0°')
    expect(hudValue(container, 'STROKE')).toBe('0.0 mm')

    const flag = container.querySelector('.gear-sensor-flag')

    expect(flag?.textContent).toBe('SENSOR ≠ ACTUAL')
    expect(flag?.getAttribute('role')).toBe('status')

    // Gambar tidak berubah oleh nilai sensor.
    expect(part(container, 'knee').getAttribute('cx')).toBe(healthyKnee)
    expect(part(container, 'strut').getAttribute('transform')).toBe(healthyRot)
  })

  it('tag muncul hanya jika selisih melebihi toleransi 0.5', () => {
    const pose = poseAt(50)

    const within = draw(50, { actuatorStrokeMm: pose.strokeMm + 0.3, sensedAngleDeg: pose.angleDeg + 0.3 })
    expect(within.container.querySelector('.gear-sensor-flag')).toBeNull()
    within.unmount()

    const strokeOff = draw(50, { actuatorStrokeMm: pose.strokeMm + 0.6, sensedAngleDeg: pose.angleDeg })
    expect(strokeOff.container.querySelector('.gear-sensor-flag')).not.toBeNull()
    strokeOff.unmount()

    const angleOff = draw(50, { actuatorStrokeMm: pose.strokeMm, sensedAngleDeg: pose.angleDeg + 0.6 })
    expect(angleOff.container.querySelector('.gear-sensor-flag')).not.toBeNull()
  })

  it('tag tidak menambah item pada grid HUD (4 kolom tidak bergeser)', () => {
    const { container } = draw(50, { actuatorStrokeMm: 0, sensedAngleDeg: 90 })

    expect(container.querySelectorAll('.gear-visualization__hud .gear-hud-item')).toHaveLength(4)
    expect(container.querySelector('.gear-canvas .gear-sensor-flag')).not.toBeNull()
  })
})