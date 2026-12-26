// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  HYD_LEAK_BAR,
  HYD_OPERATING_BAR,
  HYD_RELIEF_BAR,
  PRESSURE_DUMP_TAU_S,
  flowFromVelocity,
} from '../domain/hydraulics'
import { angleFromStroke } from '../domain/kinematics'
import { trapezoidPeakVelocity, trapezoidProgress } from '../domain/motionProfile'
import { deriveAlerts } from '../controllers/landingGearController'
import type {
  AlertLevel,
  FaultId,
  GearCommand,
} from '../types/landingGear'
import { deriveTelemetry } from './deriveTelemetry'
import { createSimulationEngine } from './simulationEngine'

beforeEach(() => {
  // Jam palsu: 11 detik waktu simulasi berjalan instan dan deterministik.
  vi.useFakeTimers({
    toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date', 'setTimeout', 'setInterval'],
  })
})

afterEach(() => {
  vi.useRealTimers()
})

// Adaptor: membungkus ENGINE (tanpa React) dengan permukaan API yang sama
// seperti hook lama, sehingga seluruh skenario regresi dipakai ulang apa adanya.
// Jam simulasi dimajukan tiap 25 ms (laju tick server).
function sim() {
  const engine = createSimulationEngine()
  let acked: string[] = []

  const prune = () => {
    const active = deriveAlerts(engine.getSnapshot().state).map((a) => a.id)
    const kept = acked.filter((id) => active.includes(id))
    if (kept.length !== acked.length) acked = kept
  }

  const advance = (ms: number) => {
    let left = ms
    while (left > 0) {
      const step = Math.min(25, left)
      vi.advanceTimersByTime(step)
      engine.tick()
      prune()
      left -= step
    }
  }
  const run = (fn: () => void) => fn()

  const api = () => {
    const snap = engine.getSnapshot()
    const alerts = deriveAlerts(snap.state)
    return {
      state: snap.state,
      telemetry: deriveTelemetry(snap.state, snap.hydraulics),
      events: engine.getEvents(),
      alerts,
      unackWarning: alerts.some((a) => a.level === 'WARNING' && !acked.includes(a.id)),
      unackCaution: alerts.some((a) => a.level === 'CAUTION' && !acked.includes(a.id)),
      executeCommand: (c: GearCommand) => { engine.execute(c); prune() },
      injectFault: (f: FaultId) => { engine.injectFault(f); prune() },
      clearFault: (f: FaultId) => { engine.clearFault(f); prune() },
      clearAllFaults: () => { engine.clearAllFaults(); prune() },
      setAirspeed: (kt: number) => { engine.setAirspeed(kt); prune() },
      acknowledgeAlerts: (level: AlertLevel) => {
        const ids = deriveAlerts(engine.getSnapshot().state)
          .filter((a) => a.level === level)
          .map((a) => a.id)
        acked = Array.from(new Set([...acked, ...ids]))
      },
    }
  }
  const ev = (name: string) => api().events.filter((e) => e.event === name)
  const sample = (totalMs: number, read: () => number, step = 50) => {
    const out: number[] = []
    for (let e = 0; e < totalMs; e += step) { advance(step); out.push(read()) }
    return out
  }
  const alertIds = () => api().alerts.map((a) => `${a.level}:${a.id}`)
  return { engine, advance, run, api, ev, sample, alertIds, s: () => api().state, tel: () => api().telemetry }
}

describe('Gerak normal (regresi)', () => {
  it('RETRACT penuh selesai ~9 s tanpa timeout', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT'))
    t.advance(9100)
    expect(t.s().status).toBe('RETRACTED')
    expect(t.s().position).toBe(0)
    expect(t.s().cycleCount).toBe(1)
    expect(t.s().errorLatched).toBe(false)
    expect(t.s().detectedFaults.TRANSIT_TIMEOUT).toBe(false)
    expect(t.ev('TRANSIT_TIMEOUT')).toHaveLength(0)
  })
  it('EXTEND penuh selesai ~6 s', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(9100)
    t.run(() => t.api().executeCommand('EXTEND')); t.advance(6100)
    expect(t.s().status).toBe('EXTENDED')
    expect(t.s().cycleCount).toBe(2)
    expect(t.ev('TRANSIT_TIMEOUT')).toHaveLength(0)
  })
})

