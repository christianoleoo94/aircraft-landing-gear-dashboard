export type GearStatus =
  | 'RETRACTED'
  | 'EXTENDING'
  | 'EXTENDED'
  | 'RETRACTING'
  | 'STOPPED'
  | 'EMERGENCY_STOPPED'
  | 'ERROR'

export type GearCommand =
  | 'EXTEND'
  | 'RETRACT'
  | 'STOP'
  | 'EMERGENCY_STOP'
  | 'RESET_ESTOP'
  | 'OPERATOR_RESET'

export type MovementDirection = 'EXTEND' | 'RETRACT' | null

/* ---------------- FAULTS (diinjeksi oleh Test Conductor) ---------------- */

export type FaultId =
  | 'HYD_PRESSURE_LOW'
  | 'ACTUATOR_JAM'
  | 'ACTUATOR_SLOW'
  | 'DOWNLOCK_FAIL'
  | 'UPLOCK_FAIL'
  | 'POSITION_SENSOR_FAIL'
  | 'LIMIT_SWITCH_FAIL'

export type FaultState = Record<FaultId, boolean>

export const FAULT_IDS: FaultId[] = [
  'HYD_PRESSURE_LOW',
  'ACTUATOR_JAM',
  'ACTUATOR_SLOW',
  'DOWNLOCK_FAIL',
  'UPLOCK_FAIL',
  'POSITION_SENSOR_FAIL',
  'LIMIT_SWITCH_FAIL',
]

export const NO_FAULTS: FaultState = {
  HYD_PRESSURE_LOW: false,
  ACTUATOR_JAM: false,
  ACTUATOR_SLOW: false,
  DOWNLOCK_FAIL: false,
  UPLOCK_FAIL: false,
  POSITION_SENSOR_FAIL: false,
  LIMIT_SWITCH_FAIL: false,
}

export const FAULT_INFO: Record<
  FaultId,
  { label: string; detail: string; message: string }
> = {
  HYD_PRESSURE_LOW: {
    label: 'HYD PRESSURE LOW',
    detail: 'Kebocoran / pompa gagal. Tekanan turun, EXTEND/RETRACT diblokir.',
    message: 'L/G HYD PRESS LOW',
  },
  ACTUATOR_JAM: {
    label: 'ACTUATOR JAM',
    detail:
      'Rod macet. Gerakan berhenti dan perintah gerak diblokir. Jika terjadi saat bergerak, aliran tersumbat dan tekanan melonjak ke relief valve (230 BAR).',
    message: 'L/G ACTUATOR JAM',
  },
  ACTUATOR_SLOW: {
    label: 'ACTUATOR SLOW',
    detail:
      'Aliran hidrolik turun / gesekan tinggi. Gerak melambat 50%; transit bisa melewati batas waktu (TRANSIT TIMEOUT).',
    message: 'L/G ACTUATOR SLOW',
  },
  DOWNLOCK_FAIL: {
    label: 'DOWNLOCK FAIL',
    detail: 'Gear turun tetapi downlock tidak engage.',
    message: 'L/G DOWNLOCK FAIL',
  },
  UPLOCK_FAIL: {
    label: 'UPLOCK FAIL',
    detail: 'Gear naik tetapi uplock tidak engage.',
    message: 'L/G UPLOCK FAIL',
  },
  POSITION_SENSOR_FAIL: {
    label: 'POSITION SENSOR FAIL',
    detail: 'Sensor posisi open circuit. Telemetry terbaca 0 (tidak valid).',
    message: 'L/G POS SENSOR DISAGREE',
  },
  LIMIT_SWITCH_FAIL: {
    label: 'LIMIT SWITCH FAIL',
    detail: 'Limit switch up/down tidak terdeteksi. Indikasi locked hilang.',
    message: 'L/G LIMIT SWITCH FAIL',
  },
}

/* ---------------- DETECTED FAULTS (dideteksi otomatis oleh sistem) ---------------- */

/*
 * Berbeda dari FaultId: fault ini TIDAK diinjeksi instruktur. Sistem yang
 * mendeteksinya, dan statusnya di-latch sampai Operator Reset.
 */
