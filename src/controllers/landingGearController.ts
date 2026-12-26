import {
  DETECTED_FAULT_IDS,
  DETECTED_FAULT_INFO,
  FAULT_INFO,
  GEAR_OPERATING_SPEED_LIMIT_KT,
  NO_DETECTED_FAULTS,
  NO_FAULTS,
} from '../types/landingGear'
import type {
  GearAlert,
  GearCommand,
  GearState,
} from '../types/landingGear'

/*
 * Interlock V_LO: true jika kecepatan udara melampaui batas operasi gear.
 * Batasnya STRICT (> 250). Tepat 250 kt masih diizinkan.
 */
export function isOverspeed(state: GearState): boolean {
  return state.airspeedKt > GEAR_OPERATING_SPEED_LIMIT_KT
}

/* ==========================================
   KETERSEDIAAN PERINTAH (SATU SUMBER KEBENARAN)
========================================== */

/*
 * Penyebab sebuah perintah tidak bisa dijalankan.
 *
 * Struktural (tombol dinonaktifkan): ESTOP, MOVING, AT_LIMIT, NOT_APPLICABLE
 * Kebijakan/fault (tombol tetap aktif + indikasi WARNING, supaya penolakan
 * tercatat di event log): OVERSPEED, ACTUATOR_JAM, HYD_PRESSURE_LOW,
 * ERROR_LATCHED
 */
export type CommandBlocker =
  | 'ESTOP'
  | 'MOVING'
  | 'AT_LIMIT'
  | 'NOT_APPLICABLE'
  | 'OVERSPEED'
  | 'ACTUATOR_JAM'
  | 'HYD_PRESSURE_LOW'
  | 'POSITION_SENSOR_FAIL'
  | 'LIMIT_SWITCH_FAIL'
  | 'ERROR_LATCHED'

export type CommandAvailability = {
  allowed: boolean
  blockedBy: CommandBlocker | null
  // Alasan penolakan (dipakai event log). null jika perintah diizinkan.
  reason: string | null
}

// Label pendek untuk HMI (sub-teks tombol).
export const COMMAND_BLOCKER_TAG: Record<CommandBlocker, string> = {
  ESTOP: 'E-STOP',
  MOVING: 'IN MOTION',
  AT_LIMIT: 'AT LIMIT',
  NOT_APPLICABLE: 'N/A',
  OVERSPEED: 'VLO LOCK',
  ACTUATOR_JAM: 'ACT JAM',
  HYD_PRESSURE_LOW: 'HYD FAULT',
  POSITION_SENSOR_FAIL: 'POS SENSOR',
  LIMIT_SWITCH_FAIL: 'LIMIT SW',
  ERROR_LATCHED: 'RESET REQ',
}

const WARNING_BLOCKERS: CommandBlocker[] = [
  'OVERSPEED',
  'ACTUATOR_JAM',
  'HYD_PRESSURE_LOW',
  'POSITION_SENSOR_FAIL',
  'LIMIT_SWITCH_FAIL',
  'ERROR_LATCHED',
]

export function isWarningBlocker(blockedBy: CommandBlocker | null): boolean {
  return blockedBy !== null && WARNING_BLOCKERS.includes(blockedBy)
}

const ALLOWED: CommandAvailability = {
  allowed: true,
  blockedBy: null,
  reason: null,
}

function blocked(
  blockedBy: CommandBlocker,
  reason: string,
): CommandAvailability {
  return { allowed: false, blockedBy, reason }
}

type FaultBlockerRule = {
  fault: keyof GearState['faults']
  blockedBy: CommandBlocker
  reason: string
}

const RESET_FAULT_BLOCKERS: FaultBlockerRule[] = [
  {
    fault: 'ACTUATOR_JAM',
    blockedBy: 'ACTUATOR_JAM',
    reason: 'RESET REFUSED // ACTUATOR JAM STILL ACTIVE',
  },
  {
    fault: 'POSITION_SENSOR_FAIL',
    blockedBy: 'POSITION_SENSOR_FAIL',
    reason: 'RESET REFUSED // POSITION SENSOR FAULT STILL ACTIVE',
  },
  {
    fault: 'LIMIT_SWITCH_FAIL',
    blockedBy: 'LIMIT_SWITCH_FAIL',
    reason: 'RESET REFUSED // LIMIT SWITCH FAULT STILL ACTIVE',
  },
]

