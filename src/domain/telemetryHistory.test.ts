// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import {
  HISTORY_CAPACITY,
  createRingBuffer,
  createTelemetryHistory,
} from './telemetryHistory'

describe('Ring buffer & riwayat telemetri', () => {
  it('menyimpan urut terlama->terbaru, menimpa yang terlama saat penuh', () => {
    const rb = createRingBuffer<number>(5)
    ;[1, 2, 3].forEach((n) => rb.push(n))
    expect(rb.toArray()).toEqual([1, 2, 3]); expect(rb.size).toBe(3)
    ;[4, 5, 6, 7, 8].forEach((n) => rb.push(n))
    expect(rb.toArray()).toEqual([4, 5, 6, 7, 8]); expect(rb.size).toBe(5)
    rb.clear(); expect(rb.toArray()).toEqual([]); expect(rb.size).toBe(0)
    rb.push(9); expect(rb.toArray()).toEqual([9])
  })
  it('kapasitas default = 60 detik / 100 ms = 600 sampel', () => {
    expect(HISTORY_CAPACITY).toBe(600)
    expect(createTelemetryHistory().capacity).toBe(600)
  })
  it('snapshot stabil (referensi sama) sampai ada sampel baru; subscribe/unsubscribe', () => {
    const h = createTelemetryHistory(10)
    const listener = vi.fn()
    const off = h.subscribe(listener)
    const a = h.getSnapshot(); expect(h.getSnapshot()).toBe(a)
    h.push({ t: 1, pressureBar: 1, flowRateLpm: 1, strokeMm: 1 })
    expect(listener).toHaveBeenCalledTimes(1)
    const b = h.getSnapshot(); expect(b).not.toBe(a); expect(b).toHaveLength(1); expect(h.getSnapshot()).toBe(b)
    off(); h.push({ t: 2, pressureBar: 1, flowRateLpm: 1, strokeMm: 1 })
    expect(listener).toHaveBeenCalledTimes(1)
  })
})
