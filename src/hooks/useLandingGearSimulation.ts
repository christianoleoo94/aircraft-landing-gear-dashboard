import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { deriveAlerts } from '../controllers/landingGearController'
import {
  HYDRAULIC_SAMPLE_MS,
  getSensedStrokeMm,
} from '../domain/hydraulics'
import {
  HISTORY_INTERVAL_MS,
  createTelemetryHistory,
} from '../domain/telemetryHistory'
import { deriveTelemetry } from '../engine/deriveTelemetry'
import { createSimulationEngine } from '../engine/simulationEngine'
import type {
  AlertLevel,
  FaultId,
  GearCommand,
  GearEvent,
  GearState,
  Telemetry,
} from '../types/landingGear'

export function useLandingGearSimulation() {
  const [engine] = useState(() => createSimulationEngine())
  const [snapshot, setSnapshot] = useState(() => engine.getSnapshot())
  const [events, setEvents] = useState<GearEvent[]>([])
  const [ackedIds, setAckedIds] = useState<string[]>([])
  const [history] = useState(createTelemetryHistory)

  const versionRef = useRef(snapshot.version)
  const lastHistoryAtRef = useRef(0)

  const syncFromEngine = useCallback(() => {
    const next = engine.getSnapshot()
    if (next.version === versionRef.current) return next
    versionRef.current = next.version
    setSnapshot(next)

    const active = deriveAlerts(next.state).map((a) => a.id)
    setAckedIds((prev) => {
      const kept = prev.filter((id) => active.includes(id))
      return kept.length === prev.length ? prev : kept
    })
    return next
  }, [engine])

  useEffect(() => {
    return engine.onEvent((newEvent) => {
      setEvents((current) => [newEvent, ...current].slice(0, 200))
    })
  }, [engine])

  const isMoving =
    snapshot.state.status === 'EXTENDING' ||
    snapshot.state.status === 'RETRACTING'

  useEffect(() => {
    if (!isMoving) return
    let rafId = 0
    const step = () => {
      const nextVersion = engine.tick()
      if (nextVersion !== versionRef.current) {
        syncFromEngine()
      }
      const status = engine.getSnapshot().state.status
      if (status === 'EXTENDING' || status === 'RETRACTING') {
        rafId = requestAnimationFrame(step)
      }
    }
    rafId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(rafId)
  }, [engine, isMoving, syncFromEngine])

  useEffect(() => {
    const timer = setInterval(() => {
      const nextVersion = engine.tick()
      const snap =
        nextVersion !== versionRef.current
          ? syncFromEngine()
          : engine.getSnapshot()

      const now = performance.now()
      if (now - lastHistoryAtRef.current >= HISTORY_INTERVAL_MS) {
        lastHistoryAtRef.current = now
        history.push({
          t: now,
          pressureBar: snap.hydraulics.pressureBar,
          flowRateLpm: snap.hydraulics.flowRateLpm,
          strokeMm: getSensedStrokeMm(snap.state),
        })
      }
    }, HYDRAULIC_SAMPLE_MS)

    return () => clearInterval(timer)
  }, [engine, history, syncFromEngine])

  const executeCommand = useCallback(
    (command: GearCommand) => {
      engine.execute(command)
      syncFromEngine()
    },
    [engine, syncFromEngine],
  )

  const injectFault = useCallback(
    (fault: FaultId) => {
      engine.injectFault(fault)
      syncFromEngine()
    },
    [engine, syncFromEngine],
  )

  const clearFault = useCallback(
    (fault: FaultId) => {
      engine.clearFault(fault)
      syncFromEngine()
    },
    [engine, syncFromEngine],
  )

  const clearAllFaults = useCallback(() => {
    engine.clearAllFaults()
    syncFromEngine()
  }, [engine, syncFromEngine])

  const setAirspeed = useCallback(
    (requestedKt: number) => {
      engine.setAirspeed(requestedKt)
      syncFromEngine()
    },
    [engine, syncFromEngine],
  )

  const state: GearState = snapshot.state
  const telemetry = useMemo<Telemetry>(
    () => deriveTelemetry(snapshot.state, snapshot.hydraulics),
    [snapshot],
  )
  const alerts = useMemo(() => deriveAlerts(state), [state])

  const unackWarning = alerts.some(
    (a) => a.level === 'WARNING' && !ackedIds.includes(a.id),
  )
  const unackCaution = alerts.some(
    (a) => a.level === 'CAUTION' && !ackedIds.includes(a.id),
  )

  const acknowledgeAlerts = useCallback(
    (level: AlertLevel) => {
      const ids = alerts.filter((a) => a.level === level).map((a) => a.id)
      setAckedIds((prev) => Array.from(new Set([...prev, ...ids])))
    },
    [alerts],
  )

  const clearEvents = useCallback(() => {
    setEvents([])
  }, [])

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
  }
}
