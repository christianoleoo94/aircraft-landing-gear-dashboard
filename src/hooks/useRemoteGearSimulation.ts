import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  createInitialGearState,
  deriveAlerts,
} from '../controllers/landingGearController'
import {
  HYDRAULIC_SAMPLE_MS,
  createInitialHydraulicState,
  getSensedStrokeMm,
} from '../domain/hydraulics'
import type { HydraulicState } from '../domain/hydraulics'
import { HISTORY_INTERVAL_MS, createTelemetryHistory } from '../domain/telemetryHistory'
import type { DataLinkStatus, LinkState } from '../domain/dataLink'
import { deriveTelemetry } from '../engine/deriveTelemetry'
import type {
  AlertLevel,
  FaultId,
  GearCommand,
  GearEvent,
  GearState,
} from '../types/landingGear'

/*
 * KLIEN SIMULASI (tersambung ke server)
 *
 * Menggantikan useLandingGearSimulation di mode normal. Hook ini TIDAK
 * menghitung apa pun: semua status gear datang dari server lewat SSE, dan
 * semua perintah dikirim ke server. Karena laptop dan HP membaca sumber yang
 * sama, keduanya selalu selaras.
 *
 * Bentuk nilai kembaliannya sengaja sama dengan hook lokal, ditambah `link`
 * (status koneksi yang jujur untuk indikator Data Link).
 */

const TOKEN_KEY = 'lgcs-access-token'
const DEVICE_KEY = 'lgcs-device-id'
const MAX_EVENTS = 200
// Tanpa data lebih dari ini = STALE. Server mengirim minimal 1x per detik.
const STALE_AFTER_MS = 3000
const PING_EVERY_MS = 5000

type ServerSnapshot = {
  state: GearState
  hydraulics: HydraulicState
  serverTimeMs: number
}

function randomId() {
  return Math.random().toString(36).slice(2, 10)
}

function getDeviceId(): string {
  try {
    const existing = sessionStorage.getItem(DEVICE_KEY)
    if (existing) return existing
    const created = `dev-${randomId()}`
    sessionStorage.setItem(DEVICE_KEY, created)
    return created
  } catch {
    return `dev-${randomId()}`
  }
}

function getDeviceName(): string {
  const mobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
  return mobile ? 'HP' : 'Laptop'
}

function readToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function saveToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* penyimpanan tidak tersedia: token ditanyakan lagi nanti */
  }
}

function askToken(): string | null {
  const answer = window.prompt('Masukkan token server (LGCS_ACCESS_TOKEN):')
  const token = answer?.trim() || null
  if (token) saveToken(token)
  return token
}

// POST ke server dengan token. Token ditanyakan sekali, lalu diingat.
async function postToServer(
  path: string,
  body: unknown,
  allowRetry = true,
): Promise<Response | null> {
  const token = readToken() ?? askToken()
  if (!token) return null

  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  })

  // Token salah/kedaluwarsa: hapus lalu tanya sekali lagi.
  if (res.status === 401 && allowRetry) {
    saveToken(null)
    return postToServer(path, body, false)
  }

  return res
}

