import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

// Server memegang SATU simulasi. Laptop dan HP hanya menampilkan statusnya
// dan mengirim perintah, sehingga semua layar selalu selaras.
// (File TypeScript ini dimuat lewat tsx: lihat script "server" di package.json.)
import { createSimulationEngine } from '../src/engine/simulationEngine.ts'
import { FAULT_IDS } from '../src/types/landingGear.ts'

const HOST = process.env.LGCS_HOST || '0.0.0.0'
const PORT = Number(process.env.LGCS_PORT || 8787)
const ACCESS_TOKEN = process.env.LGCS_ACCESS_TOKEN || '1234'
const LEASE_TTL_MS = 15_000
const MAX_BODY_BYTES = 16 * 1024
const SIM_TICK_MS = 25
// Snapshot dikirim paling tidak sekali per detik walau tidak ada perubahan,
// supaya klien bisa membedakan "diam" dari "koneksi putus".
const SIM_KEEPALIVE_MS = 1000
const SIM_COMMANDS = new Set([
  'EXTEND',
  'RETRACT',
  'STOP',
  'EMERGENCY_STOP',
  'RESET_ESTOP',
  'OPERATOR_RESET',
])

// Deliberately remains "none" until the real controller model and protocol
// are identified and a reviewed hardware adapter is implemented.
const hardware = { adapter: 'none', connected: false, mode: 'not-configured' }
let controlLease = null
const streams = new Set()
const devices = new Map()
const engine = createSimulationEngine()

function json(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(payload))
}

function sendEvent(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

function publicLease() {
  if (!controlLease) return null
  return {
    deviceId: controlLease.deviceId,
    operatorId: controlLease.operatorId,
    expiresAt: controlLease.expiresAt,
  }
}

function broadcast(event, data) {
  for (const client of streams) {
    try { sendEvent(client.res, event, data) } catch { streams.delete(client) }
  }
}

function expireLease() {
  if (controlLease && Date.now() >= controlLease.expiresAt) {
    controlLease = null
    broadcast('control-authority', { lease: null, reason: 'LEASE_EXPIRED' })
  }
}

function authorized(req) {
  if (!ACCESS_TOKEN) return false
  return req.headers.authorization === `Bearer ${ACCESS_TOKEN}`
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
        reject(new Error('BODY_TOO_LARGE'))
        req.destroy()
      }
    })
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}) }
      catch { reject(new Error('INVALID_JSON')) }
    })
    req.on('error', reject)
  })
}

function requireAuth(req, res) {
  if (!ACCESS_TOKEN) {
    json(res, 503, { ok: false, code: 'CONTROL_AUTH_NOT_CONFIGURED', message: 'Set LGCS_ACCESS_TOKEN before enabling control authority.' })
    return false
  }
  if (!authorized(req)) {
    json(res, 401, { ok: false, code: 'UNAUTHORIZED' })
    return false
  }
  return true
}

// Setiap event engine (perintah diterima/ditolak, fault, dll.) disiarkan ke semua layar.
engine.onEvent((event) => broadcast('sim-event', event))

