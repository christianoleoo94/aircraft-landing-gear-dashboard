/*
 * RING BUFFER TELEMETRI (60 detik terakhir)
 *
 * Disimpan DI LUAR state React supaya penambahan sampel 10x per detik
 * tidak membuat seluruh Dashboard re-render. Hanya komponen yang
 * berlangganan (sparkline) yang dirender ulang, lewat
 * useSyncExternalStore.
 */

export type TelemetrySample = {
  // Waktu sampel (performance.now(), ms).
  t: number
  pressureBar: number
  flowRateLpm: number
  strokeMm: number
}

export const HISTORY_WINDOW_MS = 60_000
export const HISTORY_INTERVAL_MS = 100
export const HISTORY_CAPACITY = HISTORY_WINDOW_MS / HISTORY_INTERVAL_MS // 600

/* ---------------- RING BUFFER GENERIK ---------------- */

export type RingBuffer<T> = {
  readonly capacity: number
  readonly size: number
  push(item: T): void
  clear(): void
  // Urutan: terlama -> terbaru.
  toArray(): T[]
}

export function createRingBuffer<T>(capacity: number): RingBuffer<T> {
  const items: Array<T | undefined> = new Array(capacity)

  let start = 0
  let count = 0

  return {
    capacity,

    get size() {
      return count
    },

    push(item: T) {
      if (count < capacity) {
        items[(start + count) % capacity] = item
        count++
      } else {
        // Penuh: timpa yang terlama.
        items[start] = item
        start = (start + 1) % capacity
      }
    },

    clear() {
      items.fill(undefined)
      start = 0
      count = 0
    },

    toArray() {
      const out: T[] = []

      for (let i = 0; i < count; i++) {
        out.push(items[(start + i) % capacity] as T)
      }

      return out
    },
  }
}

/* ---------------- STORE UNTUK useSyncExternalStore ---------------- */

export type TelemetryHistory = {
  readonly capacity: number
  push(sample: TelemetrySample): void
  clear(): void
  // Referensi array stabil sampai ada sampel baru (syarat useSyncExternalStore).
  getSnapshot(): readonly TelemetrySample[]
  subscribe(listener: () => void): () => void
}

export function createTelemetryHistory(
  capacity: number = HISTORY_CAPACITY,
): TelemetryHistory {
  const ring = createRingBuffer<TelemetrySample>(capacity)
  const listeners = new Set<() => void>()

  let snapshot: readonly TelemetrySample[] = []
  let dirty = false

  const notify = () => {
    for (const listener of listeners) listener()
  }

  return {
    capacity,

    push(sample) {
      ring.push(sample)
      dirty = true
      notify()
    },

    clear() {
      ring.clear()
      dirty = true
      notify()
    },

    getSnapshot() {
      if (dirty) {
        snapshot = ring.toArray()
        dirty = false
      }

      return snapshot
    },

    subscribe(listener) {
      listeners.add(listener)

      return () => {
        listeners.delete(listener)
      }
    },
  }
}
