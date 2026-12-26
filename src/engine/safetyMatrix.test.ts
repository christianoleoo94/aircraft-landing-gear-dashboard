// @vitest-environment node
import { describe, expect, it } from 'vitest'

import {
  deriveAlerts,
  detectPositionDisagree,
} from '../controllers/landingGearController'
import { HYD_LEAK_BAR, HYD_OPERATING_BAR } from '../domain/hydraulics'
import {
  FULL_EXTEND_DURATION_MS,
  FULL_RETRACT_DURATION_MS,
  GEAR_OPERATING_SPEED_LIMIT_KT,
  TRANSIT_TIMEOUT_EXTEND_MS,
  TRANSIT_TIMEOUT_RETRACT_MS,
} from '../types/landingGear'
import { deriveTelemetry } from './deriveTelemetry'
import { createSimulationEngine } from './simulationEngine'

function createHarness() {
  let clockMs = 10_000
  let wallMs = 1_700_000_000_000

  const engine = createSimulationEngine({
    now: () => clockMs,
    wallClock: () => wallMs,
  })

  const advance = (ms: number, stepMs = 25) => {
    let remaining = ms
    while (remaining > 0) {
      const step = Math.min(stepMs, remaining)
      clockMs += step
      wallMs += step
      engine.tick()
      remaining -= step
    }
  }

  const snap = () => engine.getSnapshot()
  const state = () => snap().state
  const telemetry = () => {
    const s = snap()
    return deriveTelemetry(s.state, s.hydraulics)
  }

  return {
    engine,
    advance,
    snap,
    state,
    telemetry,
    alerts: () => deriveAlerts(state()),
  }
}