let lastSimVersion = -1
let lastSimSentAt = 0
const simTimer = setInterval(() => {
  const version = engine.tick()
  const nowMs = Date.now()
  if (version !== lastSimVersion || nowMs - lastSimSentAt >= SIM_KEEPALIVE_MS) {
    lastSimVersion = version
    lastSimSentAt = nowMs
    broadcast('sim-state', engine.getSnapshot())
  }
}, SIM_TICK_MS)

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  expireLease()

  if (req.method === 'GET' && url.pathname === '/api/ping') {
    return json(res, 200, { ok: true, serverTime: Date.now() })
  }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    return json(res, 200, {
      ok: true,
      service: 'LGCS Edge Coordination Server',
      uptimeSeconds: Math.floor(process.uptime()),
      hardware,
      connectedDevices: devices.size,
      controlLease: publicLease(),
      controlEnabled: Boolean(ACCESS_TOKEN),
      physicalCommandsEnabled: false,
      simulation: 'server',
    })
  }

  if (req.method === 'GET' && url.pathname === '/api/devices') {
    return json(res, 200, { devices: [...devices.values()], controlLease: publicLease() })
  }

  if (req.method === 'GET' && url.pathname === '/api/stream') {
    const deviceId = (url.searchParams.get('deviceId') || `viewer-${randomUUID()}`).slice(0, 80)
    const deviceName = (url.searchParams.get('deviceName') || 'Unknown viewer').slice(0, 80)
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    const client = { res, deviceId }
    streams.add(client)
    devices.set(deviceId, { deviceId, deviceName, connectedAt: Date.now(), role: 'monitor' })
    sendEvent(res, 'snapshot', { hardware, devices: [...devices.values()], controlLease: publicLease() })
    // Layar yang baru tersambung langsung menerima status gear dan log saat ini.
    sendEvent(res, 'sim-init', { ...engine.getSnapshot(), events: engine.getEvents() })
    broadcast('devices', { devices: [...devices.values()] })
    const heartbeat = setInterval(() => {
      try { res.write(': heartbeat\n\n') } catch { clearInterval(heartbeat) }
    }, 15_000)
    req.on('close', () => {
      clearInterval(heartbeat)
      streams.delete(client)
      // Keep the device listed while another stream for the same ID exists.
      if (![...streams].some((item) => item.deviceId === deviceId)) devices.delete(deviceId)
      broadcast('devices', { devices: [...devices.values()] })
    })
    return
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/control/')) {
    if (!requireAuth(req, res)) return
    let body
    try { body = await readJson(req) }
    catch (error) { return json(res, 400, { ok: false, code: error.message }) }

    const deviceId = typeof body.deviceId === 'string' ? body.deviceId.slice(0, 80) : ''
    const operatorId = typeof body.operatorId === 'string' ? body.operatorId.slice(0, 80) : 'operator'
    if (!deviceId) return json(res, 400, { ok: false, code: 'DEVICE_ID_REQUIRED' })

    if (url.pathname === '/api/control/claim') {
      if (controlLease && controlLease.deviceId !== deviceId) {
        return json(res, 409, { ok: false, code: 'CONTROL_ALREADY_HELD', lease: publicLease() })
      }
      controlLease = { deviceId, operatorId, leaseId: randomUUID(), expiresAt: Date.now() + LEASE_TTL_MS }
      broadcast('control-authority', { lease: publicLease(), reason: 'CLAIMED' })
      return json(res, 200, { ok: true, leaseId: controlLease.leaseId, lease: publicLease(), ttlMs: LEASE_TTL_MS })
    }

    if (url.pathname === '/api/control/heartbeat') {
      if (!controlLease || controlLease.deviceId !== deviceId || body.leaseId !== controlLease.leaseId) {
        return json(res, 409, { ok: false, code: 'CONTROL_LEASE_INVALID' })
      }
      controlLease.expiresAt = Date.now() + LEASE_TTL_MS
      return json(res, 200, { ok: true, lease: publicLease(), ttlMs: LEASE_TTL_MS })
    }

    if (url.pathname === '/api/control/release') {
      if (!controlLease || controlLease.deviceId !== deviceId || body.leaseId !== controlLease.leaseId) {
        return json(res, 409, { ok: false, code: 'CONTROL_LEASE_INVALID' })
      }
      controlLease = null
      broadcast('control-authority', { lease: null, reason: 'RELEASED' })
      return json(res, 200, { ok: true, lease: null })
    }
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/sim/')) {
    if (!requireAuth(req, res)) return
    let body
    try { body = await readJson(req) }
    catch (error) { return json(res, 400, { ok: false, code: error.message }) }

    if (url.pathname === '/api/sim/command') {
      if (!SIM_COMMANDS.has(body.command)) return json(res, 400, { ok: false, code: 'INVALID_COMMAND' })
      const result = engine.execute(body.command)
      return json(res, 200, { ok: true, accepted: result.accepted, reason: result.reason ?? null })
    }

    if (url.pathname === '/api/sim/fault') {
      if (!FAULT_IDS.includes(body.fault) || typeof body.active !== 'boolean') {
        return json(res, 400, { ok: false, code: 'INVALID_FAULT' })
      }
      if (body.active) engine.injectFault(body.fault)
      else engine.clearFault(body.fault)
      return json(res, 200, { ok: true })
    }

    if (url.pathname === '/api/sim/faults/clear') {
      engine.clearAllFaults()
      return json(res, 200, { ok: true })
    }

    if (url.pathname === '/api/sim/airspeed') {
      if (typeof body.kt !== 'number' || !Number.isFinite(body.kt)) {
        return json(res, 400, { ok: false, code: 'INVALID_AIRSPEED' })
      }
      engine.setAirspeed(body.kt)
      return json(res, 200, { ok: true })
    }

    return json(res, 404, { ok: false, code: 'NOT_FOUND' })
  }

  if (req.method === 'POST' && url.pathname === '/api/commands') {
    if (!requireAuth(req, res)) return
    let body
    try { body = await readJson(req) }
    catch (error) { return json(res, 400, { ok: false, code: error.message }) }
    const allowed = new Set(['EXTEND', 'RETRACT', 'STOP', 'EMERGENCY_STOP'])
    if (!allowed.has(body.command)) return json(res, 400, { ok: false, code: 'INVALID_COMMAND' })
    if (!controlLease || body.deviceId !== controlLease.deviceId || body.leaseId !== controlLease.leaseId) {
      return json(res, 409, { ok: false, code: 'CONTROL_LEASE_REQUIRED' })
    }
    // Safety boundary: no hardware-specific protocol is assumed or executed.
    return json(res, 503, {
      ok: false,
      code: 'HARDWARE_ADAPTER_NOT_CONFIGURED',
      message: 'Command was not sent. Identify and validate the physical controller before enabling actuation.',
      command: body.command,
    })
  }

  return json(res, 404, { ok: false, code: 'NOT_FOUND' })
})

server.listen(PORT, HOST, () => {
  console.log(`LGCS Edge Coordination Server listening on http://${HOST}:${PORT}`)
  console.log(`Hardware adapter: ${hardware.adapter} (physical commands disabled)`)
  console.log('Simulation engine: running on the server (all dashboards stay in sync)')
  console.log(`Control authentication: ${ACCESS_TOKEN ? 'configured' : 'NOT configured'}`)
})

function shutdown() {
  clearInterval(simTimer)
  for (const client of streams) client.res.end()
  server.close(() => process.exit(0))
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
