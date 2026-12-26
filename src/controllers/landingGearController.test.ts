// @vitest-environment node
import { describe, expect, it } from 'vitest'

import type { GearCommand, GearState } from '../types/landingGear'
import {
  canExecuteCommand,
  createInitialGearState,
  deriveAlerts,
  detectPositionDisagree,
  getCommandAvailability,
  getHmiStatus,
  isWarningBlocker,
} from './landingGearController'

const base = (
  patch: Partial<GearState> = {},
  faults: Partial<GearState['faults']> = {},
): GearState => {
  const s = createInitialGearState()
  return { ...s, ...patch, faults: { ...s.faults, ...faults } }
}

const alertIds = (s: GearState) =>
  deriveAlerts(s).map((a) => `${a.level}:${a.id}`)

/*
 * Salinan canExecuteCommand dari Fase 1 (sebelum disatukan menjadi
 * getCommandAvailability). Dipakai sebagai uji karakterisasi: fungsi baru
 * tidak boleh mengubah keputusan boleh/tidaknya sebuah perintah.
 */
function legacyCanExecute(
  state: GearState,
  command: Exclude<GearCommand, 'OPERATOR_RESET'>,
): boolean {
  if (command === 'EMERGENCY_STOP') return state.status !== 'EMERGENCY_STOPPED'
  if (command === 'RESET_ESTOP') return state.status === 'EMERGENCY_STOPPED'
  if (state.emergencyLatched) return false
  if (state.status === 'EXTENDING' || state.status === 'RETRACTING') {
    return command === 'STOP'
  }
  if (command === 'STOP') return false
  if (state.faults.ACTUATOR_JAM || state.faults.HYD_PRESSURE_LOW) return false
  if (state.airspeedKt > 250) return false
  if (state.position >= 99.999) return command === 'RETRACT'
  if (state.position <= 0.001) return command === 'EXTEND'
  return command === 'EXTEND' || command === 'RETRACT'
}

describe('getCommandAvailability', () => {
  it('ekuivalen dengan canExecuteCommand lama pada seluruh grid state (errorLatched=false)', () => {
    const statuses = [
      'RETRACTED',
      'EXTENDING',
      'EXTENDED',
      'RETRACTING',
      'STOPPED',
      'EMERGENCY_STOPPED',
      'ERROR',
    ] as const
    const positions = [0, 0.0005, 0.002, 30, 99.998, 99.9995, 100]
    const commands = [
      'EXTEND',
      'RETRACT',
      'STOP',
      'EMERGENCY_STOP',
      'RESET_ESTOP',
    ] as const

    let compared = 0

    for (const status of statuses)
      for (const position of positions)
        for (const emergencyLatched of [false, true])
          for (const jam of [false, true])
            for (const hyd of [false, true])
              for (const airspeedKt of [0, 250, 250.4, 251, 400])
                for (const command of commands) {
                  const s = base(
                    { status, position, emergencyLatched, airspeedKt },
                    { ACTUATOR_JAM: jam, HYD_PRESSURE_LOW: hyd },
                  )

                  const expected = legacyCanExecute(s, command)

                  expect(
                    getCommandAvailability(s, command).allowed,
                    JSON.stringify({ status, position, emergencyLatched, jam, hyd, airspeedKt, command }),
                  ).toBe(expected)
                  expect(canExecuteCommand(s, command)).toBe(expected)

                  compared++
                }

    expect(compared).toBe(9800)
  })

  it('invarian: allowed <=> (reason === null && blockedBy === null)', () => {
    const commands: GearCommand[] = [
      'EXTEND',
      'RETRACT',
      'STOP',
      'EMERGENCY_STOP',
      'RESET_ESTOP',
      'OPERATOR_RESET',
    ]

    for (const status of [
      'RETRACTED',
      'EXTENDING',
      'EXTENDED',
      'STOPPED',
      'EMERGENCY_STOPPED',
      'ERROR',
    ] as const)
      for (const errorLatched of [false, true])
        for (const jam of [false, true])
          for (const command of commands) {
            const s = base(
              {
                status,
                errorLatched,
                emergencyLatched: status === 'EMERGENCY_STOPPED',
                position: 50,
              },
              { ACTUATOR_JAM: jam },
            )

            const a = getCommandAvailability(s, command)
            expect(a.allowed).toBe(a.reason === null && a.blockedBy === null)
          }
  })

  it('overspeed: 250 kt diizinkan, 251 kt ditolak dengan alasan OVERSPEED (regresi Fase 1)', () => {
    expect(getCommandAvailability(base({ airspeedKt: 250 }), 'RETRACT').allowed).toBe(true)

    const a = getCommandAvailability(base({ airspeedKt: 251 }), 'RETRACT')
    expect(a.allowed).toBe(false)
    expect(a.reason).toBe('OVERSPEED // IAS 251 KT > VLO 250 KT')
  })

  it('penghalang struktural (di ujung langkah) bukan penghalang warning', () => {
    const s = base({}, { ACTUATOR_JAM: true })
    expect(getCommandAvailability(s, 'EXTEND').blockedBy).toBe('AT_LIMIT')
    expect(isWarningBlocker('AT_LIMIT')).toBe(false)
  })
})