describe('TRANSIT_TIMEOUT (deteksi otomatis)', () => {
  it('ACTUATOR_SLOW + RETRACT: timeout di 11 s, ERROR di-latch, WARNING muncul', () => {
    const t = sim()
    t.run(() => t.api().injectFault('ACTUATOR_SLOW'))
    t.run(() => t.api().executeCommand('RETRACT'))
    t.advance(10000)
    expect(t.s().status).toBe('RETRACTING')                 // belum timeout di 10 s
    expect(t.s().position).toBeCloseTo(100 - 100 * trapezoidProgress(5000 / 9000), 0)
    t.advance(1200)
    expect(t.s().status).toBe('ERROR')
    expect(t.s().errorLatched).toBe(true)
    expect(t.s().detectedFaults.TRANSIT_TIMEOUT).toBe(true)
    expect(t.s().position).toBeGreaterThan(30); expect(t.s().position).toBeLessThan(45)
    expect(t.ev('TRANSIT_TIMEOUT')).toHaveLength(1)
    expect(t.ev('TRANSIT_TIMEOUT')[0].status).toBe('TRIPPED')
    expect(t.ev('ERROR_LATCH')[0].status).toBe('LATCHED')
    expect(t.alertIds()).toContain('WARNING:TRANSIT_TIMEOUT')
    expect(t.api().unackWarning).toBe(true)
    const frozen = t.s().position
    t.advance(3000)
    expect(t.s().position).toBe(frozen)                      // gerak benar-benar berhenti
  })
  it('ACTUATOR_SLOW + EXTEND penuh: timeout di 8 s', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(9100)
    t.run(() => t.api().injectFault('ACTUATOR_SLOW'))
    t.run(() => t.api().executeCommand('EXTEND'))
    t.advance(7900); expect(t.s().status).toBe('EXTENDING')
    t.advance(300);  expect(t.s().status).toBe('ERROR')
    expect(t.s().position).toBeCloseTo(100 * trapezoidProgress(4000 / 6000), 0)
  })
  it('batas diskalakan proporsional untuk gerak sebagian (50% -> timeout 4 s)', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(4500)
    t.run(() => t.api().executeCommand('STOP'))
    expect(t.s().position).toBeCloseTo(50, 0)
    t.run(() => t.api().injectFault('ACTUATOR_SLOW'))
    t.run(() => t.api().executeCommand('EXTEND'))
    t.advance(3900); expect(t.s().status).toBe('EXTENDING')
    t.advance(300);  expect(t.s().status).toBe('ERROR')
  })
  it('SLOW disuntik di tengah gerak tetap memicu timeout', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(3000)
    t.run(() => t.api().injectFault('ACTUATOR_SLOW'))
    t.advance(7900); expect(t.s().status).toBe('RETRACTING')
    t.advance(300);  expect(t.s().status).toBe('ERROR')
  })
  it('gerak yang tuntas TIDAK dianggap timeout walau tab sempat "tertidur" (loncatan waktu)', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT'))
    t.advance(20000)                                          // melompati 9 s dan 11 s
    expect(t.s().status).toBe('RETRACTED')
    expect(t.ev('TRANSIT_TIMEOUT')).toHaveLength(0)
  })
  it('STOP tidak lagi memotong cycle time pada durasi nominal', () => {
    const t = sim()
    t.run(() => t.api().injectFault('ACTUATOR_SLOW'))
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(10000)
    t.run(() => t.api().executeCommand('STOP'))
    expect(t.s().movementElapsedMs).toBeGreaterThan(9500)    // kode lama: dipotong 9000
  })
})

