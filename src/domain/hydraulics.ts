import { MAX_ACTUATOR_STROKE_MM } from '../types/landingGear'
import type { GearState } from '../types/landingGear'

/*
 * MODEL HIDROLIK ORDE-1 (fungsi murni, tanpa React)
 *
 * Tekanan mengikuti lag orde-1 menuju tekanan target:
 *
 *   P(t+dt) = target + (P(t) - target) * exp(-dt / tau)
 *
 * Aliran fluida dihitung secara fisik dari kecepatan aktuator:
 *
 *   Q = A * v_stroke
 *
 * Kecepatan aktuator berasal dari profil gerak trapesium (lihat
 * motionProfile), jadi aliran otomatis konsisten dengan ACTUATOR_SLOW,
 * STOP, dan jam.
 */

/* ---------------- TEKANAN (bar) ---------------- */

export const HYD_STANDBY_BAR = 10 // pompa mati
export const HYD_OPERATING_BAR = 206.8 // tekanan operasi puncak (3000 psi)
export const HYD_LEAK_BAR = 48.2 // plafon tekanan saat HYD_PRESSURE_LOW
export const HYD_RELIEF_BAR = 230 // setelan relief valve

/* ---------------- KONSTANTA WAKTU (detik) ---------------- */

export const PRESSURE_RISE_TAU_S = 0.5 // pompa menyala -> naik
export const PRESSURE_BLEED_TAU_S = 1.5 // pompa mati -> meluruh ke standby
export const PRESSURE_DUMP_TAU_S = 0.6 // E-STOP: dump valve, lebih cepat
export const PRESSURE_LEAK_TAU_S = 1.0 // kebocoran
export const PRESSURE_RELIEF_TAU_S = 0.2 // lonjakan saat aliran tersumbat
export const FLOW_LAG_TAU_S = 0.08 // respons aliran (haluskan perubahan mendadak)

// Pompa tetap menyala sesaat setelah gerak selesai (lock engage).
export const PUMP_HOLD_MS = 2000

// Interval integrasi model hidrolik.
export const HYDRAULIC_SAMPLE_MS = 50

// Di bawah selisih ini, tekanan dianggap sudah mencapai target.
const PRESSURE_SNAP_BAR = 0.02

/* ---------------- SILINDER ---------------- */

export const CYLINDER_BORE_MM = 70
export const CYLINDER_ROD_MM = 36

// Sisi kepala (extend): luas penuh. Sisi batang (retract): dikurangi batang.
export const AREA_BORE_CM2 = (Math.PI / 4) * (CYLINDER_BORE_MM / 10) ** 2

export const AREA_ANNULUS_CM2 =
  (Math.PI / 4) *
  ((CYLINDER_BORE_MM / 10) ** 2 - (CYLINDER_ROD_MM / 10) ** 2)

/*
 * Q = A x v_stroke
 *   A  : cm^2   (bore saat extend, annulus saat retract)
 *   v  : mm/s   (+ extend, - retract)
 *   Q  : L/min  (cm^2 * cm/s = cm^3/s ; x60 = cm^3/min ; /1000 = L/min)
 */
export function flowFromVelocity(velocityMmS: number): number {
  if (!Number.isFinite(velocityMmS) || velocityMmS === 0) return 0

  const area = velocityMmS > 0 ? AREA_BORE_CM2 : AREA_ANNULUS_CM2
  const velocityCmS = Math.abs(velocityMmS) / 10

  return (area * velocityCmS * 60) / 1000
}

export function positionToStrokeMm(positionPercent: number): number {
  return (positionPercent / 100) * MAX_ACTUATOR_STROKE_MM
}

// Stroke seperti yang DIBACA sensor (open circuit = 0).
export function getSensedStrokeMm(state: GearState): number {
  return state.faults.POSITION_SENSOR_FAIL
    ? 0
    : positionToStrokeMm(state.position)
}

/* ---------------- STATE & STEP ---------------- */

export type HydraulicState = {
  pressureBar: number
  // true jika tekanan sudah tepat di targetnya (untuk render nilai akhir).
  pressureSettled: boolean
  flowRateLpm: number
  // Kecepatan aktuator bertanda (mm/s). 0 jika tidak bergerak.
  strokeVelocityMmS: number
  pumpOn: boolean
  // Sisa waktu pompa tetap menyala setelah gerak selesai.
  pumpHoldMs: number
  // Relief valve terbuka (aliran tersumbat oleh jam).
  reliefOpen: boolean
}

