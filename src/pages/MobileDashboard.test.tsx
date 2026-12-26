import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createInitialGearState } from '../controllers/landingGearController'
import { createInitialHydraulicState } from '../domain/hydraulics'
import Dashboard from './Dashboard'
import RemoteDashboard from './RemoteDashboard'

vi.mock('../components/GearVisualization', () => ({
  default: (props: Record<string, unknown>) => (
    <div
      data-testid="gear-vis-mock"
      data-position={String(props.position)}
      data-status={String(props.status)}
    />
  ),
}))

function mockMobileMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 760px)' ? matches : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
}

class FakeEventSource {
  static instances: FakeEventSource[] = []
  url: string
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  private handlers = new Map<string, Array<(e: MessageEvent<string>) => void>>()

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, handler: (e: MessageEvent<string>) => void) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler])
  }

  close() {}

  emit(type: string, data: unknown) {
    const event = { data: JSON.stringify(data) } as MessageEvent<string>
    for (const handler of this.handlers.get(type) ?? []) handler(event)
  }
}

beforeEach(() => {
  mockMobileMatchMedia(true)
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  // Restore matchMedia to undefined so other test suites default to desktop.
  Reflect.deleteProperty(window, 'matchMedia')
})

describe('MobileDashboard (HP Concept A)', () => {
  it('merender mobile view dengan 4 tab navigasi bawah dan tidak merender desktop shell', () => {
    render(<Dashboard />)

    expect(document.querySelector('.mobile-operator-view')).not.toBeNull()
    expect(document.querySelector('.lgcs-shell')).toBeNull()

    const nav = screen.getByRole('navigation', { name: 'Mobile navigation' })
    expect(nav.textContent).toContain('CONTROL')
    expect(nav.textContent).toContain('STATUS')
    expect(nav.textContent).toContain('EVENTS')
    expect(nav.textContent).toContain('SETTINGS')

    expect(screen.getByRole('button', { name: 'CONTROL' }).getAttribute('aria-current')).toBe('page')
  })

  it('halaman CONTROL menampilkan status koneksi, gear state, persentase, visualisasi, dan semua tombol aksi', () => {
    render(<Dashboard />)

    expect(document.querySelector('.m-topbar')?.textContent).toContain('LOCAL SIMULATION')
    expect(document.querySelector('.m-topbar')?.textContent).toContain('RTT N/A')
    expect(screen.getByText('EXTENDED // LOCKED')).toBeTruthy()
    expect(document.querySelector('.m-pos-readout')?.textContent).toContain('100.0%')
    expect(screen.getByTestId('gear-vis-mock')).toBeTruthy()

    expect(screen.getByRole('button', { name: /^EXTEND/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^RETRACT/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^STOP/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^EMERGENCY STOP/i })).toBeTruthy()
  })

  it('tombol kontrol dan EMERGENCY STOP serta RESET E-STOP bekerja dengan benar', () => {
    render(<Dashboard />)

    act(() => {
      screen.getByRole('button', { name: /RETRACT/i }).click()
    })

    expect(screen.getByText('RETRACTING')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^STOP/i }).hasAttribute('disabled')).toBe(false)

    act(() => {
      screen.getByRole('button', { name: /EMERGENCY STOP/i }).click()
    })

    expect(screen.getByText('EMERGENCY STOPPED')).toBeTruthy()
    const resetBtn = screen.getByRole('button', { name: 'RESET E-STOP LATCH' })
    expect(resetBtn).toBeTruthy()

    act(() => {
      resetBtn.click()
    })

    expect(screen.queryByRole('button', { name: 'RESET E-STOP LATCH' })).toBeNull()
  })

  it('tab STATUS menampilkan telemetri hidrolik, sensor, limit switch, safety relay, interlock, dan koneksi', () => {
    render(<Dashboard />)

    act(() => {
      screen.getByRole('button', { name: 'STATUS' }).click()
    })

    const main = screen.getByRole('main', { name: 'Status' })
    const text = main.textContent ?? ''

    for (const label of [
      'HYD PRESSURE',
      'HYD FLOW RATE',
      'ACTUATOR STROKE',
      'STRUT ANGLE',
      'POSITION SENSOR',
      'UP LIMIT SWITCH',
      'DOWN LIMIT SWITCH',
      'SAFETY RELAY',
      'MOTION LOCK',
      'INTERLOCK STATUS',
      'LINK STATUS',
      'CONTROLLER',
    ]) {
      expect(text).toContain(label)
    }
  })

  it('tab EVENTS hanya memakai event nyata (kosong saat awal, tercatat setelah aksi, bisa difilter & dibersihkan)', () => {
    render(<Dashboard />)

    act(() => {
      screen.getByRole('button', { name: /EVENTS/i }).click()
    })
    expect(screen.getByText('NO EVENTS RECORDED')).toBeTruthy()

    act(() => {
      screen.getByRole('button', { name: 'CONTROL' }).click()
    })
    act(() => {
      screen.getByRole('button', { name: /EMERGENCY STOP/i }).click()
    })
    act(() => {
      screen.getByRole('button', { name: /EVENTS/i }).click()
    })

    const main = screen.getByRole('main', { name: 'Events' })
    expect(main.textContent).toContain('EMERGENCY_STOP')
    expect(main.textContent).toContain('ACTIVE WARNINGS & CAUTIONS')

    act(() => {
      screen.getByRole('button', { name: 'CLEAR' }).click()
    })
    expect(screen.getByText('NO EVENTS RECORDED')).toBeTruthy()
  })

  it('tab SETTINGS menampilkan informasi perangkat/koneksi nyata dan Test Conductor (fault injection)', () => {
    render(<Dashboard />)

    act(() => {
      screen.getByRole('button', { name: /SETTINGS/i }).click()
    })

    const main = screen.getByRole('main', { name: 'Settings' })
    expect(main.textContent).toContain('LOCAL SIMULATION')
    expect(main.textContent).toContain('CTRL: BROWSER (LOCAL)')
    expect(main.textContent).toContain('FAULT INJECTION')
    expect(main.textContent).toContain('AIRSPEED (IAS)')

    const hydRow = screen.getByText('HYD PRESSURE LOW').closest('.fault-row')!
    act(() => {
      hydRow.querySelector('button')!.click()
    })

    expect(screen.getByText('1 ACTIVE')).toBeTruthy()

    act(() => {
      screen.getByRole('button', { name: 'CONTROL' }).click()
    })
    expect(screen.getByRole('button', { name: /RETRACT/i }).className).toContain('is-warning')
  })

  it('RemoteDashboard pada mobile menampilkan status BACKEND jujur, sinkron SSE, dan aksi lupa token', () => {
    FakeEventSource.instances = []
    localStorage.setItem('lgcs-access-token', 'token-rahasia')
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) }),
    )

    render(<RemoteDashboard />)
    const source = FakeEventSource.instances[0]

    expect(document.querySelector('.m-topbar')?.textContent).toContain('CONNECTING')

    act(() => {
      source.onopen?.()
      source.emit('sim-state', {
        version: 1,
        state: { ...createInitialGearState(), position: 50, status: 'STOPPED' },
        hydraulics: createInitialHydraulicState(),
        serverTimeMs: Date.now(),
      })
    })

    expect(document.querySelector('.m-topbar')?.textContent).toContain('BACKEND LINK')
    expect(document.querySelector('.m-pos-readout')?.textContent).toContain('50.0%')

    act(() => {
      screen.getByRole('button', { name: /SETTINGS/i }).click()
    })

    expect(screen.getByText('SAVED IN BROWSER')).toBeTruthy()
    act(() => {
      screen.getByRole('button', { name: 'FORGET SERVER ACCESS TOKEN' }).click()
    })
    expect(localStorage.getItem('lgcs-access-token')).toBeNull()
    expect(screen.getByText('NOT SET')).toBeTruthy()
  })

  it('viewport desktop (> 760px) tetap merender DesktopDashboard tanpa terpengaruh', () => {
    mockMobileMatchMedia(false)
    render(<Dashboard />)

    expect(document.querySelector('.lgcs-shell')).not.toBeNull()
    expect(document.querySelector('.mobile-operator-view')).toBeNull()
  })
})