describe('Safety Matrix (S1 - S13) dengan jam eksternal `now`', () => {
  it('S1: perintah ditolak saat sudah di posisi tujuan', () => {
    const h = createHarness()

    expect(h.state().status).toBe('EXTENDED')
    expect(h.state().position).toBe(100)

    const extendAtDown = h.engine.execute('EXTEND')
    expect(extendAtDown.accepted).toBe(false)
    expect(extendAtDown.reason).toContain('ALREADY FULLY EXTENDED')
    expect(h.state().status).toBe('EXTENDED')

    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(FULL_RETRACT_DURATION_MS)
    expect(h.state().status).toBe('RETRACTED')
    expect(h.state().position).toBe(0)

    const retractAtUp = h.engine.execute('RETRACT')
    expect(retractAtUp.accepted).toBe(false)
    expect(retractAtUp.reason).toContain('ALREADY FULLY RETRACTED')
    expect(h.state().status).toBe('RETRACTED')
  })

  it('S2: perintah berlawanan ditolak saat bergerak', () => {
    const h = createHarness()

    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(1500)
    expect(h.state().status).toBe('RETRACTING')

    const oppositeExtend = h.engine.execute('EXTEND')
    expect(oppositeExtend.accepted).toBe(false)
    expect(oppositeExtend.reason).toContain('MOVEMENT INTERLOCK ACTIVE')
    expect(h.state().status).toBe('RETRACTING')

    expect(h.engine.execute('STOP').accepted).toBe(true)
    expect(h.engine.execute('EXTEND').accepted).toBe(true)
    h.advance(500)
    expect(h.state().status).toBe('EXTENDING')

    const oppositeRetract = h.engine.execute('RETRACT')
    expect(oppositeRetract.accepted).toBe(false)
    expect(oppositeRetract.reason).toContain('MOVEMENT INTERLOCK ACTIVE')
    expect(h.state().status).toBe('EXTENDING')
  })

  it('S3: STOP menahan posisi di tengah langkah', () => {
    const h = createHarness()

    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(3000)
    expect(h.state().status).toBe('RETRACTING')

    expect(h.engine.execute('STOP').accepted).toBe(true)
    const stoppedPos = h.state().position
    expect(h.state().status).toBe('STOPPED')
    expect(stoppedPos).toBeGreaterThan(0)
    expect(stoppedPos).toBeLessThan(100)

    // Posisi tetap tertahan walau tick simulasi terus berjalan.
    h.advance(3000)
    expect(h.state().status).toBe('STOPPED')
    expect(h.state().position).toBe(stoppedPos)

    // Kedua arah tetap bisa dilanjutkan dari posisi tengah.
    expect(h.engine.execute('EXTEND').accepted).toBe(true)
    h.advance(FULL_EXTEND_DURATION_MS)
    expect(h.state().status).toBe('EXTENDED')
    expect(h.state().position).toBe(100)
  })

  it('S4: perintah berulang ditolak secara aman', () => {
    const h = createHarness()

    // STOP berulang saat sudah diam.
    expect(h.engine.execute('STOP').accepted).toBe(false)

    // RETRACT berulang saat sudah RETRACTING.
    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(4000)
    const repeatRetract = h.engine.execute('RETRACT')
    expect(repeatRetract.accepted).toBe(false)
    expect(repeatRetract.reason).toContain('MOVEMENT INTERLOCK ACTIVE')

    // EXTEND berulang saat sudah EXTENDING (dari posisi tengah).
    expect(h.engine.execute('STOP').accepted).toBe(true)
    expect(h.engine.execute('EXTEND').accepted).toBe(true)
    h.advance(200)
    expect(h.state().status).toBe('EXTENDING')
    const repeatExtend = h.engine.execute('EXTEND')
    expect(repeatExtend.accepted).toBe(false)
    expect(repeatExtend.reason).toContain('MOVEMENT INTERLOCK ACTIVE')

    // EMERGENCY_STOP berulang saat sudah EMERGENCY_STOPPED.
    expect(h.engine.execute('EMERGENCY_STOP').accepted).toBe(true)
    const repeatEstop = h.engine.execute('EMERGENCY_STOP')
    expect(repeatEstop.accepted).toBe(false)
    expect(repeatEstop.reason).toContain('RESET E-STOP REQUIRED')
  })

  it('S5: overspeed (> 250 kt) memblokir perintah gerak baru, batas 250 kt masih diizinkan', () => {
    const h = createHarness()

    h.engine.setAirspeed(GEAR_OPERATING_SPEED_LIMIT_KT)
    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(3000)
    expect(h.engine.execute('STOP').accepted).toBe(true)
    expect(h.state().status).toBe('STOPPED')

    h.engine.setAirspeed(GEAR_OPERATING_SPEED_LIMIT_KT + 1)
    const retractOver = h.engine.execute('RETRACT')
    expect(retractOver.accepted).toBe(false)
    expect(retractOver.reason).toContain('OVERSPEED')

    const extendOver = h.engine.execute('EXTEND')
    expect(extendOver.accepted).toBe(false)
    expect(extendOver.reason).toContain('OVERSPEED')

    // Jika kecepatan melonjak saat sedang transit, gerak tetap lanjut dan WARNING aktif.
    h.engine.setAirspeed(180)
    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(1000)
    h.engine.setAirspeed(280)
    expect(h.state().status).toBe('RETRACTING')
    expect(h.alerts().some((a) => a.id === 'GEAR_OVERSPEED' && a.level === 'WARNING')).toBe(true)
  })

  it('S6: E-STOP menghentikan gerak saat transit dan juga aktif saat diam', () => {
    // Saat bergerak
    const moving = createHarness()
    expect(moving.engine.execute('RETRACT').accepted).toBe(true)
    moving.advance(2500)
    const posBeforeEstop = moving.state().position

    expect(moving.engine.execute('EMERGENCY_STOP').accepted).toBe(true)
    expect(moving.state().status).toBe('EMERGENCY_STOPPED')
    expect(moving.state().emergencyLatched).toBe(true)
    moving.advance(2000)
    expect(moving.state().position).toBe(posBeforeEstop)
    expect(moving.engine.execute('EXTEND').accepted).toBe(false)
    expect(moving.engine.execute('RETRACT').accepted).toBe(false)

    // Saat diam
    const idle = createHarness()
    expect(idle.state().status).toBe('EXTENDED')
    expect(idle.engine.execute('EMERGENCY_STOP').accepted).toBe(true)
    expect(idle.state().status).toBe('EMERGENCY_STOPPED')
    expect(idle.state().emergencyLatched).toBe(true)
    expect(idle.engine.execute('RETRACT').accepted).toBe(false)
  })

  it('S7: RESET_ESTOP melepas latch E-STOP tanpa menghapus latch ERROR yang ada', () => {
    const h = createHarness()

    // Skenario normal (tanpa ERROR latch)
    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(2000)
    expect(h.engine.execute('EMERGENCY_STOP').accepted).toBe(true)
    expect(h.engine.execute('RESET_ESTOP').accepted).toBe(true)
    expect(h.state().emergencyLatched).toBe(false)
    expect(h.state().status).toBe('STOPPED')
    expect(h.engine.execute('EXTEND').accepted).toBe(true)
    h.advance(FULL_EXTEND_DURATION_MS)

    // Skenario saat ada ERROR latch sebelum E-STOP
    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(1000)
    h.engine.injectFault('ACTUATOR_JAM')
    expect(h.state().status).toBe('ERROR')
    expect(h.state().errorLatched).toBe(true)

    expect(h.engine.execute('EMERGENCY_STOP').accepted).toBe(true)
    expect(h.state().status).toBe('EMERGENCY_STOPPED')

    // OPERATOR_RESET ditolak sebelum RESET_ESTOP
    expect(h.engine.execute('OPERATOR_RESET').accepted).toBe(false)

    // RESET_ESTOP mengembalikan status ke ERROR (errorLatched tetap true)
    expect(h.engine.execute('RESET_ESTOP').accepted).toBe(true)
    expect(h.state().emergencyLatched).toBe(false)
    expect(h.state().errorLatched).toBe(true)
    expect(h.state().status).toBe('ERROR')
  })

  it('S8: ACTUATOR_JAM saat bergerak memicu latch ERROR dan memblokir perintah gerak', () => {
    const h = createHarness()

    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(1500)
    const posAtJam = h.state().position

    h.engine.injectFault('ACTUATOR_JAM')
    expect(h.state().status).toBe('ERROR')
    expect(h.state().errorLatched).toBe(true)

    h.advance(2000)
    expect(h.state().position).toBe(posAtJam)

    const cmdWhileJam = h.engine.execute('EXTEND')
    expect(cmdWhileJam.accepted).toBe(false)
    expect(cmdWhileJam.reason).toContain('ACTUATOR JAM')
  })

  it('S9: OPERATOR_RESET ditolak selama fault penyebab masih aktif dan berhasil setelah dibersihkan', () => {
    const h = createHarness()

    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(1500)
    h.engine.injectFault('ACTUATOR_JAM')
    expect(h.state().errorLatched).toBe(true)

    // Ditolak selama ACTUATOR_JAM aktif
    const refused = h.engine.execute('OPERATOR_RESET')
    expect(refused.accepted).toBe(false)
    expect(refused.reason).toContain('ACTUATOR JAM STILL ACTIVE')
    expect(h.state().errorLatched).toBe(true)

    // Setelah fault dibersihkan, latch ERROR masih bertahan sampai OPERATOR_RESET
    h.engine.clearFault('ACTUATOR_JAM')
    expect(h.state().errorLatched).toBe(true)
    expect(h.engine.execute('EXTEND').accepted).toBe(false)

    expect(h.engine.execute('OPERATOR_RESET').accepted).toBe(true)
    expect(h.state().errorLatched).toBe(false)
    expect(h.state().status).toBe('STOPPED')
    expect(h.engine.execute('EXTEND').accepted).toBe(true)
  })

  it('S10: HYD_PRESSURE_LOW memblokir gerak saat diam dan menghentikan gerak saat transit', () => {
    const h = createHarness()

    // Saat diam
    h.engine.injectFault('HYD_PRESSURE_LOW')
    const blockedRetract = h.engine.execute('RETRACT')
    expect(blockedRetract.accepted).toBe(false)
    expect(blockedRetract.reason).toContain('HYD PRESSURE LOW')

    h.engine.clearFault('HYD_PRESSURE_LOW')
    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(2000)
    expect(h.telemetry().pressureBar).toBeGreaterThan(HYD_LEAK_BAR + 20)

    // Saat bergerak: berhenti ke STOPPED & tekanan meluruh menuju HYD_LEAK_BAR
    h.engine.injectFault('HYD_PRESSURE_LOW')
    expect(h.state().status).toBe('STOPPED')
    h.advance(10000)
    expect(h.telemetry().pressureBar).toBeLessThanOrEqual(HYD_OPERATING_BAR)
    expect(h.telemetry().pressureBar).toBeCloseTo(HYD_LEAK_BAR, 1)
  })

  it('S11: TRANSIT_TIMEOUT menghentikan gerak dan me-latch ERROR saat transit melampaui batas waktu', () => {
    const h = createHarness()

    h.engine.injectFault('ACTUATOR_SLOW')
    expect(h.engine.execute('RETRACT').accepted).toBe(true)

    // Sebelum 11 detik, masih bergerak
    h.advance(TRANSIT_TIMEOUT_RETRACT_MS - 500)
    expect(h.state().status).toBe('RETRACTING')
    expect(h.state().detectedFaults.TRANSIT_TIMEOUT).toBe(false)

    // Melewati 11 detik -> TRANSIT_TIMEOUT tripped
    h.advance(600)
    expect(h.state().status).toBe('ERROR')
    expect(h.state().errorLatched).toBe(true)
    expect(h.state().detectedFaults.TRANSIT_TIMEOUT).toBe(true)
    expect(h.alerts().some((a) => a.id === 'TRANSIT_TIMEOUT' && a.level === 'WARNING')).toBe(true)

    // Pemulihan lewat OPERATOR_RESET
    expect(h.engine.execute('OPERATOR_RESET').accepted).toBe(true)
    expect(h.state().errorLatched).toBe(false)
    expect(h.state().detectedFaults.TRANSIT_TIMEOUT).toBe(false)

    // Uji batas arah EXTEND (8 detik)
    h.engine.clearFault('ACTUATOR_SLOW')
    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(FULL_RETRACT_DURATION_MS)
    h.engine.injectFault('ACTUATOR_SLOW')
    expect(h.engine.execute('EXTEND').accepted).toBe(true)
    h.advance(TRANSIT_TIMEOUT_EXTEND_MS + 100)
    expect(h.state().status).toBe('ERROR')
    expect(h.state().detectedFaults.TRANSIT_TIMEOUT).toBe(true)
  })

  it('S12: POSITION_SENSOR_FAIL memblokir gerak, telemetri terbaca 0, crosscheck alert aktif, dan transit di-latch ERROR', () => {
    const h = createHarness()

    // Saat diam di EXTENDED (100%): posisi mekanis tetap 100%, pembacaan sensor menjadi 0
    h.engine.injectFault('POSITION_SENSOR_FAIL')
    expect(h.state().position).toBe(100)
    expect(h.telemetry().position).toBe(0)
    expect(h.telemetry().actuatorStrokeMm).toBe(0)
    expect(detectPositionDisagree(h.state())).not.toBeNull()
    expect(h.engine.getEvents().some((e) => e.event === 'SENSOR_CROSSCHECK' && e.status === 'ALERT')).toBe(true)

    const blocked = h.engine.execute('RETRACT')
    expect(blocked.accepted).toBe(false)
    expect(blocked.reason).toContain('POSITION SENSOR INVALID')

    // Bersihkan fault, mulai gerak, lalu injeksi saat bergerak -> stop & latch ERROR
    h.engine.clearFault('POSITION_SENSOR_FAIL')
    expect(h.engine.execute('RETRACT').accepted).toBe(true)
    h.advance(1500)
    h.engine.injectFault('POSITION_SENSOR_FAIL')
    expect(h.state().status).toBe('ERROR')
    expect(h.state().errorLatched).toBe(true)
    expect(h.engine.execute('OPERATOR_RESET').accepted).toBe(false)
  })

  it('S13: STOP (saat bergerak) dan EMERGENCY_STOP (saat non-ESTOP) tidak pernah ditolak interlock fault/overspeed', () => {
    // STOP saat bergerak dengan overspeed + ACTUATOR_SLOW + DOWNLOCK_FAIL
    const stopHarness = createHarness()
    stopHarness.engine.injectFault('ACTUATOR_SLOW')
    stopHarness.engine.injectFault('DOWNLOCK_FAIL')
    expect(stopHarness.engine.execute('RETRACT').accepted).toBe(true)
    stopHarness.advance(1000)
    stopHarness.engine.setAirspeed(320)

    expect(stopHarness.engine.execute('STOP').accepted).toBe(true)
    expect(stopHarness.state().status).toBe('STOPPED')

    // EMERGENCY_STOP saat overspeed + semua fault aktif / errorLatched
    const estopHarness = createHarness()
    estopHarness.engine.setAirspeed(350)
    estopHarness.engine.injectFault('HYD_PRESSURE_LOW')
    estopHarness.engine.injectFault('ACTUATOR_JAM')
    estopHarness.engine.injectFault('POSITION_SENSOR_FAIL')
    estopHarness.engine.injectFault('LIMIT_SWITCH_FAIL')
    expect(estopHarness.engine.execute('EMERGENCY_STOP').accepted).toBe(true)
    expect(estopHarness.state().status).toBe('EMERGENCY_STOPPED')
    expect(estopHarness.state().emergencyLatched).toBe(true)
  })
})