describe('getHmiStatus (tidak boleh menampilkan READY palsu)', () => {
  it('kondisi normal -> SYSTEM READY / READY', () => {
    const h = getHmiStatus(base())
    expect([h.headline, h.commandLabel, h.tone]).toEqual(['SYSTEM READY', 'READY', 'ok'])
  })

  it('POSITION_SENSOR_FAIL memblokir kedua arah gerak dan menampilkan SYSTEM FAULT', () => {
    const s = base({ position: 50 }, { POSITION_SENSOR_FAIL: true })
    expect(getCommandAvailability(s, 'EXTEND').blockedBy).toBe('POSITION_SENSOR_FAIL')
    expect(getCommandAvailability(s, 'RETRACT').blockedBy).toBe('POSITION_SENSOR_FAIL')
    expect(getHmiStatus(s).headline).toBe('SYSTEM FAULT')
  })

  it('LIMIT_SWITCH_FAIL memblokir kedua arah gerak dan menampilkan SYSTEM FAULT', () => {
    const s = base({ position: 50 }, { LIMIT_SWITCH_FAIL: true })
    expect(getCommandAvailability(s, 'EXTEND').blockedBy).toBe('LIMIT_SWITCH_FAIL')
    expect(getCommandAvailability(s, 'RETRACT').blockedBy).toBe('LIMIT_SWITCH_FAIL')
    expect(getHmiStatus(s).headline).toBe('SYSTEM FAULT')
  })

  it('HYD_PRESSURE_LOW aktif -> SYSTEM FAULT / LOCKED', () => {
    const s = base({}, { HYD_PRESSURE_LOW: true })
    const h = getHmiStatus(s)
    expect([h.headline, h.commandLabel, h.tone]).toEqual(['SYSTEM FAULT', 'LOCKED', 'error'])
    expect(getCommandAvailability(s, 'RETRACT').blockedBy).toBe('HYD_PRESSURE_LOW')
    expect(isWarningBlocker(getCommandAvailability(s, 'RETRACT').blockedBy)).toBe(true)
  })

  it('ACTUATOR_JAM aktif -> SYSTEM FAULT / LOCKED', () => {
    const s = base({ position: 0, status: 'RETRACTED' }, { ACTUATOR_JAM: true })
    const h = getHmiStatus(s)
    expect([h.headline, h.commandLabel]).toEqual(['SYSTEM FAULT', 'LOCKED'])
  })

  it('overspeed -> VLO EXCEEDED', () => {
    expect(getHmiStatus(base({ airspeedKt: 251 })).headline).toBe('VLO EXCEEDED')
  })

  it('prioritas headline: fault > error latched > overspeed', () => {
    expect(
      getHmiStatus(base({ errorLatched: true, airspeedKt: 300 }, { ACTUATOR_JAM: true })).headline,
    ).toBe('SYSTEM FAULT')
    expect(getHmiStatus(base({ errorLatched: true, airspeedKt: 300 })).headline).toBe(
      'ERROR LATCHED',
    )
  })
})

describe('Fault latching + Operator Reset', () => {
  it('errorLatched memblokir EXTEND/RETRACT walau fault sudah di-clear', () => {
    const s = base({ position: 40, status: 'ERROR', errorLatched: true })
    expect(getCommandAvailability(s, 'EXTEND').blockedBy).toBe('ERROR_LATCHED')
    expect(getCommandAvailability(s, 'RETRACT').blockedBy).toBe('ERROR_LATCHED')
    expect(getHmiStatus(s).headline).toBe('ERROR LATCHED')
  })

  it('OPERATOR_RESET: hanya jika latched, tanpa jam, dan tanpa E-STOP', () => {
    const latched = base({ position: 40, status: 'ERROR', errorLatched: true })
    expect(getCommandAvailability(latched, 'OPERATOR_RESET').allowed).toBe(true)

    expect(getCommandAvailability(base(), 'OPERATOR_RESET').blockedBy).toBe('NOT_APPLICABLE')

    const jam = base({ position: 40, status: 'ERROR', errorLatched: true }, { ACTUATOR_JAM: true })
    const refused = getCommandAvailability(jam, 'OPERATOR_RESET')
    expect(refused.allowed).toBe(false)
    expect(refused.reason).toBe('RESET REFUSED // ACTUATOR JAM STILL ACTIVE')

    const positionSensor = base(
      { position: 40, status: 'ERROR', errorLatched: true },
      { POSITION_SENSOR_FAIL: true },
    )
    expect(getCommandAvailability(positionSensor, 'OPERATOR_RESET').reason).toBe(
      'RESET REFUSED // POSITION SENSOR FAULT STILL ACTIVE',
    )

    const limitSwitch = base(
      { position: 40, status: 'ERROR', errorLatched: true },
      { LIMIT_SWITCH_FAIL: true },
    )
    expect(getCommandAvailability(limitSwitch, 'OPERATOR_RESET').reason).toBe(
      'RESET REFUSED // LIMIT SWITCH FAULT STILL ACTIVE',
    )

    const eStop = base({
      position: 40,
      status: 'EMERGENCY_STOPPED',
      emergencyLatched: true,
      errorLatched: true,
    })
    expect(getCommandAvailability(eStop, 'OPERATOR_RESET').blockedBy).toBe('ESTOP')
  })

  it('latch tidak bisa dilewati lewat E-STOP -> RESET_ESTOP (flag terpisah dari status)', () => {
    const s = base({
      position: 40,
      status: 'EMERGENCY_STOPPED',
      emergencyLatched: true,
      errorLatched: true,
    })
    expect(getCommandAvailability(s, 'RESET_ESTOP').allowed).toBe(true)

    const afterReset: GearState = { ...s, status: 'STOPPED', emergencyLatched: false }
    expect(getCommandAvailability(afterReset, 'RETRACT').blockedBy).toBe('ERROR_LATCHED')
  })
})