export type HydraulicInput = {
  moving: boolean
  emergencyLatched: boolean
  hydPressureLow: boolean
  // Jam saat gerak diperintahkan: pompa terus mendorong ke aktuator macet.
  jamBlocked: boolean
  strokeVelocityMmS: number
}

export function createInitialHydraulicState(): HydraulicState {
  return {
    pressureBar: HYD_STANDBY_BAR,
    pressureSettled: true,
    flowRateLpm: 0,
    strokeVelocityMmS: 0,
    pumpOn: false,
    pumpHoldMs: 0,
    reliefOpen: false,
  }
}

export function getHydraulicInput(
  state: GearState,
  strokeVelocityMmS: number,
): HydraulicInput {
  return {
    moving: state.status === 'EXTENDING' || state.status === 'RETRACTING',
    emergencyLatched: state.emergencyLatched,
    hydPressureLow: state.faults.HYD_PRESSURE_LOW,
    // Jam yang terjadi SAAT bergerak di-latch (ERROR) oleh hook.
    jamBlocked: state.faults.ACTUATOR_JAM && state.errorLatched,
    strokeVelocityMmS,
  }
}

export function stepHydraulics(
  prev: HydraulicState,
  input: HydraulicInput,
  dtS: number,
): HydraulicState {
  const dt = Math.max(0, dtS)

  /* ---------- POMPA ---------- */
  const demand = input.moving || input.hydPressureLow || input.jamBlocked

  const pumpHoldMs = input.emergencyLatched
    ? 0
    : demand
      ? PUMP_HOLD_MS
      : Math.max(0, prev.pumpHoldMs - dt * 1000)

  const pumpOn = !input.emergencyLatched && (demand || pumpHoldMs > 0)

  /* ---------- TEKANAN: target + konstanta waktu ---------- */
  const reliefMode =
    !input.emergencyLatched && !input.hydPressureLow && input.jamBlocked

  let target: number
  let tau: number

  if (input.emergencyLatched) {
    target = HYD_STANDBY_BAR
    tau = PRESSURE_DUMP_TAU_S
  } else if (input.hydPressureLow) {
    target = HYD_LEAK_BAR
    tau = PRESSURE_LEAK_TAU_S
  } else if (reliefMode) {
    target = HYD_RELIEF_BAR
    tau = PRESSURE_RELIEF_TAU_S
  } else if (pumpOn) {
    target = HYD_OPERATING_BAR
    tau = PRESSURE_RISE_TAU_S
  } else {
    target = HYD_STANDBY_BAR
    tau = PRESSURE_BLEED_TAU_S
  }

  let pressureBar = target + (prev.pressureBar - target) * Math.exp(-dt / tau)

  if (Math.abs(pressureBar - target) < PRESSURE_SNAP_BAR) {
    pressureBar = target
  }

  pressureBar = Math.min(HYD_RELIEF_BAR, Math.max(0, pressureBar))

  /* ---------- ALIRAN: Q = A x v ---------- */
  // Silinder diam (limit tercapai, STOP, jam) -> aliran langsung 0.
  let flowRateLpm = 0

  if (input.moving) {
    const raw = flowFromVelocity(input.strokeVelocityMmS)

    flowRateLpm =
      prev.flowRateLpm +
      (raw - prev.flowRateLpm) * (1 - Math.exp(-dt / FLOW_LAG_TAU_S))

    if (flowRateLpm < 0.005) flowRateLpm = 0
  }

  /* ---------- RELIEF VALVE (dengan histeresis) ---------- */
  const reliefOpen =
    reliefMode &&
    (pressureBar >= HYD_RELIEF_BAR - 0.5 ||
      (prev.reliefOpen && pressureBar >= HYD_RELIEF_BAR - 5))

  return {
    pressureBar,
    pressureSettled: pressureBar === target,
    flowRateLpm,
    strokeVelocityMmS: input.moving ? input.strokeVelocityMmS : 0,
    pumpOn,
    pumpHoldMs,
    reliefOpen,
  }
}

// Apakah perubahan cukup besar untuk dirender ulang (hindari re-render sia-sia).
export function hydraulicsChanged(
  rendered: HydraulicState,
  next: HydraulicState,
): boolean {
  return (
    Math.abs(rendered.pressureBar - next.pressureBar) >= 0.05 ||
    Math.abs(rendered.flowRateLpm - next.flowRateLpm) >= 0.02 ||
    rendered.pumpOn !== next.pumpOn ||
    rendered.reliefOpen !== next.reliefOpen ||
    // Nilai akhir (tepat di target) harus ikut dirender walau selisihnya kecil.
    rendered.pressureSettled !== next.pressureSettled
  )
}
