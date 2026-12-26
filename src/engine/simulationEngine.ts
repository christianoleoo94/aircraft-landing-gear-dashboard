import {
  createInitialGearState,
  detectPositionDisagree,
  getCommandAvailability,
  isOverspeed,
} from '../controllers/landingGearController'

import {
  ACTUATOR_SLOW_SPEED_FACTOR,
  FAULT_IDS,
  FAULT_INFO,
  FULL_EXTEND_DURATION_MS,
  FULL_RETRACT_DURATION_MS,
  GEAR_OPERATING_SPEED_LIMIT_KT,
  MAX_AIRSPEED_KT,
  NO_DETECTED_FAULTS,
  NO_FAULTS,
  TRANSIT_TIMEOUT_EXTEND_MS,
  TRANSIT_TIMEOUT_RETRACT_MS,
} from '../types/landingGear'

import type {
  FaultId,
  GearCommand,
  GearEvent,
  GearState,
} from '../types/landingGear'

import { actuatorVelocityMmS, trapezoidProgress } from '../domain/motionProfile'

import {
  HYDRAULIC_SAMPLE_MS,
  HYD_RELIEF_BAR,
  createInitialHydraulicState,
  getHydraulicInput,
  hydraulicsChanged,
  positionToStrokeMm,
  stepHydraulics,
} from '../domain/hydraulics'

import type { HydraulicState } from '../domain/hydraulics'

/*
 * MESIN SIMULASI (tanpa React, tanpa browser)
 *
 * Logika ini dipindahkan dari useLandingGearSimulation.ts agar bisa berjalan
 * di server. Server memegang SATU engine; laptop dan HP hanya menampilkan
 * snapshot-nya dan mengirim perintah. Dengan begitu semua layar selalu
 * menampilkan gear yang sama.
 *
 * Waktu digerakkan dari luar lewat tick() (server memanggilnya tiap
 * beberapa puluh milidetik). Jam bisa disuntikkan lewat opsi `now` supaya
 * test deterministik.
 */

const MAX_EVENTS = 200

type Direction = 'EXTEND' | 'RETRACT'

type Movement = {
  direction: Direction
  startPosition: number
  targetPosition: number
  durationMs: number
  startedAt: number
  // Watchdog transit (waktu nyata sejak perintah, diskalakan jarak tempuh).
  timeoutMs: number
  // Waktu efektif gerak: berjalan lebih lambat saat ACTUATOR_SLOW aktif.
  effectiveMs: number
  lastTick: number
}

export type EngineOptions = {
  // Jam monotonik (ms) untuk gerak dan hidrolik.
  now?: () => number
  // Jam dinding (ms epoch) untuk cap waktu event.
  wallClock?: () => number
}

export type CommandResult = {
  accepted: boolean
  reason?: string
}

export type SimulationSnapshot = {
  // Naik setiap kali ada perubahan yang perlu disiarkan.
  version: number
  state: GearState
  hydraulics: HydraulicState
  serverTimeMs: number
}

export type SimulationEngine = {
  execute(command: GearCommand): CommandResult
  injectFault(fault: FaultId): void
  clearFault(fault: FaultId): void
  clearAllFaults(): void
  setAirspeed(requestedKt: number): void
  // Majukan simulasi ke waktu sekarang. Mengembalikan nomor versi terbaru.
  tick(): number
  getSnapshot(): SimulationSnapshot
  // Terbaru di depan, maksimal 200.
  getEvents(): GearEvent[]
  onEvent(listener: (event: GearEvent) => void): () => void
}

function clamp(value: number, min = 0, max = 100) {
  return Math.min(max, Math.max(min, value))
}

function getStationaryStatus(position: number): GearState['status'] {
  if (position <= 0.001) return 'RETRACTED'
  if (position >= 99.999) return 'EXTENDED'
  return 'STOPPED'
}

function getCommandDuration(direction: Direction) {
  return direction === 'EXTEND'
    ? FULL_EXTEND_DURATION_MS
    : FULL_RETRACT_DURATION_MS
}

// Batas waktu transit penuh untuk watchdog TRANSIT_TIMEOUT.
function getTransitTimeout(direction: Direction) {
  return direction === 'EXTEND'
    ? TRANSIT_TIMEOUT_EXTEND_MS
    : TRANSIT_TIMEOUT_RETRACT_MS
}

