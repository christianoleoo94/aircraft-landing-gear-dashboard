import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { HYDRAULIC_SAMPLE_MS } from '../domain/hydraulics'
import Dashboard from './Dashboard'

// GearVisualization (SVG besar) tidak relevan untuk uji indikator: di-mock
// agar uji tetap cepat dan terfokus pada teks status.
const spy = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }))

vi.mock('../components/GearVisualization', () => ({
  default: (props: Record<string, unknown>) => {
    spy.props = props

    return null
  },
}))

afterEach(cleanup)

const pageText = () => document.body.textContent ?? ''

const runtimeValue = (label: string) => {
  const item = Array.from(document.querySelectorAll('.runtime-item')).find(
    (el) => el.querySelector('span')?.textContent === label,
  )

  return item?.querySelector('strong')?.textContent
}

describe('Dashboard: indikator jujur (tanpa klaim palsu)', () => {
  it('tidak menampilkan indikator karangan (uji regresi)', () => {
    render(<Dashboard />)

    const forbidden = [
      'ACTIVE BUS',
      '4ms RTT',
      'NODE 0x24',
      '60Hz',
      'SIMULATION LINK ACTIVE',
      'SYSTEM ONLINE',
      'DUAL CHANNEL',
      '⇄ CONTROLLER',
    ]

    for (const text of forbidden) {
      expect(pageText(), `teks palsu muncul kembali: ${text}`).not.toContain(text)
    }
  })

  it('menampilkan status simulasi lokal yang jujur', () => {
    render(<Dashboard />)

    for (const text of [
      'LOCAL SIMULATION',
      'SIMULATOR RUNNING',
      'CTRL: BROWSER (LOCAL)',
      'RTT N/A',
      'NODE N/A',
      'NO HARDWARE LINK // LOCAL SIM',
    ]) {
      expect(pageText(), text).toContain(text)
    }
  })

  it('laju sampel mengikuti konstanta sampler (bukan angka tetap)', () => {
    render(<Dashboard />)

    expect(pageText()).toContain(`SAMPLE / ${1000 / HYDRAULIC_SAMPLE_MS}Hz`)
  })

  it('MODE = SIMULATION, dan E-STOP tetap menggantikannya', () => {
    render(<Dashboard />)

    expect(runtimeValue('MODE')).toBe('SIMULATION')

    act(() => {
      screen.getByText('EMERGENCY STOP').closest('button')!.click()
    })

    expect(runtimeValue('MODE')).toBe('E-STOP')
  })

  it('nada visual: pill, titik, dan indikator live memakai nada simulasi (bukan hijau "online")', () => {
    render(<Dashboard />)

    expect(document.querySelector('.status-pill.status-pill--sim')).not.toBeNull()
    expect(document.querySelector('.online-dot.online-dot--sim')).not.toBeNull()
    expect(
      document.querySelector('.runtime-live.runtime-live--sim .live-dot.live-dot--sim'),
    ).not.toBeNull()
  })

  it('RTT punya tooltip yang menjelaskan kenapa tidak tersedia', () => {
    render(<Dashboard />)

    expect(document.querySelector('.topbar-rtt')?.getAttribute('title')).toContain(
      'RTT tidak terukur',
    )
  })
})

describe('Dashboard: kondisi nyata vs nilai sensor diteruskan ke GearVisualization', () => {
  it('kondisi sehat: posisi nyata dan nilai sensor sama (gear turun)', () => {
    render(<Dashboard />)

    expect(spy.props).toMatchObject({ position: 100, actuatorStrokeMm: 280, sensedAngleDeg: 0 })
  })

  it('POSITION_SENSOR_FAIL: gambar tetap nyata (100%), HUD menerima nilai sensor (0 mm, 90 deg)', () => {
    render(<Dashboard />)

    act(() => {
      screen.getByText(/FAULT INJECTION/).closest('button')!.click()
    })

    const row = screen.getByText('POSITION SENSOR FAIL').closest('.fault-row')!

    act(() => {
      row.querySelector('button')!.click()
    })

    expect(spy.props).toMatchObject({ position: 100, actuatorStrokeMm: 0, sensedAngleDeg: 90 })
  })
})