const MOTION_FAULT_BLOCKERS: FaultBlockerRule[] = [
  {
    fault: 'ACTUATOR_JAM',
    blockedBy: 'ACTUATOR_JAM',
    reason: 'COMMAND BLOCKED // ACTUATOR JAM // MOTION INHIBITED',
  },
  {
    fault: 'HYD_PRESSURE_LOW',
    blockedBy: 'HYD_PRESSURE_LOW',
    reason: 'COMMAND BLOCKED // HYD PRESSURE LOW',
  },
  {
    fault: 'POSITION_SENSOR_FAIL',
    blockedBy: 'POSITION_SENSOR_FAIL',
    reason: 'COMMAND BLOCKED // POSITION SENSOR INVALID',
  },
  {
    fault: 'LIMIT_SWITCH_FAIL',
    blockedBy: 'LIMIT_SWITCH_FAIL',
    reason: 'COMMAND BLOCKED // LIMIT SWITCH UNAVAILABLE',
  },
]

function firstActiveBlocker(
  state: GearState,
  rules: FaultBlockerRule[],
): CommandAvailability | null {
  for (const rule of rules) {
    if (state.faults[rule.fault]) {
      return blocked(rule.blockedBy, rule.reason)
    }
  }
  return null
}

/*
 * Satu-satunya tempat yang memutuskan apakah sebuah perintah boleh jalan.
 * Dipakai oleh hook simulasi (interlock + event log) DAN oleh ControlPanel
 * (status tombol + label HMI), sehingga keduanya tidak bisa berbeda.
 */
export function getCommandAvailability(
  state: GearState,
  command: GearCommand,
): CommandAvailability {
  // Emergency stop selalu boleh,
  // kecuali sistem memang sudah dalam kondisi E-STOP.
  if (command === 'EMERGENCY_STOP') {
    return state.status !== 'EMERGENCY_STOPPED'
      ? ALLOWED
      : blocked('ESTOP', 'COMMAND BLOCKED // RESET E-STOP REQUIRED')
  }

  // Setelah E-STOP, semua command normal dikunci.
  if (command === 'RESET_ESTOP') {
    return state.status === 'EMERGENCY_STOPPED'
      ? ALLOWED
      : blocked('NOT_APPLICABLE', 'NO E-STOP LATCH TO RESET')
  }

  // Operator Reset: melepas latch ERROR. E-STOP harus di-reset lebih dulu,
  // dan reset ditolak selama penyebab (ACTUATOR JAM) masih ada.
  if (command === 'OPERATOR_RESET') {
    if (state.emergencyLatched) {
      return blocked('ESTOP', 'COMMAND BLOCKED // RESET E-STOP REQUIRED')
    }

    if (!state.errorLatched) {
      return blocked('NOT_APPLICABLE', 'NO ERROR LATCH TO RESET')
    }

    return firstActiveBlocker(state, RESET_FAULT_BLOCKERS) ?? ALLOWED
  }

  if (state.emergencyLatched) {
    return blocked('ESTOP', 'COMMAND BLOCKED // RESET E-STOP REQUIRED')
  }

  // Saat gear sedang bergerak,
  // hanya STOP yang boleh dilakukan.
  if (
    state.status === 'EXTENDING' ||
    state.status === 'RETRACTING'
  ) {
    return command === 'STOP'
      ? ALLOWED
      : blocked(
          'MOVING',
          'COMMAND BLOCKED // MOVEMENT INTERLOCK ACTIVE // USE STOP',
        )
  }

  // STOP tidak perlu dilakukan ketika sudah diam.
  if (command === 'STOP') {
    return blocked('NOT_APPLICABLE', 'NOT MOVING // NOTHING TO STOP')
  }

  // Pada titik ini command pasti EXTEND atau RETRACT.

  // Sudah paling bawah / paling atas.
  if (command === 'EXTEND' && state.position >= 99.999) {
    return blocked('AT_LIMIT', 'GEAR ALREADY FULLY EXTENDED')
  }

  if (command === 'RETRACT' && state.position <= 0.001) {
    return blocked('AT_LIMIT', 'GEAR ALREADY FULLY RETRACTED')
  }

  // Interlock V_LO. Dicek sebelum fault karena ini batas envelope penerbangan.
  if (isOverspeed(state)) {
    return blocked(
      'OVERSPEED',
      `OVERSPEED // IAS ${state.airspeedKt} KT > VLO ${GEAR_OPERATING_SPEED_LIMIT_KT} KT`,
    )
  }

  // Fault yang menghalangi gerakan hidrolik atau keandalan sensor posisi.
  const faultBlocker = firstActiveBlocker(state, MOTION_FAULT_BLOCKERS)
  if (faultBlocker) {
    return faultBlocker
  }

  // Latch ERROR (jam / transit timeout) masih menunggu Operator Reset.
  if (state.errorLatched) {
    return blocked(
      'ERROR_LATCHED',
      'COMMAND BLOCKED // ERROR LATCHED // OPERATOR RESET REQUIRED',
    )
  }

  // Kalau berhenti di posisi tengah,
  // kedua arah boleh dilanjutkan.
  return ALLOWED
}