export function useRemoteGearSimulation() {
  const [state, setState] = useState<GearState>(createInitialGearState)
  const [hydraulics, setHydraulics] = useState<HydraulicState>(
    createInitialHydraulicState,
  )
  const [events, setEvents] = useState<GearEvent[]>([])
  const [ackedIds, setAckedIds] = useState<string[]>([])
  const [linkState, setLinkState] = useState<LinkState>('CONNECTING')
  const [rttMs, setRttMs] = useState<number | null>(null)
  const [history] = useState(createTelemetryHistory)

  const lastMessageAtRef = useRef(0)
  const lastHistoryAtRef = useRef(Number.NEGATIVE_INFINITY)
  const localEventSeqRef = useRef(0)

  const addLocalEvent = useCallback(
    (event: string, status: string, details: string) => {
      localEventSeqRef.current += 1

      const entry: GearEvent = {
        id: `local-${Date.now()}-${localEventSeqRef.current}`,
        timestamp: Date.now(),
        event,
        status,
        details,
      }

      setEvents((current) => [entry, ...current].slice(0, MAX_EVENTS))
    },
    [],
  )

  /* ---------- Terima status dari server (SSE) ---------- */
  useEffect(() => {
    const params = new URLSearchParams({
      deviceId: getDeviceId(),
      deviceName: getDeviceName(),
    })

    const source = new EventSource(`/api/stream?${params.toString()}`)

    const applySnapshot = (snap: ServerSnapshot) => {
      lastMessageAtRef.current = Date.now()
      setLinkState('CONNECTED')
      setState(snap.state)
      setHydraulics(snap.hydraulics)

      // Alert yang sudah hilang dilupakan, supaya kalau muncul lagi berkedip lagi.
      const active = deriveAlerts(snap.state).map((a) => a.id)
      setAckedIds((prev) => {
        const kept = prev.filter((id) => active.includes(id))
        return kept.length === prev.length ? prev : kept
      })

      // Riwayat sparkline diisi dari snapshot yang diterima (maks 10x/detik).
      const nowMs = performance.now()
      if (nowMs - lastHistoryAtRef.current >= HISTORY_INTERVAL_MS) {
        lastHistoryAtRef.current = nowMs
        history.push({
          t: nowMs,
          pressureBar: snap.hydraulics.pressureBar,
          flowRateLpm: snap.hydraulics.flowRateLpm,
          strokeMm: getSensedStrokeMm(snap.state),
        })
      }
    }

    source.onopen = () => {
      lastMessageAtRef.current = Date.now()
      setLinkState('CONNECTED')
    }

    source.onerror = () => {
      // EventSource mencoba tersambung ulang sendiri.
      setLinkState('DISCONNECTED')
    }

    source.addEventListener('sim-init', (message) => {
      const data = JSON.parse((message as MessageEvent<string>).data) as ServerSnapshot & {
        events: GearEvent[]
      }
      applySnapshot(data)
      setEvents(data.events.slice(0, MAX_EVENTS))
    })

    source.addEventListener('sim-state', (message) => {
      applySnapshot(
        JSON.parse((message as MessageEvent<string>).data) as ServerSnapshot,
      )
    })

    source.addEventListener('sim-event', (message) => {
      const entry = JSON.parse((message as MessageEvent<string>).data) as GearEvent
      setEvents((current) =>
        current.some((e) => e.id === entry.id)
          ? current
          : [entry, ...current].slice(0, MAX_EVENTS),
      )
    })

    // Tidak ada data untuk waktu lama padahal koneksi "terbuka" = STALE.
    const staleTimer = setInterval(() => {
      setLinkState((prev) =>
        prev === 'CONNECTED' &&
        Date.now() - lastMessageAtRef.current > STALE_AFTER_MS
          ? 'STALE'
          : prev,
      )
    }, 1000)

    return () => {
      clearInterval(staleTimer)
      source.close()
    }
  }, [history])

  /* ---------- Ukur RTT nyata ke server ---------- */
  useEffect(() => {
    let cancelled = false

    const measure = async () => {
      const startedAt = performance.now()

      try {
        const res = await fetch('/api/ping', { cache: 'no-store' })
        if (res.ok && !cancelled) setRttMs(performance.now() - startedAt)
      } catch {
        if (!cancelled) setRttMs(null)
      }
    }

    void measure()
    const timer = setInterval(() => void measure(), PING_EVERY_MS)

    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [])

  /* ---------- Kirim perintah ke server ---------- */
  const send = useCallback(
    async (path: string, body: unknown, label: string) => {
      try {
        const res = await postToServer(path, body)

        if (!res) {
          addLocalEvent(label, 'NOT SENT', 'NO ACCESS TOKEN ENTERED')
        } else if (res.status === 401) {
          addLocalEvent(label, 'NOT SENT', 'ACCESS TOKEN REJECTED BY SERVER')
        } else if (!res.ok) {
          addLocalEvent(label, 'NOT SENT', `SERVER ERROR ${res.status}`)
        }
      } catch {
        addLocalEvent(label, 'NOT SENT', 'SERVER UNREACHABLE')
      }
    },
    [addLocalEvent],
  )

  const executeCommand = useCallback(
    (command: GearCommand) => {
      void send('/api/sim/command', { command }, `${command}_CMD`)
    },
    [send],
  )

  const injectFault = useCallback(
    (fault: FaultId) => {
      void send('/api/sim/fault', { fault, active: true }, `FAULT_${fault}`)
    },
    [send],
  )

  const clearFault = useCallback(
    (fault: FaultId) => {
      void send('/api/sim/fault', { fault, active: false }, `FAULT_${fault}`)
    },
    [send],
  )

  const clearAllFaults = useCallback(() => {
    void send('/api/sim/faults/clear', {}, 'FAULTS_RESET')
  }, [send])

  const setAirspeed = useCallback(
    (kt: number) => {
      void send('/api/sim/airspeed', { kt }, 'AIRSPEED')
    },
    [send],
  )

  /* ---------- Turunan (sama seperti hook lokal) ---------- */
  const telemetry = useMemo(
    () => deriveTelemetry(state, hydraulics),
    [state, hydraulics],
  )

  const alerts = useMemo(() => deriveAlerts(state), [state])

  const unackWarning = alerts.some(
    (a) => a.level === 'WARNING' && !ackedIds.includes(a.id),
  )

  const unackCaution = alerts.some(
    (a) => a.level === 'CAUTION' && !ackedIds.includes(a.id),
  )

  // Acknowledge adalah urusan tiap layar (tidak dibagikan antar perangkat).
  const acknowledgeAlerts = useCallback(
    (level: AlertLevel) => {
      const ids = deriveAlerts(state)
        .filter((a) => a.level === level)
        .map((a) => a.id)

      setAckedIds((prev) => Array.from(new Set([...prev, ...ids])))
    },
    [state],
  )

  // Hanya membersihkan tampilan di layar ini; log di server tetap ada.
  const clearEvents = useCallback(() => {
    setEvents([])
  }, [])

  const link = useMemo<DataLinkStatus>(
    () => ({
      mode: 'BACKEND',
      state: linkState,
      rttMs: linkState === 'CONNECTED' ? rttMs : null,
      nodeId: 'SERVER',
      sampleHz: 1000 / HYDRAULIC_SAMPLE_MS,
    }),
    [linkState, rttMs],
  )

  return {
    state,
    telemetry,
    events,
    executeCommand,
    clearEvents,
    alerts,
    unackWarning,
    unackCaution,
    acknowledgeAlerts,
    injectFault,
    clearFault,
    clearAllFaults,
    setAirspeed,
    history,
    link,
  }
}