export function createSimulationEngine(
  options: EngineOptions = {},
): SimulationEngine {
  const now = options.now ?? (() => performance.now())
  const wallClock = options.wallClock ?? (() => Date.now())

  let state: GearState = createInitialGearState()
  let hydraulics: HydraulicState = createInitialHydraulicState()
  // Nilai hidrolik yang terakhir "dirender" (disiarkan) ke klien.
  let renderedHydraulics: HydraulicState = hydraulics
  let movement: Movement | null = null
  let events: GearEvent[] = []
  let version = 0
  let eventSeq = 0
  let lastHydraulicsAt = now()

  const listeners = new Set<(event: GearEvent) => void>()

  function addEvent(event: string, status: string, details: string) {
    eventSeq += 1

    const newEvent: GearEvent = {
      id: `${wallClock()}-${eventSeq}`,
      timestamp: wallClock(),
      event,
      status,
      details,
    }

    events = [newEvent, ...events].slice(0, MAX_EVENTS)

    for (const listener of listeners) listener(newEvent)
  }

  function updateState(nextState: GearState) {
    const prevState = state

    state = nextState
    version += 1

    // Deteksi otomatis: sensor posisi vs limit switch. Dicatat hanya saat
    // kondisinya muncul atau hilang (bukan tiap tick).
    const wasDisagree = detectPositionDisagree(prevState)
    const nowDisagree = detectPositionDisagree(nextState)

    if (!wasDisagree && nowDisagree) {
      addEvent('SENSOR_CROSSCHECK', 'ALERT', nowDisagree)
    } else if (wasDisagree && !nowDisagree) {
      addEvent('SENSOR_CROSSCHECK', 'CLEARED', 'POSITION SOURCES AGREE')
    }
  }

  /* ==========================================
     PERINTAH
  ========================================== */

  function execute(command: GearCommand): CommandResult {
    const current = state

    /* ---------------- INTERLOCK ---------------- */
    // Sumber kebenaran yang sama dengan ControlPanel (lihat controller).
    const availability = getCommandAvailability(current, command)

    if (!availability.allowed) {
      const reason = availability.reason ?? 'COMMAND NOT PERMITTED'

      addEvent(`${command}_CMD`, 'REJECTED', reason)

      return { accepted: false, reason }
    }

    /* ---------------- EMERGENCY STOP ---------------- */
    if (command === 'EMERGENCY_STOP') {
      movement = null

      addEvent(
        'EMERGENCY_STOP',
        'TRIPPED',
        `MOVEMENT HALTED @ ${current.position.toFixed(1)}%`,
      )

      addEvent('SAFETY_INTERLOCK', 'LATCHED', 'ALL MOTION COMMANDS LOCKED')

      updateState({
        ...current,
        status: 'EMERGENCY_STOPPED',
        movementDirection: null,
        movementStartedAt: null,
        emergencyLatched: true,
      })

      return { accepted: true }
    }

    /* ---------------- RESET E-STOP ---------------- */
    if (command === 'RESET_ESTOP') {
      addEvent('RESET_ESTOP', 'RESET', 'EMERGENCY STOP LATCH CLEARED')

      // Latch ERROR (jika ada) tidak ikut terhapus oleh reset E-STOP.
      if (current.errorLatched) {
        addEvent('ERROR_LATCH', 'ACTIVE', 'OPERATOR RESET STILL REQUIRED')
      }

      updateState({
        ...current,
        status: current.errorLatched
          ? 'ERROR'
          : getStationaryStatus(current.position),
        movementDirection: null,
        movementStartedAt: null,
        movementElapsedMs: 0,
        emergencyLatched: false,
      })

      return { accepted: true }
    }

    /* ---------------- OPERATOR RESET ---------------- */
    if (command === 'OPERATOR_RESET') {
      addEvent(
        'OPERATOR_RESET',
        'RESET',
        'ERROR LATCH CLEARED // DETECTED FAULTS CLEARED',
      )

      updateState({
        ...current,
        status: getStationaryStatus(current.position),
        movementDirection: null,
        movementStartedAt: null,
        movementElapsedMs: 0,
        errorLatched: false,
        detectedFaults: { ...NO_DETECTED_FAULTS },
      })

      return { accepted: true }
    }

    /* ---------------- NORMAL STOP ---------------- */
    if (command === 'STOP') {
      // Tidak dibatasi durasi nominal: saat ACTUATOR_SLOW, waktu nyata
      // bisa melebihi durasi nominal.
      const elapsed = movement
        ? Math.max(0, now() - movement.startedAt)
        : current.movementElapsedMs

      movement = null

      addEvent(
        'STOP_CMD',
        'ACCEPTED',
        `MOTION STOPPED @ ${current.position.toFixed(1)}%`,
      )

      updateState({
        ...current,
        status: 'STOPPED',
        movementDirection: null,
        movementStartedAt: null,
        movementElapsedMs: elapsed,
      })

      return { accepted: true }
    }

    /* ---------------- EXTEND / RETRACT ---------------- */
    const direction = command as Direction
    const targetPosition = direction === 'EXTEND' ? 100 : 0
    const travel = Math.abs(targetPosition - current.position)

    // Kalau hanya bergerak sebagian, durasinya ikut proporsional.
    const durationMs = Math.max(
      1,
      (travel / 100) * getCommandDuration(direction),
    )

    const startedAt = now()

    movement = {
      direction,
      startPosition: current.position,
      targetPosition,
      durationMs,
      startedAt,
      // Watchdog: batas waktu transit, diskalakan dengan jarak tempuh.
      timeoutMs: (travel / 100) * getTransitTimeout(direction),
      effectiveMs: 0,
      lastTick: startedAt,
    }

    addEvent(
      `${direction}_CMD`,
      'ACCEPTED',
      `MOVEMENT STARTED @ ${current.position.toFixed(1)}% // TARGET ${targetPosition}%`,
    )

    addEvent('MOTION_INTERLOCK', 'ACTIVE', 'OPPOSITE DIRECTION BLOCKED')

    updateState({
      ...current,
      status: direction === 'EXTEND' ? 'EXTENDING' : 'RETRACTING',
      movementDirection: direction,
      movementStartedAt: startedAt,
      movementElapsedMs: 0,
    })

    return { accepted: true }
  }

  /* ==========================================
     FAULT INJECTION
  ========================================== */

  function injectFault(fault: FaultId) {
    const current = state
    if (current.faults[fault]) return

    const moving =
      current.status === 'EXTENDING' || current.status === 'RETRACTING'

    let next: GearState = {
      ...current,
      faults: { ...current.faults, [fault]: true },
    }

    // Fault yang membuat aktuator/posisi tidak aman: hentikan gerak seketika.
    // Fault sensor saat transit juga di-latch agar gerakan tidak bisa
    // dilanjutkan sebelum sumber masalah dibersihkan dan Operator Reset.
    const criticalMotionFault =
      fault === 'ACTUATOR_JAM' ||
      fault === 'POSITION_SENSOR_FAIL' ||
      fault === 'LIMIT_SWITCH_FAIL'
    const stopsMotion =
      fault === 'ACTUATOR_JAM' ||
      fault === 'HYD_PRESSURE_LOW' ||
      fault === 'POSITION_SENSOR_FAIL' ||
      fault === 'LIMIT_SWITCH_FAIL'

    if (moving && stopsMotion) {
      movement = null

      next = {
        ...next,
        status: criticalMotionFault ? 'ERROR' : 'STOPPED',
        movementDirection: null,
        movementStartedAt: null,
        errorLatched: criticalMotionFault ? true : next.errorLatched,
      }

      addEvent(
        'MOTION_STALLED',
        'TRIPPED',
        `MOVEMENT HALTED @ ${current.position.toFixed(1)}% // ${FAULT_INFO[fault].label}`,
      )

      if (criticalMotionFault) {
        addEvent('ERROR_LATCH', 'LATCHED', 'OPERATOR RESET REQUIRED')
      }
    }

    addEvent(
      `FAULT_${fault}`,
      'INJECTED',
      `${FAULT_INFO[fault].label} // ${FAULT_INFO[fault].detail}`,
    )

    updateState(next)
  }

  function clearFault(fault: FaultId) {
    const current = state
    if (!current.faults[fault]) return

    const faults = { ...current.faults, [fault]: false }

    addEvent(`FAULT_${fault}`, 'CLEARED', FAULT_INFO[fault].label)

    // Penyebab hilang, tetapi latch ERROR TIDAK ikut hilang: harus
    // menunggu Operator Reset dari dashboard.
    if (current.errorLatched && fault === 'ACTUATOR_JAM') {
      addEvent(
        'ERROR_LATCH',
        'ACTIVE',
        'ROOT CAUSE CLEARED // OPERATOR RESET REQUIRED',
      )
    }

    updateState({ ...current, faults })
  }

  function clearAllFaults() {
    const current = state
    if (!FAULT_IDS.some((id) => current.faults[id])) return

    addEvent('FAULTS_RESET', 'CLEARED', 'ALL FAULTS CLEARED')

    // Latch ERROR tetap ada sampai Operator Reset.
    if (current.errorLatched) {
      addEvent(
        'ERROR_LATCH',
        'ACTIVE',
        'ROOT CAUSE CLEARED // OPERATOR RESET REQUIRED',
      )
    }

    updateState({ ...current, faults: { ...NO_FAULTS } })
  }

  /*
   * AIRSPEED (input Test Conductor)
   *
   * Gerakan yang sedang berjalan TIDAK dihentikan saat overspeed; alert
   * WARNING muncul otomatis lewat deriveAlerts(). Di sini hanya dicatat
   * saat batas V_LO dilewati (bukan tiap perubahan nilai).
   */
  function setAirspeed(requestedKt: number) {
    if (!Number.isFinite(requestedKt)) return

    const current = state
    const nextKt = clamp(Math.round(requestedKt), 0, MAX_AIRSPEED_KT)

    if (nextKt === current.airspeedKt) return

    const next: GearState = { ...current, airspeedKt: nextKt }

    const wasOver = isOverspeed(current)
    const nowOver = isOverspeed(next)

    if (!wasOver && nowOver) {
      const moving =
        current.status === 'EXTENDING' || current.status === 'RETRACTING'

      addEvent(
        'OVERSPEED_ALERT',
        'ALERT',
        moving
          ? `IAS ${nextKt} KT > VLO ${GEAR_OPERATING_SPEED_LIMIT_KT} KT // GEAR IN TRANSIT // MOTION CONTINUES`
          : `IAS ${nextKt} KT > VLO ${GEAR_OPERATING_SPEED_LIMIT_KT} KT // EXTEND/RETRACT INHIBITED`,
      )
    } else if (wasOver && !nowOver) {
      addEvent(
        'OVERSPEED_ALERT',
        'CLEARED',
        `IAS ${nextKt} KT <= VLO ${GEAR_OPERATING_SPEED_LIMIT_KT} KT // GEAR OPERATION PERMITTED`,
      )
    }

    updateState(next)
  }

  /* ==========================================
     WAKTU (dipanggil berkala oleh server)
  ========================================== */

  function advanceMovement(t: number) {
    const running = movement

    if (!running) return

    // Waktu nyata sejak perintah: untuk cycle time dan watchdog timeout.
    const elapsed = Math.max(0, t - running.startedAt)

    // Waktu efektif: gerak melambat saat ACTUATOR_SLOW aktif.
    const speedFactor = state.faults.ACTUATOR_SLOW
      ? ACTUATOR_SLOW_SPEED_FACTOR
      : 1

    const current: Movement = {
      ...running,
      effectiveMs:
        running.effectiveMs +
        Math.max(0, t - running.lastTick) * speedFactor,
      lastTick: t,
    }

    movement = current

    const progress =
      current.durationMs <= 0
        ? 1
        : clamp(current.effectiveMs / current.durationMs, 0, 1)

    const distance = Math.abs(current.targetPosition - current.startPosition)
    const signedDistance =
      current.direction === 'EXTEND' ? distance : -distance

    // Profil kecepatan trapesium: akselerasi - konstan - deselerasi.
    const nextPosition = clamp(
      current.startPosition + signedDistance * trapezoidProgress(progress),
    )

    /* ---------- MOVEMENT SELESAI ---------- */
    if (progress >= 1) {
      movement = null

      const finalPosition = current.direction === 'EXTEND' ? 100 : 0
      const finalStatus =
        current.direction === 'EXTEND' ? 'EXTENDED' : 'RETRACTED'

      addEvent(
        `${current.direction}_CYCLE`,
        'COMPLETE',
        `ELAPSED ${(elapsed / 1000).toFixed(2)}s // POSITION ${finalPosition}%`,
      )

      const lockFailed =
        current.direction === 'EXTEND'
          ? state.faults.DOWNLOCK_FAIL
          : state.faults.UPLOCK_FAIL

      addEvent(
        current.direction === 'EXTEND' ? 'DOWNLOCK' : 'UPLOCK',
        lockFailed ? 'FAILED' : 'ENGAGED',
        lockFailed
          ? 'LOCK NOT ENGAGED // GEAR UNSAFE'
          : current.direction === 'EXTEND'
            ? 'GEAR DOWN POSITION SECURED'
            : 'GEAR UP POSITION SECURED',
      )

      updateState({
        ...state,
        position: finalPosition,
        status: finalStatus,
        movementDirection: null,
        movementStartedAt: null,
        movementElapsedMs: elapsed,
        cycleCount: state.cycleCount + 1,
      })

      return
    }

    /* ---------- TRANSIT TIMEOUT (deteksi otomatis) ---------- */
    // Dicek SETELAH pengecekan selesai: gerak yang tuntas tidak dianggap
    // timeout. Gerak dihentikan, status ERROR di-latch sampai Operator Reset.
    if (elapsed >= current.timeoutMs) {
      movement = null

      addEvent(
        'TRANSIT_TIMEOUT',
        'TRIPPED',
        `LIMIT NOT REACHED IN ${(current.timeoutMs / 1000).toFixed(1)}s // ${current.direction} STOPPED @ ${nextPosition.toFixed(1)}%`,
      )

      addEvent('ERROR_LATCH', 'LATCHED', 'OPERATOR RESET REQUIRED')

      updateState({
        ...state,
        position: nextPosition,
        status: 'ERROR',
        movementDirection: null,
        movementStartedAt: null,
        movementElapsedMs: elapsed,
        errorLatched: true,
        detectedFaults: {
          ...state.detectedFaults,
          TRANSIT_TIMEOUT: true,
        },
      })

      return
    }

    /* ---------- UPDATE POSITION ---------- */
    updateState({
      ...state,
      position: nextPosition,
      movementElapsedMs: elapsed,
    })
  }

  /*
   * SAMPLER HIDROLIK (20 Hz)
   *
   * Mengintegrasikan model hidrolik orde-1 terus-menerus (juga saat gear
   * diam, mis. tekanan meluruh ke standby). Kecepatan aktuator dihitung
   * ANALITIK dari profil trapesium pada waktu efektif gerak.
   */
  function stepHydraulicModel(t: number) {
    const dtS = (t - lastHydraulicsAt) / 1000

    if (dtS <= 0) return

    lastHydraulicsAt = t

    const gear = state
    const running = movement

    let velocityMmS = 0

    if (running) {
      const speedFactor = gear.faults.ACTUATOR_SLOW
        ? ACTUATOR_SLOW_SPEED_FACTOR
        : 1

      velocityMmS = actuatorVelocityMmS({
        direction: running.direction,
        // Selisih posisi (persen langkah) -> mm.
        travelMm: positionToStrokeMm(
          Math.abs(running.targetPosition - running.startPosition),
        ),
        durationMs: running.durationMs,
        speedFactor,
        effectiveMs:
          running.effectiveMs +
          Math.max(0, t - running.lastTick) * speedFactor,
      })
    }

    const prev = hydraulics

    const next = stepHydraulics(
      prev,
      getHydraulicInput(gear, velocityMmS),
      dtS,
    )

    hydraulics = next

    // Catat lonjakan ke relief valve (jam saat aliran tersumbat).
    if (!prev.reliefOpen && next.reliefOpen) {
      addEvent(
        'HYD_OVERPRESSURE',
        'TRIPPED',
        `PRESSURE ${next.pressureBar.toFixed(1)} BAR // RELIEF VALVE OPEN @ ${HYD_RELIEF_BAR} BAR // ACTUATOR BLOCKED`,
      )
    } else if (prev.reliefOpen && !next.reliefOpen) {
      addEvent(
        'HYD_OVERPRESSURE',
        'CLEARED',
        `RELIEF VALVE CLOSED // PRESSURE ${next.pressureBar.toFixed(1)} BAR`,
      )
    }

    // Bandingkan dengan nilai yang TERakhir disiarkan (bukan tick
    // sebelumnya), supaya ekor peluruhan lambat tetap sampai ke target.
    if (hydraulicsChanged(renderedHydraulics, next)) {
      renderedHydraulics = next
      version += 1
    }
  }

  function tick(): number {
    const t = now()

    advanceMovement(t)

    if (t - lastHydraulicsAt >= HYDRAULIC_SAMPLE_MS) {
      stepHydraulicModel(t)
    }

    return version
  }

  return {
    execute,
    injectFault,
    clearFault,
    clearAllFaults,
    setAirspeed,
    tick,

    getSnapshot() {
      return {
        version,
        state,
        hydraulics: renderedHydraulics,
        serverTimeMs: wallClock(),
      }
    },

    getEvents() {
      return [...events]
    },

    onEvent(listener) {
      listeners.add(listener)

      return () => {
        listeners.delete(listener)
      }
    },
  }
}
