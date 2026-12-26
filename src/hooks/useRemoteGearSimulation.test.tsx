import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createInitialGearState } from '../controllers/landingGearController'
import { createInitialHydraulicState } from '../domain/hydraulics'
import RemoteDashboard from '../pages/RemoteDashboard'
import { useRemoteGearSimulation } from './useRemoteGearSimulation'

// EventSource palsu: test yang memutuskan kapan "server" mengirim apa.
class FakeEventSource {
  static instances: FakeEventSource[] = []
  url: string
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  closed = false
  private handlers = new Map<string, Array<(e: MessageEvent<string>) => void>>()

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, handler: (e: MessageEvent<string>) => void) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler])
  }

  close() {
    this.closed = true
  }

  emit(type: string, data: unknown) {
    const event = { data: JSON.stringify(data) } as MessageEvent<string>
    for (const handler of this.handlers.get(type) ?? []) handler(event)
  }
}

const fetchMock = vi.fn()

function snapshot(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    state: { ...createInitialGearState(), ...overrides },
    hydraulics: createInitialHydraulicState(),
    serverTimeMs: Date.now(),
  }
}

const server = () => FakeEventSource.instances[FakeEventSource.instances.length - 1]

beforeEach(() => {
  FakeEventSource.instances = []
  localStorage.clear()
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true }) })
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Klien server: status koneksi', () => {
  it('mulai CONNECTING, lalu CONNECTED saat terbuka, DISCONNECTED saat error', () => {
    const { result } = renderHook(() => useRemoteGearSimulation())
    expect(result.current.link.mode).toBe('BACKEND')
    expect(result.current.link.state).toBe('CONNECTING')

    act(() => server().onopen?.())
    expect(result.current.link.state).toBe('CONNECTED')

    act(() => server().onerror?.())
    expect(result.current.link.state).toBe('DISCONNECTED')
  })

  it('tersambung ke /api/stream dengan identitas perangkat', () => {
    renderHook(() => useRemoteGearSimulation())
    expect(server().url).toContain('/api/stream?')
    expect(server().url).toContain('deviceId=')
    expect(server().url).toContain('deviceName=')
  })

  it('tanpa data > 3 detik saat "terbuka" = STALE; data baru memulihkannya', () => {
    vi.useFakeTimers()
    const { result } = renderHook(() => useRemoteGearSimulation())
    act(() => server().onopen?.())
    expect(result.current.link.state).toBe('CONNECTED')

    act(() => { vi.advanceTimersByTime(4500) })
    expect(result.current.link.state).toBe('STALE')

    act(() => server().emit('sim-state', snapshot()))
    expect(result.current.link.state).toBe('CONNECTED')
  })

  it('menutup stream saat komponen dilepas', () => {
    const { unmount } = renderHook(() => useRemoteGearSimulation())
    const source = server()
    unmount()
    expect(source.closed).toBe(true)
  })
})

describe('Klien server: status gear berasal dari server', () => {
  it('sim-init mengisi state dan log; sim-state memperbarui posisi', () => {
    const { result } = renderHook(() => useRemoteGearSimulation())

    act(() => server().emit('sim-init', {
      ...snapshot({ position: 100, status: 'EXTENDED' }),
      events: [{ id: 'e1', timestamp: 1, event: 'EXTEND_CYCLE', status: 'COMPLETE', details: 'x' }],
    }))
    expect(result.current.state.status).toBe('EXTENDED')
    expect(result.current.events.map((e) => e.id)).toEqual(['e1'])

    act(() => server().emit('sim-state', snapshot({ position: 42, status: 'RETRACTING', movementDirection: 'RETRACT' })))
    expect(result.current.state.position).toBe(42)
    expect(result.current.state.status).toBe('RETRACTING')
    expect(result.current.telemetry.position).toBeCloseTo(42)
  })

  it('sim-event ditambahkan di depan dan tidak dobel', () => {
    const { result } = renderHook(() => useRemoteGearSimulation())
    const e2 = { id: 'e2', timestamp: 2, event: 'RETRACT_CMD', status: 'ACCEPTED', details: 'y' }

    act(() => server().emit('sim-event', e2))
    act(() => server().emit('sim-event', e2))
    expect(result.current.events).toHaveLength(1)
    expect(result.current.events[0].id).toBe('e2')
  })

  it('alert diturunkan dari state server (POSITION_SENSOR_FAIL)', () => {
    const { result } = renderHook(() => useRemoteGearSimulation())
    const base = createInitialGearState()
    act(() => server().emit('sim-state', snapshot({ faults: { ...base.faults, ACTUATOR_JAM: true } })))
    expect(result.current.alerts.length).toBeGreaterThan(0)
    expect(result.current.unackCaution || result.current.unackWarning).toBe(true)
  })
})