describe('Fault latching + Operator Reset', () => {
  it('jam saat bergerak -> ERROR di-latch; clear fault TIDAK menghapus ERROR', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(2000)
    t.run(() => t.api().injectFault('ACTUATOR_JAM'))
    expect(t.s().status).toBe('ERROR'); expect(t.s().errorLatched).toBe(true)
    t.run(() => t.api().clearFault('ACTUATOR_JAM'))
    expect(t.s().faults.ACTUATOR_JAM).toBe(false)
    expect(t.s().status).toBe('ERROR')                        // perilaku LAMA: otomatis hilang
    expect(t.s().errorLatched).toBe(true)
    t.run(() => t.api().executeCommand('EXTEND'))
    expect(t.api().events[0].status).toBe('REJECTED')
    expect(t.api().events[0].details).toContain('OPERATOR RESET REQUIRED')
    expect(t.alertIds()).toContain('CAUTION:ERROR_LATCHED')
  })
  it('clearAllFaults juga tidak menghapus latch', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(2000)
    t.run(() => t.api().injectFault('ACTUATOR_JAM'))
    t.run(() => t.api().clearAllFaults())
    expect(t.s().status).toBe('ERROR'); expect(t.s().errorLatched).toBe(true)
  })
  it('Operator Reset: melepas latch, gear bisa bergerak lagi', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(2000)
    t.run(() => t.api().injectFault('ACTUATOR_JAM'))
    t.run(() => t.api().clearFault('ACTUATOR_JAM'))
    t.run(() => t.api().executeCommand('OPERATOR_RESET'))
    expect(t.s().errorLatched).toBe(false); expect(t.s().status).toBe('STOPPED')
    expect(t.ev('OPERATOR_RESET')).toHaveLength(1)
    t.run(() => t.api().executeCommand('EXTEND')); t.advance(6100)
    expect(t.s().status).toBe('EXTENDED')
  })
  it('Operator Reset DITOLAK selama ACTUATOR_JAM masih aktif', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(2000)
    t.run(() => t.api().injectFault('ACTUATOR_JAM'))
    t.run(() => t.api().executeCommand('OPERATOR_RESET'))
    expect(t.api().events[0].status).toBe('REJECTED')
    expect(t.api().events[0].details).toBe('RESET REFUSED // ACTUATOR JAM STILL ACTIVE')
    expect(t.s().errorLatched).toBe(true)
  })
  it('Operator Reset melepas TRANSIT_TIMEOUT juga', () => {
    const t = sim()
    t.run(() => t.api().injectFault('ACTUATOR_SLOW'))
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(11200)
    expect(t.s().detectedFaults.TRANSIT_TIMEOUT).toBe(true)
    t.run(() => t.api().executeCommand('OPERATOR_RESET'))
    expect(t.s().detectedFaults.TRANSIT_TIMEOUT).toBe(false)
    expect(t.s().errorLatched).toBe(false)
    expect(t.alertIds()).not.toContain('WARNING:TRANSIT_TIMEOUT')
  })
  it('latch tidak bisa dilewati lewat E-STOP -> RESET E-STOP', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(2000)
    t.run(() => t.api().injectFault('ACTUATOR_JAM'))
    t.run(() => t.api().clearFault('ACTUATOR_JAM'))
    t.run(() => t.api().executeCommand('EMERGENCY_STOP'))
    expect(t.s().status).toBe('EMERGENCY_STOPPED')
    t.run(() => t.api().executeCommand('OPERATOR_RESET'))     // E-STOP harus di-reset dulu
    expect(t.api().events[0].status).toBe('REJECTED')
    t.run(() => t.api().executeCommand('RESET_ESTOP'))
    expect(t.s().status).toBe('ERROR')                        // BUKAN 'STOPPED'
    expect(t.s().errorLatched).toBe(true)
    t.run(() => t.api().executeCommand('EXTEND'))
    expect(t.api().events[0].status).toBe('REJECTED')
  })
})

describe('Acknowledge terpisah', () => {
  it('Master Warning dan Master Caution di-ack sendiri-sendiri', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(2000)
    t.run(() => t.api().injectFault('ACTUATOR_JAM'))
    expect(t.alertIds()).toEqual(expect.arrayContaining(['WARNING:GEAR_UNSAFE', 'CAUTION:ACTUATOR_JAM']))
    expect(t.api().unackWarning).toBe(true); expect(t.api().unackCaution).toBe(true)
    t.run(() => t.api().acknowledgeAlerts('WARNING'))
    expect(t.api().unackWarning).toBe(false); expect(t.api().unackCaution).toBe(true)
    t.run(() => t.api().acknowledgeAlerts('CAUTION'))
    expect(t.api().unackWarning).toBe(false); expect(t.api().unackCaution).toBe(false)
  })
  it('alert CAUTION baru (RESET REQUIRED) berkedip lagi setelah jam di-clear', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(2000)
    t.run(() => t.api().injectFault('ACTUATOR_JAM'))
    t.run(() => t.api().acknowledgeAlerts('WARNING')); t.run(() => t.api().acknowledgeAlerts('CAUTION'))
    t.run(() => t.api().clearFault('ACTUATOR_JAM'))
    expect(t.api().unackCaution).toBe(true)
    expect(t.api().unackWarning).toBe(false)                  // WARNING lama tetap ter-ack
  })
  it('tipe: acknowledgeAlerts kompatibel dengan prop onAcknowledge', () => {
    const t = sim()
    const fn: (level: AlertLevel) => void = t.api().acknowledgeAlerts
    expect(typeof fn).toBe('function')
  })
})

