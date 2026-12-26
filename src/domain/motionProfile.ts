/*
 * PROFIL KECEPATAN TRAPESIUM (ternormalisasi)
 *
 * Waktu gerak dinormalisasi tau = 0..1. Kecepatan naik linear selama
 * fraksi `accel` pertama (akselerasi), konstan di tengah (cruise), lalu
 * turun linear selama fraksi `accel` terakhir (deselerasi halus sebelum
 * mengunci). Luas di bawah kurva kecepatan = 1, sehingga total jarak
 * dan total durasi TIDAK berubah dibanding gerak linear lama.
 *
 *   v
 *   |      ________
 *   |     /        \
 *   |    /          \
 *   |___/____________\___ tau
 *   0  a            1-a  1
 *
 * Fungsi-fungsi ini murni (tanpa React) sehingga mudah diuji dan nanti
 * bisa dipakai ulang di backend.
 */

// Porsi waktu untuk akselerasi (dan deselerasi): 20% + 60% konstan + 20%.
// Nilai valid: 0 < accel <= 0.5 (0.5 = segitiga, tanpa fase konstan).
export const PROFILE_ACCEL_FRACTION = 0.2

// Kecepatan puncak (cruise) dalam satuan jarak-total per waktu-total.
export function trapezoidPeakVelocity(accel = PROFILE_ACCEL_FRACTION): number {
  return 1 / (1 - accel)
}

// Posisi ternormalisasi (0..1) pada waktu ternormalisasi tau.
export function trapezoidProgress(
  tau: number,
  accel = PROFILE_ACCEL_FRACTION,
): number {
  if (tau <= 0) return 0
  if (tau >= 1) return 1

  const peak = trapezoidPeakVelocity(accel)

  if (tau < accel) {
    return (peak / (2 * accel)) * tau * tau
  }

  if (tau <= 1 - accel) {
    return peak * (tau - accel / 2)
  }

  const remaining = 1 - tau
  return 1 - (peak / (2 * accel)) * remaining * remaining
}

// Kecepatan ternormalisasi pada tau (turunan dari trapezoidProgress).
export function trapezoidVelocity(
  tau: number,
  accel = PROFILE_ACCEL_FRACTION,
): number {
  if (tau <= 0 || tau >= 1) return 0

  const peak = trapezoidPeakVelocity(accel)

  if (tau < accel) return (peak * tau) / accel
  if (tau <= 1 - accel) return peak

  return (peak * (1 - tau)) / accel
}

/*
 * Kecepatan aktuator (mm/s, bertanda: + extend, - retract) pada waktu
 * efektif gerak tertentu.
 *
 *   v = (jarak / durasi) x v_ternormalisasi(tau) x speedFactor
 *
 * speedFactor < 1 (mis. ACTUATOR_SLOW) memperlambat waktu efektif DAN
 * kecepatan sesaat dengan faktor yang sama.
 *
 * Dihitung analitik dari profil, bukan dari selisih posisi antar-tick:
 * selisih posisi akan "berdenyut" karena timer sampler dan
 * requestAnimationFrame tidak sinkron.
 */
export function actuatorVelocityMmS(
  move: {
    direction: 'EXTEND' | 'RETRACT'
    travelMm: number
    durationMs: number
    effectiveMs: number
    speedFactor?: number
  },
  accel = PROFILE_ACCEL_FRACTION,
): number {
  if (move.durationMs <= 0 || move.travelMm <= 0) return 0

  const tau = move.effectiveMs / move.durationMs

  const magnitude =
    (move.travelMm / (move.durationMs / 1000)) *
    trapezoidVelocity(tau, accel) *
    (move.speedFactor ?? 1)

  return move.direction === 'EXTEND' ? magnitude : -magnitude
}
