// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { HYDRAULIC_SAMPLE_MS } from './hydraulics'
import { LOCAL_SIMULATION_LINK, describeDataLink } from './dataLink'
import type { DataLinkStatus, LinkState } from './dataLink'

const backend = (state: LinkState, patch: Partial<DataLinkStatus> = {}): DataLinkStatus => ({
  mode: 'BACKEND',
  state,
  rttMs: null,
  nodeId: null,
  sampleHz: 20,
  ...patch,
})

describe('describeDataLink: simulasi lokal (kondisi saat ini)', () => {
  const view = describeDataLink(LOCAL_SIMULATION_LINK)

  it('tidak mengklaim bus, node, RTT, atau hardware', () => {
    expect(view.pill).toBe('● LOCAL SIMULATION')
    expect(view.status).toBe('SIMULATOR RUNNING')
    expect(view.controller).toBe('CTRL: BROWSER (LOCAL)')
    expect(view.rtt).toBe('RTT N/A')
    expect(view.node).toBe('NODE N/A')
    expect(view.runtime).toBe('NO HARDWARE LINK // LOCAL SIM')
    expect(view.modeLabel).toBe('SIMULATION')
    expect(view.tone).toBe('sim')
  })

  it('laju sampel diturunkan dari konstanta sampler, bukan angka tetap', () => {
    expect(LOCAL_SIMULATION_LINK.sampleHz).toBe(1000 / HYDRAULIC_SAMPLE_MS)
    expect(view.stream).toBe(`SAMPLE / ${1000 / HYDRAULIC_SAMPLE_MS}Hz`)
  })

  it('RTT dan node TIDAK PERNAH tampil di simulasi lokal, walau field-nya terisi (anti angka karangan)', () => {
    const forced = describeDataLink({ ...LOCAL_SIMULATION_LINK, rttMs: 4, nodeId: '0x24' })
    expect(forced.rtt).toBe('RTT N/A')
    expect(forced.node).toBe('NODE N/A')
  })

  it('mode lokal mengabaikan state apa pun', () => {
    for (const state of ['SIMULATION', 'CONNECTED', 'DISCONNECTED'] as const) {
      expect(describeDataLink({ ...LOCAL_SIMULATION_LINK, state }).tone).toBe('sim')
    }
  })
})