describe('Sensor fault safety interlock', () => {
  it('POSITION_SENSOR_FAIL saat diam memblokir gerak sampai fault dibersihkan', () => {
    const t = sim()
    t.run(() => t.api().injectFault('POSITION_SENSOR_FAIL'))
    t.run(() => t.api().executeCommand('RETRACT'))
    expect(t.s().status).toBe('EXTENDED')
    expect(t.api().events[0].status).toBe('REJECTED')
    expect(t.api().events[0].details).toContain('POSITION SENSOR INVALID')
    t.run(() => t.api().clearFault('POSITION_SENSOR_FAIL'))
    t.run(() => t.api().executeCommand('RETRACT'))
    expect(t.s().status).toBe('RETRACTING')
  })

  it('LIMIT_SWITCH_FAIL saat diam memblokir gerak sampai fault dibersihkan', () => {
    const t = sim()
    t.run(() => t.api().injectFault('LIMIT_SWITCH_FAIL'))
    t.run(() => t.api().executeCommand('RETRACT'))
    expect(t.s().status).toBe('EXTENDED')
    expect(t.api().events[0].status).toBe('REJECTED')
    expect(t.api().events[0].details).toContain('LIMIT SWITCH UNAVAILABLE')
  })

  it('POSITION_SENSOR_FAIL saat transit menghentikan gerak dan me-latch ERROR', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT'))
    t.advance(1200)
    t.run(() => t.api().injectFault('POSITION_SENSOR_FAIL'))
    expect(t.s().status).toBe('ERROR')
    expect(t.s().errorLatched).toBe(true)
    const stoppedAt = t.s().position
    t.advance(1000)
    expect(t.s().position).toBe(stoppedAt)
    t.run(() => t.api().clearFault('POSITION_SENSOR_FAIL'))
    t.run(() => t.api().executeCommand('OPERATOR_RESET'))
    expect(t.s().errorLatched).toBe(false)
  })

  it('LIMIT_SWITCH_FAIL saat transit menghentikan gerak dan me-latch ERROR', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT'))
    t.advance(1200)
    t.run(() => t.api().injectFault('LIMIT_SWITCH_FAIL'))
    expect(t.s().status).toBe('ERROR')
    expect(t.s().errorLatched).toBe(true)
  })
})

describe('Sensor disagree (otomatis)', () => {
  it('POSITION_SENSOR_FAIL -> WARNING + event ALERT; clear -> event CLEARED', () => {
    const t = sim()
    t.run(() => t.api().injectFault('POSITION_SENSOR_FAIL'))
    expect(t.alertIds()).toContain('WARNING:POSITION_CROSSCHECK')
    expect(t.ev('SENSOR_CROSSCHECK')).toHaveLength(1)
    expect(t.ev('SENSOR_CROSSCHECK')[0].status).toBe('ALERT')
    t.run(() => t.api().clearFault('POSITION_SENSOR_FAIL'))
    expect(t.alertIds()).not.toContain('WARNING:POSITION_CROSSCHECK')
    expect(t.ev('SENSOR_CROSSCHECK')[0].status).toBe('CLEARED')
  })
  it('event hanya dicatat saat transisi (tidak banjir tiap frame)', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT'))
    t.run(() => t.api().injectFault('POSITION_SENSOR_FAIL'))
    t.advance(5000)                                           // ratusan frame
    expect(t.ev('SENSOR_CROSSCHECK')).toHaveLength(1)
  })
})