// Dipertahankan untuk kompatibilitas; kini hanya pembungkus.
export function canExecuteCommand(
  state: GearState,
  command: GearCommand,
): boolean {
  return getCommandAvailability(state, command).allowed
}

/*
 * Label HMI yang diturunkan dari getCommandAvailability, supaya tidak
 * pernah menampilkan "SYSTEM READY" saat perintah sebenarnya terkunci.
 */
export type HmiStatus = {
  headline: string
  commandLabel: string
  tone: 'ok' | 'error'
}

export function getHmiStatus(state: GearState): HmiStatus {
  if (state.emergencyLatched) {
    return { headline: 'E-STOP LATCHED', commandLabel: 'LOCKED', tone: 'error' }
  }

  if (
    state.status === 'EXTENDING' ||
    state.status === 'RETRACTING'
  ) {
    return {
      headline: 'MOVEMENT ACTIVE',
      commandLabel: 'STOP ONLY',
      tone: isOverspeed(state) ? 'error' : 'ok',
    }
  }

  // Prioritas: fault aktif > latch ERROR > overspeed. Dicek langsung dari
  // state (bukan dari penghalang pertama yang dievaluasi) supaya sebuah
  // fault tidak tersamarkan oleh penghalang lain.
  if (
    state.faults.ACTUATOR_JAM ||
    state.faults.HYD_PRESSURE_LOW ||
    state.faults.POSITION_SENSOR_FAIL ||
    state.faults.LIMIT_SWITCH_FAIL
  ) {
    return { headline: 'SYSTEM FAULT', commandLabel: 'LOCKED', tone: 'error' }
  }

  if (state.errorLatched) {
    return { headline: 'ERROR LATCHED', commandLabel: 'RESET REQ', tone: 'error' }
  }

  if (isOverspeed(state)) {
    return { headline: 'VLO EXCEEDED', commandLabel: 'VLO LOCK', tone: 'error' }
  }

  // Jaring pengaman: jangan pernah menampilkan READY jika kedua arah terkunci.
  if (
    !getCommandAvailability(state, 'EXTEND').allowed &&
    !getCommandAvailability(state, 'RETRACT').allowed
  ) {
    return { headline: 'COMMAND LOCKED', commandLabel: 'LOCKED', tone: 'error' }
  }

  return { headline: 'SYSTEM READY', commandLabel: 'READY', tone: 'ok' }
}

export function createInitialGearState(): GearState {
  return {
    position: 100,
    status: 'EXTENDED',

    movementDirection: null,
    movementStartedAt: null,
    movementElapsedMs: 0,

    cycleCount: 0,

    emergencyLatched: false,

    airspeedKt: 0,

    errorLatched: false,
    detectedFaults: { ...NO_DETECTED_FAULTS },

    faults: { ...NO_FAULTS },
  }
}

/*
 * Indikasi gear seperti di kokpit.
 *
 * "locked" = kondisi mekanis sebenarnya.
 * "indicated" = yang terlihat oleh crew (butuh limit switch sehat).
 */
