import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createInitialGearState } from '../controllers/landingGearController'
import type { GearState } from '../types/landingGear'
import ControlPanel from './ControlPanel'

afterEach(cleanup)

function panel(patch: Partial<GearState> = {}, faults: Partial<GearState['faults']> = {}) {
  const s = createInitialGearState()
  const state: GearState = { ...s, ...patch, faults: { ...s.faults, ...faults } }
  const onCommand = vi.fn()
  render(<ControlPanel state={state} onCommand={onCommand} />)
  return { onCommand }
}

describe('HMI ControlPanel', () => {
  it('normal: SYSTEM READY / READY, tanpa warning', () => {
    panel()
    expect(screen.getByText('SYSTEM READY')).toBeTruthy()
    expect(screen.getByText('READY')).toBeTruthy()
    expect(document.querySelectorAll('.is-warning')).toHaveLength(0)
  })
  it('HYD_PRESSURE_LOW: SYSTEM FAULT + COMMAND LOCKED + tombol RETRACT warning', () => {
    panel({}, { HYD_PRESSURE_LOW: true })
    expect(screen.queryByText('SYSTEM READY')).toBeNull()
    expect(screen.getByText('SYSTEM FAULT')).toBeTruthy()
    expect(screen.getByText('LOCKED')).toBeTruthy()
    const retract = screen.getByText('RETRACT').closest('button')!
    expect(retract.className).toContain('is-warning')
    expect(retract.disabled).toBe(false)                      // tetap bisa diklik -> REJECTED tercatat
    expect(retract.textContent).toContain('HYD FAULT')
    expect(retract.title).toContain('HYD PRESSURE LOW')
    expect(document.querySelector('.control-panel__status--error')).toBeTruthy()
    expect(document.querySelector('.control-panel__interlock .is-locked')?.textContent).toBe('LOCKED')
  })
  it('ACTUATOR_JAM: SYSTEM FAULT + label tombol ACT JAM', () => {
    panel({ position: 0, status: 'RETRACTED' }, { ACTUATOR_JAM: true })
    expect(screen.getByText('SYSTEM FAULT')).toBeTruthy()
    const extend = screen.getByText('EXTEND').closest('button')!
    expect(extend.className).toContain('is-warning'); expect(extend.textContent).toContain('ACT JAM')
  })
  it('jam + overspeed bersamaan tetap SYSTEM FAULT (bug yang ditemukan uji sebelumnya)', () => {
    panel({ airspeedKt: 300 }, { ACTUATOR_JAM: true })
    expect(screen.getByText('SYSTEM FAULT')).toBeTruthy()
  })
  it('error latched: ERROR LATCHED + tombol OPERATOR RESET memanggil onCommand', () => {
    const { onCommand } = panel({ status: 'ERROR', errorLatched: true, position: 40 })
    expect(screen.getByText('ERROR LATCHED')).toBeTruthy()
    const btn = screen.getByText('OPERATOR RESET // CLEAR ERROR LATCH')
    btn.click(); expect(onCommand).toHaveBeenCalledWith('OPERATOR_RESET')
  })
  it('operator reset menampilkan alasan jika jam masih aktif', () => {
    panel({ status: 'ERROR', errorLatched: true, position: 40 }, { ACTUATOR_JAM: true })
    expect(screen.getByText('OPERATOR RESET // ACTUATOR JAM ACTIVE')).toBeTruthy()
  })
  it('tombol OPERATOR RESET tidak muncul saat normal', () => {
    panel(); expect(screen.queryByText(/OPERATOR RESET/)).toBeNull()
  })
  it('struktural: EXTEND di 100% disabled (bukan warning)', () => {
    panel()
    const extend = screen.getByText('EXTEND').closest('button')!
    expect(extend.disabled).toBe(true); expect(extend.className).not.toContain('is-warning')
  })
  it('overspeed (regresi Fase 1): VLO EXCEEDED / VLO LOCK', () => {
    panel({ airspeedKt: 280 })
    expect(screen.getByText('VLO EXCEEDED')).toBeTruthy(); expect(screen.getByText('VLO LOCK', { selector: 'strong' })).toBeTruthy()
  })
})