describe('Klien server: perintah dikirim ke server', () => {
  it('executeCommand POST ke /api/sim/command dengan Bearer token tersimpan', async () => {
    localStorage.setItem('lgcs-access-token', 'abc123')
    const { result } = renderHook(() => useRemoteGearSimulation())

    await act(async () => { result.current.executeCommand('RETRACT') })

    const call = fetchMock.mock.calls.find((c) => c[0] === '/api/sim/command')!
    expect(call[1].method).toBe('POST')
    expect(call[1].headers.authorization).toBe('Bearer abc123')
    expect(JSON.parse(call[1].body)).toEqual({ command: 'RETRACT' })
  })

  it('tanpa token: menanyakan token sekali lalu menyimpannya', async () => {
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('  1234  ')
    const { result } = renderHook(() => useRemoteGearSimulation())

    await act(async () => { result.current.executeCommand('RETRACT') })
    await act(async () => { result.current.executeCommand('STOP') })

    expect(prompt).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('lgcs-access-token')).toBe('1234')
  })

  it('token ditolak (401): dihapus, ditanya ulang, lalu dicoba lagi', async () => {
    localStorage.setItem('lgcs-access-token', 'salah')
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue('benar')
    // Hanya percobaan pertama ke /api/sim/command yang ditolak (ping tidak ikut).
    let commandCalls = 0
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/sim/command' && commandCalls++ === 0) {
        return { ok: false, status: 401, json: async () => ({}) }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) }
    })

    const { result } = renderHook(() => useRemoteGearSimulation())
    await act(async () => { result.current.executeCommand('EXTEND') })

    expect(prompt).toHaveBeenCalledTimes(1)
    const posts = fetchMock.mock.calls.filter((c) => c[0] === '/api/sim/command')
    expect(posts).toHaveLength(2)
    expect(posts[1][1].headers.authorization).toBe('Bearer benar')
    expect(localStorage.getItem('lgcs-access-token')).toBe('benar')
  })

  it('token tidak diisi: perintah tidak dikirim dan dicatat di log layar', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue(null)
    const { result } = renderHook(() => useRemoteGearSimulation())

    await act(async () => { result.current.executeCommand('RETRACT') })

    expect(fetchMock.mock.calls.some((c) => c[0] === '/api/sim/command')).toBe(false)
    expect(result.current.events[0].status).toBe('NOT SENT')
  })

  it('server tidak terjangkau: dicatat sebagai NOT SENT', async () => {
    localStorage.setItem('lgcs-access-token', 'abc')
    fetchMock.mockImplementation(async (path: string) => {
      if (path === '/api/ping') return { ok: true, status: 200 }
      throw new Error('network down')
    })
    const { result } = renderHook(() => useRemoteGearSimulation())

    await act(async () => { result.current.executeCommand('RETRACT') })
    expect(result.current.events[0]).toMatchObject({ status: 'NOT SENT', details: 'SERVER UNREACHABLE' })
  })

  it('fault, airspeed, dan clear-all memakai endpoint yang benar', async () => {
    localStorage.setItem('lgcs-access-token', 'abc')
    const { result } = renderHook(() => useRemoteGearSimulation())

    await act(async () => {
      result.current.injectFault('ACTUATOR_SLOW')
      result.current.clearFault('ACTUATOR_SLOW')
      result.current.setAirspeed(180)
      result.current.clearAllFaults()
    })

    const bodies = (path: string) =>
      fetchMock.mock.calls.filter((c) => c[0] === path).map((c) => JSON.parse(c[1].body))

    expect(bodies('/api/sim/fault')).toEqual([
      { fault: 'ACTUATOR_SLOW', active: true },
      { fault: 'ACTUATOR_SLOW', active: false },
    ])
    expect(bodies('/api/sim/airspeed')).toEqual([{ kt: 180 }])
    expect(bodies('/api/sim/faults/clear')).toHaveLength(1)
  })
})

describe('RemoteDashboard: indikator jujur untuk koneksi server', () => {
  it('menampilkan status BACKEND (bukan simulasi lokal) dan gear dari server', () => {
    render(<RemoteDashboard />)
    const text = () => document.body.textContent ?? ''

    expect(text()).toContain('CONNECTING')
    expect(text()).toContain('CTRL: BACKEND')
    expect(text()).not.toContain('LOCAL SIMULATION')
    expect(text()).not.toContain('CTRL: BROWSER (LOCAL)')

    act(() => { server().onopen?.() })
    act(() => { server().emit('sim-state', snapshot({ cycleCount: 7 })) })

    expect(text()).toContain('BACKEND CONNECTED')
    expect(text()).toContain('#007') // CYCLE TOTAL berasal dari server

    act(() => { server().onerror?.() })
    expect(text()).toContain('BACKEND DISCONNECTED')
  })
})