describe('describeDataLink: backend (kontrak untuk Fase 5)', () => {
  it('CONNECTED menampilkan RTT terukur dan node asli', () => {
    const v = describeDataLink(backend('CONNECTED', { rttMs: 12.4, nodeId: 'RIG-01' }))
    expect([v.tone, v.pill, v.status, v.controller]).toEqual(['ok', '● BACKEND LINK', 'BACKEND CONNECTED', 'CTRL: BACKEND'])
    expect(v.rtt).toBe('RTT 12 ms')
    expect(v.node).toBe('NODE RIG-01')
    expect(v.runtime).toBe('BACKEND LINK ACTIVE')
    expect(v.modeLabel).toBe('TEST STAND')
  })

  it('format RTT: 1 desimal di bawah 10 ms, bulat di atasnya', () => {
    expect(describeDataLink(backend('CONNECTED', { rttMs: 3.26 })).rtt).toBe('RTT 3.3 ms')
    expect(describeDataLink(backend('CONNECTED', { rttMs: 9.94 })).rtt).toBe('RTT 9.9 ms')
    expect(describeDataLink(backend('CONNECTED', { rttMs: 10 })).rtt).toBe('RTT 10 ms')
    expect(describeDataLink(backend('CONNECTED', { rttMs: 0 })).rtt).toBe('RTT 0.0 ms')
  })

  it('RTT tidak valid / tidak terukur -> N/A, tidak pernah angka tebakan', () => {
    for (const rttMs of [null, Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(describeDataLink(backend('CONNECTED', { rttMs })).rtt).toBe('RTT N/A')
    }
  })

  it('nodeId kosong / spasi -> NODE N/A', () => {
    expect(describeDataLink(backend('CONNECTED', { nodeId: '' })).node).toBe('NODE N/A')
    expect(describeDataLink(backend('CONNECTED', { nodeId: '   ' })).node).toBe('NODE N/A')
    expect(describeDataLink(backend('CONNECTED', { nodeId: null })).node).toBe('NODE N/A')
  })

  it('CONNECTING / STALE / DISCONNECTED: nada peringatan, RTT lama tidak ditampilkan', () => {
    const connecting = describeDataLink(backend('CONNECTING', { rttMs: 5 }))
    const stale = describeDataLink(backend('STALE', { rttMs: 5 }))
    const lost = describeDataLink(backend('DISCONNECTED', { rttMs: 5 }))

    expect([connecting.tone, stale.tone, lost.tone]).toEqual(['warning', 'warning', 'error'])
    expect([connecting.pill, stale.pill, lost.pill]).toEqual(['● CONNECTING', '● DATA STALE', '● LINK LOST'])
    expect([connecting.runtime, stale.runtime, lost.runtime]).toEqual([
      'BACKEND LINK PENDING',
      'BACKEND DATA STALE',
      'BACKEND LINK LOST',
    ])
    for (const v of [connecting, stale, lost]) {
      expect(v.rtt).toBe('RTT N/A')
      expect(v.modeLabel).toBe('NO DATA')
    }
  })

  it('state "SIMULATION" pada mode BACKEND diperlakukan sebagai CONNECTING', () => {
    expect(describeDataLink(backend('SIMULATION')).tone).toBe('warning')
    expect(describeDataLink(backend('SIMULATION')).pill).toBe('● CONNECTING')
  })
})

describe('describeDataLink: laju sampel', () => {
  it('format: bulat tanpa desimal, pecahan 1 desimal', () => {
    expect(describeDataLink(backend('CONNECTED', { sampleHz: 20 })).stream).toBe('SAMPLE / 20Hz')
    expect(describeDataLink(backend('CONNECTED', { sampleHz: 12.5 })).stream).toBe('SAMPLE / 12.5Hz')
  })

  it('tidak valid -> N/A', () => {
    for (const sampleHz of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(describeDataLink(backend('CONNECTED', { sampleHz })).stream).toBe('SAMPLE / N/A')
    }
  })
})

describe('describeDataLink: invarian anti-klaim-palsu', () => {
  it('RTT selalu berbentuk "RTT N/A" atau "RTT <angka> ms" untuk semua kombinasi', () => {
    const states: LinkState[] = ['SIMULATION', 'CONNECTING', 'CONNECTED', 'STALE', 'DISCONNECTED']

    for (const mode of ['LOCAL_SIMULATION', 'BACKEND'] as const)
      for (const state of states)
        for (const rttMs of [null, 0, 3.2, 40, Number.NaN]) {
          const v = describeDataLink({ mode, state, rttMs, nodeId: null, sampleHz: 20 })
          expect(v.rtt).toMatch(/^RTT (N\/A|\d+(\.\d)? ms)$/)
        }
  })

  it('teks karangan lama tidak pernah dihasilkan', () => {
    const states: LinkState[] = ['SIMULATION', 'CONNECTING', 'CONNECTED', 'STALE', 'DISCONNECTED']
    const fake = ['ACTIVE BUS', '4ms', '0x24', '60Hz', 'SYSTEM ONLINE', 'LINK ACTIVE']

    for (const mode of ['LOCAL_SIMULATION', 'BACKEND'] as const)
      for (const state of states) {
        const v = describeDataLink({ mode, state, rttMs: null, nodeId: null, sampleHz: 20 })
        const all = Object.values(v).join(' | ')
        for (const f of fake) expect(all, f).not.toContain(f.replace('LINK ACTIVE', 'SIMULATION LINK ACTIVE'))
      }
  })
})