describe('detectPositionDisagree (sensor posisi vs limit switch)', () => {
  it('normal di semua posisi -> sepakat', () => {
    for (const p of [0, 0.0005, 12, 50, 99.99, 99.9995, 100]) {
      expect(detectPositionDisagree(base({ position: p })), `p=${p}`).toBeNull()
    }
  })

  it('POSITION_SENSOR_FAIL @100% -> disagree (sensor 0% vs DN switch ON)', () => {
    const d = detectPositionDisagree(base({}, { POSITION_SENSOR_FAIL: true }))
    expect(d).toContain('DN ON')
  })

  it('POSITION_SENSOR_FAIL @50% -> disagree', () => {
    expect(detectPositionDisagree(base({ position: 50 }, { POSITION_SENSOR_FAIL: true }))).toBeTruthy()
  })

  it('LIMIT_SWITCH_FAIL @100% dan @0% -> disagree; @50% tidak terdeteksi', () => {
    expect(detectPositionDisagree(base({}, { LIMIT_SWITCH_FAIL: true }))).toBeTruthy()
    expect(
      detectPositionDisagree(base({ position: 0, status: 'RETRACTED' }, { LIMIT_SWITCH_FAIL: true })),
    ).toBeTruthy()
    expect(detectPositionDisagree(base({ position: 50 }, { LIMIT_SWITCH_FAIL: true }))).toBeNull()
  })

  it('POSITION_SENSOR_FAIL @0% tersamarkan (terbaca 0 = benar) -> tidak disagree', () => {
    expect(
      detectPositionDisagree(base({ position: 0, status: 'RETRACTED' }, { POSITION_SENSOR_FAIL: true })),
    ).toBeNull()
  })
})

describe('deriveAlerts', () => {
  it('state awal bersih: tanpa alert', () => {
    expect(deriveAlerts(createInitialGearState())).toEqual([])
  })

  it('TRANSIT_TIMEOUT terdeteksi -> WARNING (+ CAUTION RESET REQUIRED)', () => {
    const s = base({
      position: 60,
      status: 'ERROR',
      errorLatched: true,
      detectedFaults: { TRANSIT_TIMEOUT: true },
    })
    expect(alertIds(s)).toContain('WARNING:TRANSIT_TIMEOUT')
    expect(alertIds(s)).toContain('CAUTION:ERROR_LATCHED')
    expect(deriveAlerts(s).find((a) => a.id === 'TRANSIT_TIMEOUT')?.message).toBe(
      'L/G TRANSIT TIMEOUT',
    )
  })

  it('position crosscheck -> WARNING', () => {
    expect(alertIds(base({}, { POSITION_SENSOR_FAIL: true }))).toContain('WARNING:POSITION_CROSSCHECK')
  })

  it('ERROR_LATCHED (CAUTION) muncul hanya setelah jam di-clear', () => {
    const jam = base({ position: 40, status: 'ERROR', errorLatched: true }, { ACTUATOR_JAM: true })
    expect(alertIds(jam)).not.toContain('CAUTION:ERROR_LATCHED')
    expect(alertIds(jam)).toContain('CAUTION:ACTUATOR_JAM')

    const cleared: GearState = { ...jam, faults: { ...jam.faults, ACTUATOR_JAM: false } }
    expect(alertIds(cleared)).toContain('CAUTION:ERROR_LATCHED')
  })

  it('overspeed saat transit tetap WARNING (regresi Fase 1)', () => {
    expect(
      alertIds(base({ status: 'EXTENDING', position: 40, airspeedKt: 280 })),
    ).toContain('WARNING:GEAR_OVERSPEED')
  })
})