describe('Regresi Fase 1 (airspeed)', () => {
  it('250 kt diterima, 251 kt ditolak dengan OVERSPEED', () => {
    const t = sim()
    t.run(() => t.api().setAirspeed(250)); t.run(() => t.api().executeCommand('RETRACT'))
    expect(t.s().status).toBe('RETRACTING')
    t.run(() => t.api().executeCommand('STOP'))
    t.run(() => t.api().setAirspeed(251)); t.run(() => t.api().executeCommand('RETRACT'))
    expect(t.api().events[0].status).toBe('REJECTED')
    expect(t.api().events[0].details).toBe('OVERSPEED // IAS 251 KT > VLO 250 KT')
  })
  it('overspeed saat transit: gerak lanjut + WARNING L/G SPEED ALERT', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(2000)
    t.run(() => t.api().setAirspeed(280))
    expect(t.s().status).toBe('RETRACTING')
    expect(t.alertIds()).toContain('WARNING:GEAR_OVERSPEED')
    t.advance(7100); expect(t.s().status).toBe('RETRACTED')
  })
})

describe('Engine: tekanan hidrolik gradual', () => {
  it('awal: standby 10 BAR, pompa mati, aliran 0 (diam stabil)', () => {
    const t = sim(); t.advance(2000)
    expect([t.tel().pressureBar, t.tel().flowRateLpm, t.tel().pumpOn]).toEqual([10, 0, false])
  })
  it('perintah gerak: tekanan merayap naik 10 -> 206.8 (monoton, tanpa lompatan, tanpa overshoot)', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT'))
    const p = t.sample(3000, () => t.tel().pressureBar)
    expect(p[0]).toBeGreaterThan(10); expect(p[0]).toBeLessThan(60)                 // belum melompat ke 206.8
    for (let i = 1; i < p.length; i++) {
      expect(p[i]).toBeGreaterThanOrEqual(p[i - 1] - 1e-9)
      expect(p[i] - p[i - 1]).toBeLessThan(25)
    }
    expect(Math.max(...p)).toBeLessThanOrEqual(HYD_OPERATING_BAR + 1e-9)
    expect(p[p.length - 1]).toBeGreaterThan(205)
    expect(t.tel().pumpOn).toBe(true)
  })
  it('gerak selesai: tekanan ditahan ~2 s lalu meluruh gradual ke standby 10 BAR', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(9100)
    expect(t.s().status).toBe('RETRACTED'); expect(t.tel().pressureBar).toBeGreaterThan(205)
    t.advance(1500); expect(t.tel().pressureBar).toBeGreaterThan(200)               // masih di-hold
    t.advance(8000)
    expect(t.tel().pressureBar).toBeLessThan(60); expect(t.tel().pressureBar).toBeGreaterThan(10)
    t.advance(40000); expect(t.tel().pressureBar).toBe(10); expect(t.tel().pumpOn).toBe(false)
  })
})