export function getGearIndication(state: GearState) {
  const f = state.faults

  const moving =
    state.status === 'EXTENDING' ||
    state.status === 'RETRACTING'

  const downLocked = state.position >= 99.999 && !f.DOWNLOCK_FAIL
  const upLocked = state.position <= 0.001 && !f.UPLOCK_FAIL

  const indicatedDown = downLocked && !f.LIMIT_SWITCH_FAIL
  const indicatedUp = upLocked && !f.LIMIT_SWITCH_FAIL

  return {
    moving,
    downLocked,
    upLocked,
    indicatedDown,
    indicatedUp,
    inTransit: moving,
    unsafe: !moving && !indicatedDown && !indicatedUp,
  }
}

/*
 * Cross-check dua sumber posisi: sensor posisi (analog) vs limit switch
 * UP/DOWN. Keduanya harus sepakat apakah gear berada di ujung langkah.
 * Mengembalikan deskripsi ketidaksesuaian, atau null jika sepakat.
 *
 * Catatan: model saat ini hanya punya SATU gear, jadi cross-check
 * dilakukan antar sumber sensor, bukan antar roda (Left vs Nose).
 */
export function detectPositionDisagree(state: GearState): string | null {
  const f = state.faults

  // Sama dengan pembacaan telemetry: sensor open circuit terbaca 0.
  const sensed = f.POSITION_SENSOR_FAIL ? 0 : state.position

  const downSwitch = !f.LIMIT_SWITCH_FAIL && state.position >= 99.999
  const upSwitch = !f.LIMIT_SWITCH_FAIL && state.position <= 0.001

  const sensorSaysDown = sensed >= 99.999
  const sensorSaysUp = sensed <= 0.001

  if (sensorSaysDown !== downSwitch || sensorSaysUp !== upSwitch) {
    return `POS SENSOR ${sensed.toFixed(1)}% vs LIMIT SW (UP ${upSwitch ? 'ON' : 'OFF'} / DN ${downSwitch ? 'ON' : 'OFF'})`
  }

  return null
}

/*
 * Pesan peringatan otomatis (seperti EICAS/ECAM).
 * WARNING = merah (butuh tindakan), CAUTION = amber.
 */
export function deriveAlerts(state: GearState): GearAlert[] {
  const alerts: GearAlert[] = []

  const gear = getGearIndication(state)

  if (gear.unsafe) {
    alerts.push({
      id: 'GEAR_UNSAFE',
      level: 'WARNING',
      message: 'L/G GEAR NOT LOCKED',
    })
  }

  // Kecepatan melonjak melewati V_LO saat gear TRANSIT: gerakan tidak
  // dihentikan, tetapi crew harus diperingatkan (Master Warning).
  if (gear.moving && isOverspeed(state)) {
    alerts.push({
      id: 'GEAR_OVERSPEED',
      level: 'WARNING',
      message: 'L/G SPEED ALERT',
    })
  }

  if (state.emergencyLatched) {
    alerts.push({
      id: 'ESTOP',
      level: 'WARNING',
      message: 'L/G E-STOP LATCHED',
    })
  }

  // Fault yang dideteksi otomatis oleh sistem (di-latch sampai Operator Reset).
  for (const id of DETECTED_FAULT_IDS) {
    if (state.detectedFaults[id]) {
      alerts.push({
        id,
        level: 'WARNING',
        message: DETECTED_FAULT_INFO[id].message,
      })
    }
  }

  // Sensor posisi vs limit switch tidak sepakat.
  if (detectPositionDisagree(state)) {
    alerts.push({
      id: 'POSITION_CROSSCHECK',
      level: 'WARNING',
      message: 'L/G POS CROSSCHECK FAIL',
    })
  }

  for (const id of Object.keys(state.faults) as Array<
    keyof typeof state.faults
  >) {
    if (state.faults[id]) {
      alerts.push({
        id,
        level: 'CAUTION',
        message: FAULT_INFO[id].message,
      })
    }
  }

  // Penyebab sudah hilang tetapi latch belum di-reset: operator harus bertindak.
  if (state.errorLatched && !state.faults.ACTUATOR_JAM) {
    alerts.push({
      id: 'ERROR_LATCHED',
      level: 'CAUTION',
      message: 'L/G RESET REQUIRED',
    })
  }

  return alerts
}
