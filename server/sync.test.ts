// @vitest-environment node
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/*
 * UJI INTEGRASI: server sungguhan + dua "layar" (laptop dan HP).
 * Skenario utama proyek: perintah dari satu layar harus terlihat di layar lain.
 */

const TOKEN = 'test-token-123'
const PORT = 20000 + Math.floor(Math.random() * 20000)
const BASE = `http://127.0.0.1:${PORT}`

let child: ChildProcess

type SseEvent = { event: string; data: any } // eslint-disable-line @typescript-eslint/no-explicit-any

// Klien SSE minimal: mengumpulkan semua event yang diterima.
async function openStream(name: string) {
  const controller = new AbortController()
  const received: SseEvent[] = []

  const res = await fetch(`${BASE}/api/stream?deviceId=${name}&deviceName=${name}`, {
    signal: controller.signal,
  })

  const reader = res.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  void (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        buffer += decoder.decode(value, { stream: true })
        let idx
        while ((idx = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)
          const ev = /^event: (.*)$/m.exec(block)?.[1]
          const data = /^data: (.*)$/m.exec(block)?.[1]
          if (ev && data) received.push({ event: ev, data: JSON.parse(data) })
        }
      }
    } catch {
      /* dihentikan oleh abort */
    }
  })()

  const states = () => received.filter((e) => e.event === 'sim-state').map((e) => e.data.state)

  return { received, states, close: () => controller.abort() }
}

async function post(path: string, body: unknown, token: string | null = TOKEN) {
  return fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function waitFor(check: () => boolean, timeoutMs = 4000) {
  const t0 = Date.now()
  while (!check()) {
    if (Date.now() - t0 > timeoutMs) throw new Error('waitFor timeout')
    await sleep(25)
  }
}

beforeAll(async () => {
  child = spawn(process.execPath, ['--import', 'tsx', 'server/index.mjs'], {
    env: {
      ...process.env,
      LGCS_PORT: String(PORT),
      LGCS_HOST: '127.0.0.1',
      LGCS_ACCESS_TOKEN: TOKEN,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server tidak naik')), 10000)
    child.stdout!.on('data', (chunk) => {
      if (String(chunk).includes('listening')) {
        clearTimeout(timer)
        resolve()
      }
    })
    child.on('error', reject)
  })
}, 15000)

afterAll(() => {
  child?.kill()
})

describe('Sinkronisasi laptop dan HP lewat server', () => {
  it('layar baru langsung menerima status gear (sim-init)', async () => {
    const laptop = await openStream('laptop-init')
    await waitFor(() => laptop.received.some((e) => e.event === 'sim-init'))
    const init = laptop.received.find((e) => e.event === 'sim-init')!.data
    expect(init.state.status).toBe('EXTENDED')
    expect(init.state.position).toBe(100)
    laptop.close()
  })

  it('perintah tanpa token ditolak, token salah ditolak', async () => {
    expect((await post('/api/sim/command', { command: 'RETRACT' }, null)).status).toBe(401)
    expect((await post('/api/sim/command', { command: 'RETRACT' }, 'salah')).status).toBe(401)
  })

  it('RETRACT dari HP -> gear di laptop JUGA bergerak dan mencapai RETRACTED', async () => {
    const laptop = await openStream('laptop')
    const phone = await openStream('phone')
    await waitFor(() => laptop.received.some((e) => e.event === 'sim-init') && phone.received.some((e) => e.event === 'sim-init'))

    const res = await post('/api/sim/command', { command: 'RETRACT' }) // dikirim "dari HP"
    expect(res.status).toBe(200)
    expect((await res.json()).accepted).toBe(true)

    // Kedua layar melihat gerak yang sama.
    await waitFor(() => laptop.states().some((s) => s.status === 'RETRACTING'))
    await waitFor(() => phone.states().some((s) => s.status === 'RETRACTING'))
    await waitFor(() => laptop.states().some((s) => s.position < 90 && s.position > 5))
    await waitFor(() => phone.states().some((s) => s.position < 90 && s.position > 5))

    // Selesai (~9 s) dan keduanya berakhir di status yang sama.
    await waitFor(() => laptop.states().some((s) => s.status === 'RETRACTED'), 12000)
    await waitFor(() => phone.states().some((s) => s.status === 'RETRACTED'), 12000)

    const lastLaptop = laptop.states().at(-1)
    const lastPhone = phone.states().at(-1)
    expect(lastLaptop.position).toBe(0)
    expect(lastPhone.position).toBe(0)
    expect(lastLaptop.cycleCount).toBe(lastPhone.cycleCount)

    // Event log juga sampai ke kedua layar.
    expect(laptop.received.some((e) => e.event === 'sim-event' && e.data.event === 'RETRACT_CYCLE')).toBe(true)
    expect(phone.received.some((e) => e.event === 'sim-event' && e.data.event === 'RETRACT_CYCLE')).toBe(true)

    laptop.close()
    phone.close()
  }, 25000)

  it('layar yang bergabung belakangan langsung melihat status terkini', async () => {
    const late = await openStream('late')
    await waitFor(() => late.received.some((e) => e.event === 'sim-init'))
    const init = late.received.find((e) => e.event === 'sim-init')!.data
    expect(init.state.status).toBe('RETRACTED')
    expect(init.events.length).toBeGreaterThan(0)
    late.close()
  })

  it('interlock server: perintah yang tidak boleh ditolak dan tercatat', async () => {
    const screen = await openStream('screen')
    await waitFor(() => screen.received.some((e) => e.event === 'sim-init'))
    // Sudah RETRACTED: RETRACT lagi harus ditolak (bukan error HTTP).
    const res = await post('/api/sim/command', { command: 'RETRACT' })
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.accepted).toBe(false)
    await waitFor(() =>
      screen.received.some((e) => e.event === 'sim-event' && e.data.event === 'RETRACT_CMD' && e.data.status === 'REJECTED'),
    )
    screen.close()
  })

  it('fault dan airspeed dari satu layar terlihat di layar lain', async () => {
    const other = await openStream('other')
    await waitFor(() => other.received.some((e) => e.event === 'sim-init'))

    expect((await post('/api/sim/fault', { fault: 'ACTUATOR_SLOW', active: true })).status).toBe(200)
    expect((await post('/api/sim/airspeed', { kt: 300 })).status).toBe(200)
    await waitFor(() => other.states().some((s) => s.faults.ACTUATOR_SLOW === true && s.airspeedKt === 300))

    // Input tidak valid ditolak.
    expect((await post('/api/sim/fault', { fault: 'BUKAN_FAULT', active: true })).status).toBe(400)
    expect((await post('/api/sim/command', { command: 'HACK' })).status).toBe(400)

    // Bersihkan.
    await post('/api/sim/faults/clear', {})
    await post('/api/sim/airspeed', { kt: 0 })
    await waitFor(() => other.states().some((s) => s.faults.ACTUATOR_SLOW === false && s.airspeedKt === 0))
    other.close()
  })

  it('keepalive: layar diam tetap menerima snapshot berkala', async () => {
    const idle = await openStream('idle')
    await waitFor(() => idle.received.filter((e) => e.event === 'sim-state').length >= 2, 4000)
    idle.close()
  })

  it('/api/ping dan /api/health menjawab', async () => {
    expect((await (await fetch(`${BASE}/api/ping`)).json()).ok).toBe(true)
    const health = await (await fetch(`${BASE}/api/health`)).json()
    expect(health.ok).toBe(true)
    expect(health.physicalCommandsEnabled).toBe(false)
  })
})