describe('Engine: aliran Q = A x v mengikuti profil trapesium', () => {
  function extendFromRetracted() {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(9100 + 45000)           // tuntas + tekanan kembali standby
    t.run(() => t.api().executeCommand('EXTEND'))
    return t
  }
  it('saat silinder mulai bergerak, aliran NAIK SMOOTH (monoton, tanpa lonjakan)', () => {
    const t = extendFromRetracted()
    const q = t.sample(1200, () => t.tel().flowRateLpm)
    expect(q[0]).toBeLessThan(1)
    for (let i = 1; i < q.length; i++) {
      expect(q[i], `sampel ${i}`).toBeGreaterThanOrEqual(q[i - 1] - 1e-9)             // tidak boleh turun saat akselerasi
      expect(q[i] - q[i - 1], `sampel ${i}`).toBeLessThan(1.0)
    }
  })
  it('cruise: Q = A_bore x v_cruise ~ 13.5 L/M (extend), stabil di fase konstan', () => {
    const t = extendFromRetracted()
    t.advance(1500)
    const q = t.sample(2500, () => t.tel().flowRateLpm)
    const expected = flowFromVelocity((280 / 6) * trapezoidPeakVelocity())
    for (const v of q) expect(Math.abs(v - expected)).toBeLessThan(0.25)             // jitter < ~2%
  })
  it('retract memakai luas annulus (lebih kecil, lebih lambat) -> ~6.6 L/M', () => {
    const t = sim(); t.run(() => t.api().executeCommand('RETRACT')); t.advance(2500)
    const q = t.sample(2500, () => t.tel().flowRateLpm)
    const expected = flowFromVelocity(-(280 / 9) * trapezoidPeakVelocity())
    for (const v of q) expect(Math.abs(v - expected)).toBeLessThan(0.25)
  })
  it('deselerasi: aliran melandai turun monoton, dan tepat 0.0 saat limit switch terkunci', () => {
    const t = extendFromRetracted()
    t.advance(4800)                                                                  // awal fase deselerasi (tau = 0.8)
    const q = t.sample(1190, () => t.tel().flowRateLpm)
    for (let i = 1; i < q.length; i++) expect(q[i], `sampel ${i}`).toBeLessThanOrEqual(q[i - 1] + 1e-9)
    t.advance(100)
    expect(t.s().status).toBe('EXTENDED'); expect(t.tel().downLimitActive).toBe(true)
    expect(t.tel().flowRateLpm).toBe(0)
    expect(t.tel().strokeVelocityMmS).toBe(0)
  })
  it('STOP di tengah cruise: aliran langsung 0', () => {
    const t = extendFromRetracted(); t.advance(3000)
    expect(t.tel().flowRateLpm).toBeGreaterThan(10)
    t.run(() => t.api().executeCommand('STOP')); t.advance(60)
    expect(t.tel().flowRateLpm).toBe(0)
  })
  it('ACTUATOR_SLOW: kecepatan setengah -> aliran setengah (Q mengikuti v)', () => {
    const t = extendFromRetracted(); t.run(() => t.api().injectFault('ACTUATOR_SLOW'))
    t.advance(3000)
    const q = t.sample(2000, () => t.tel().flowRateLpm)
    const expected = flowFromVelocity((280 / 6) * trapezoidPeakVelocity()) / 2
    for (const v of q) expect(Math.abs(v - expected)).toBeLessThan(0.25)
  })
  it('posisi mengikuti profil: 10% waktu pertama hanya ~3% jarak, titik tengah tepat 50%', () => {
    const t = sim(); t.run(() => t.api().executeCommand('RETRACT'))
    t.advance(900)                                                                   // tau = 0.1
    expect(100 - t.s().position).toBeCloseTo(100 * 0.03125, 0)
    t.advance(3600)                                                                  // tau = 0.5
    expect(t.s().position).toBeCloseTo(50, 0)
  })
})

describe('Engine: ACTUATOR_JAM -> lonjakan ke relief valve', () => {
  it('jam saat bergerak: tekanan melonjak ke 230 BAR, aliran 0, kejadian TERCATAT sekali', () => {
    const t = sim(); t.run(() => t.api().executeCommand('RETRACT')); t.advance(3000)
    expect(t.tel().pressureBar).toBeGreaterThan(205); expect(t.ev('HYD_OVERPRESSURE')).toHaveLength(0)
    t.run(() => t.api().injectFault('ACTUATOR_JAM'))
    const p = t.sample(2000, () => t.tel().pressureBar)
    expect(Math.max(...p)).toBeLessThanOrEqual(HYD_RELIEF_BAR + 1e-9)
    expect(p[p.length - 1]).toBeGreaterThan(229.5)
    for (let i = 1; i < p.length; i++) expect(p[i]).toBeGreaterThanOrEqual(p[i - 1] - 1e-9)   // lonjakan monoton
    expect(t.tel().flowRateLpm).toBe(0); expect(t.tel().reliefOpen).toBe(true)
    expect(t.ev('HYD_OVERPRESSURE')).toHaveLength(1)
    expect(t.ev('HYD_OVERPRESSURE')[0].status).toBe('TRIPPED')
    expect(t.ev('HYD_OVERPRESSURE')[0].details).toContain('RELIEF VALVE OPEN @ 230 BAR')
    t.advance(5000); expect(t.ev('HYD_OVERPRESSURE')).toHaveLength(1)                          // tidak banjir log
  })
  it('jam di-clear: relief menutup (CLEARED tercatat) dan tekanan meluruh', () => {
    const t = sim(); t.run(() => t.api().executeCommand('RETRACT')); t.advance(3000)
    t.run(() => t.api().injectFault('ACTUATOR_JAM')); t.advance(2000)
    t.run(() => t.api().clearFault('ACTUATOR_JAM')); t.advance(500)
    expect(t.tel().reliefOpen).toBe(false)
    expect(t.ev('HYD_OVERPRESSURE').map((e) => e.status)).toEqual(['CLEARED', 'TRIPPED'])
    t.advance(15000); expect(t.tel().pressureBar).toBeLessThan(15)
  })
  it('jam saat DIAM tidak ada aliran tersumbat -> tidak ada lonjakan', () => {
    const t = sim(); t.run(() => t.api().injectFault('ACTUATOR_JAM')); t.advance(3000)
    expect(t.tel().pressureBar).toBe(10); expect(t.ev('HYD_OVERPRESSURE')).toHaveLength(0)
  })
})