export type DetectedFaultId = 'TRANSIT_TIMEOUT'

export type DetectedFaultState = Record<DetectedFaultId, boolean>

export const DETECTED_FAULT_IDS: DetectedFaultId[] = ['TRANSIT_TIMEOUT']

export const NO_DETECTED_FAULTS: DetectedFaultState = {
  TRANSIT_TIMEOUT: false,
}

export const DETECTED_FAULT_INFO: Record<
  DetectedFaultId,
  { label: string; detail: string; message: string }
> = {
  TRANSIT_TIMEOUT: {
    label: 'TRANSIT TIMEOUT',
    detail:
      'Limit switch tidak tercapai dalam batas waktu. Gerak dihentikan, status ERROR di-latch sampai Operator Reset.',
    message: 'L/G TRANSIT TIMEOUT',
  },
}

export type AlertLevel = 'WARNING' | 'CAUTION'

export type GearAlert = {
  id: string
  level: AlertLevel
  message: string
}

/* ---------------- STATE ---------------- */

export type GearState = {
  position: number
  status: GearStatus

  movementDirection: MovementDirection
  movementStartedAt: number | null
  movementElapsedMs: number

  cycleCount: number

  emergencyLatched: boolean

  /*
   * Kecepatan udara (IAS) dalam knots. Diatur manual oleh Test Conductor.
   * Di atas GEAR_OPERATING_SPEED_LIMIT_KT, EXTEND/RETRACT diblokir.
   */
  airspeedKt: number

  /*
   * Latch malafungsi kritis (jam saat bergerak, transit timeout).
   * Tetap true walau fault di-clear di panel instruktur; hanya
   * OPERATOR_RESET yang bisa melepasnya. Dipisah dari "status" karena
   * status bisa tertimpa E-STOP, sedangkan latch tidak boleh hilang.
   */
  errorLatched: boolean

  // Fault hasil deteksi otomatis (lihat DetectedFaultId).
  detectedFaults: DetectedFaultState

  faults: FaultState
}

export type Telemetry = {
  position: number
  angleDeg: number
  actuatorStrokeMm: number

  pressureBar: number
  flowRateLpm: number

  // Kecepatan aktuator (mm/s, bertanda: + extend, - retract), dari profil gerak trapesium.
  strokeVelocityMmS: number

  // Pompa menyala / relief valve terbuka (lonjakan tekanan saat aliran tersumbat).
  pumpOn: boolean
  reliefOpen: boolean

  upLimitActive: boolean
  downLimitActive: boolean

  movementTimeMs: number
}

export type GearEvent = {
  id: string
  timestamp: number
  event: string
  status: string
  details: string
}

export const FULL_EXTEND_DURATION_MS = 6000
export const FULL_RETRACT_DURATION_MS = 9000

export const MAX_ACTUATOR_STROKE_MM = 280

/* ---------------- AIRSPEED INTERLOCK ---------------- */

/*
 * V_LO (Maximum Landing Gear Operating Speed), dalam knots.
 * Di atas batas ini perintah EXTEND/RETRACT ditolak (OVERSPEED).
 * Jika kecepatan melampaui batas SAAT gear sedang transit, gerakan
 * tidak dihentikan, tetapi WARNING "L/G SPEED ALERT" dipicu.
 */
export const GEAR_OPERATING_SPEED_LIMIT_KT = 250

// Batas atas input simulasi (slider / kolom teks).
export const MAX_AIRSPEED_KT = 400

/* ---------------- TRANSIT WATCHDOG ---------------- */

/*
 * Batas waktu transit PENUH. Untuk gerak sebagian, batasnya diskalakan
 * proporsional dengan jarak tempuh (sama seperti durasi gerak).
 * Durasi nominal 6 s / 9 s, jadi margin 2 s di kedua arah.
 */
export const TRANSIT_TIMEOUT_EXTEND_MS = 8000
export const TRANSIT_TIMEOUT_RETRACT_MS = 11000

// Pengali kecepatan gerak saat fault ACTUATOR_SLOW aktif.
export const ACTUATOR_SLOW_SPEED_FACTOR = 0.5