describe('Engine: kebocoran & E-STOP', () => {
  it('HYD_PRESSURE_LOW dari kondisi bertekanan: turun gradual ke 48.2 (bukan lompat)', () => {
    const t = sim(); t.run(() => t.api().executeCommand('RETRACT')); t.advance(3000)
    t.run(() => t.api().injectFault('HYD_PRESSURE_LOW'))
    const p = t.sample(6000, () => t.tel().pressureBar)
    expect(p[0]).toBeGreaterThan(150)
    for (let i = 1; i < p.length; i++) expect(p[i]).toBeLessThanOrEqual(p[i - 1] + 1e-9)
    expect(p[p.length - 1]).toBeCloseTo(HYD_LEAK_BAR, 0)
  })
  it('HYD_PRESSURE_LOW saat diam terlihat di telemetri: naik gradual dari standby ke 48.2', () => {
    const t = sim(); t.run(() => t.api().injectFault('HYD_PRESSURE_LOW'))
    const p = t.sample(6000, () => t.tel().pressureBar)
    expect(p[0]).toBeGreaterThan(10); expect(p[p.length - 1]).toBeCloseTo(HYD_LEAK_BAR, 0)
  })
  it('E-STOP saat bergerak: tekanan meluruh cepat ke standby, aliran 0', () => {
    const t = sim(); t.run(() => t.api().executeCommand('RETRACT')); t.advance(3000)
    t.run(() => t.api().executeCommand('EMERGENCY_STOP')); t.advance(60)
    expect(t.tel().flowRateLpm).toBe(0)
    t.advance(1000); const mid = t.tel().pressureBar
    expect(mid).toBeLessThan(HYD_OPERATING_BAR); expect(mid).toBeGreaterThan(10)
    t.advance(6000); expect(t.tel().pressureBar).toBe(10)
    expect(PRESSURE_DUMP_TAU_S).toBeGreaterThan(0)
  })
})

describe('Engine: sudut telemetri dari solver kinematik', () => {
  it('di ujung: gear turun = 0 deg, simpan = 90 deg', () => {
    const t = sim()
    expect(t.tel().angleDeg).toBe(0)
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(9100)
    expect(t.s().status).toBe('RETRACTED')
    expect(t.tel().angleDeg).toBe(90)
  })

  it('di tengah gerak: sudut = solver(stroke terbaca), BUKAN rumus linear lama', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(4500)
    const stroke = t.tel().actuatorStrokeMm
    expect(stroke).toBeCloseTo(140, 0)
    expect(t.tel().angleDeg).toBeCloseTo(angleFromStroke(stroke), 9)
    expect(Math.abs(t.tel().angleDeg - (1 - stroke / 280) * 90)).toBeGreaterThan(2)   // linear lama: 45, solver: ~47.9
  })

  it('selalu konsisten dengan stroke yang dibaca di sepanjang gerak', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT'))
    for (let i = 0; i < 40; i++) {
      t.advance(250)
      expect(t.tel().angleDeg, `t=${(i + 1) * 250} ms`).toBeCloseTo(angleFromStroke(t.tel().actuatorStrokeMm), 9)
    }
  })

  it('POSITION_SENSOR_FAIL: telemetri membaca 0 mm dan 90 deg, sementara posisi nyata tidak berubah', () => {
    const t = sim()
    t.run(() => t.api().executeCommand('RETRACT')); t.advance(4500)
    const truePosition = t.s().position
    t.run(() => t.api().injectFault('POSITION_SENSOR_FAIL'))
    expect(t.tel().actuatorStrokeMm).toBe(0)
    expect(t.tel().angleDeg).toBe(90)
    expect(t.s().position).toBeCloseTo(truePosition, 9)
  })
})