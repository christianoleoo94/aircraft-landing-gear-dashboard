import { MAX_ACTUATOR_STROKE_MM } from '../types/landingGear'

/*
 * SOLVER KINEMATIK MEKANISME LANDING GEAR (fungsi murni, tanpa React)
 *
 * Prinsip: STROKE SILINDER adalah input, sudut strut adalah HASIL.
 * "position" (0..100%) di seluruh aplikasi berarti persen langkah silinder,
 * jadi hidrolik, timer, dan limit switch tetap berbasis stroke. Hanya sudut
 * dan gambar yang membutuhkan solver ini.
 *
 * Bidang gambar = koordinat SVG (x ke kanan, y ke BAWAH). Konvensi sudut:
 *   0 deg  = strut menggantung lurus ke bawah (gear TURUN, stroke maksimum)
 *   90 deg = strut mendatar ke kanan          (gear SIMPAN, stroke 0)
 *
 *            B  mata silinder (tetap, silinder BERPUTAR di sini)
 *            |
 *            |  silinder (panjang berubah = langkah)
 *            |
 *            K  knee (rod end) ----- upperArm (rigid) ----- A  anchor (tetap)
 *             \
 *              \ lowerArm (rigid)
 *               \
 *                S  sambungan di strut, berjarak braceDistance dari P
 *       P ------------------------- W   strut, panjang strutLength
 *    pivot (tetap)                 pusat roda
 *
 * Tiga link rigid: A-K (upperArm), K-S (lowerArm), dan silinder B-K.
 * Untuk sudut theta: S = P + braceDistance * (sin theta, cos theta), lalu K
 * adalah perpotongan lingkaran (pusat A, jari-jari upperArm) dan lingkaran
 * (pusat S, jari-jari lowerArm). Panjang silinder = |B - K|. Karena panjang
 * itu monoton terhadap theta, kebalikannya (stroke -> theta) dicari dengan
 * bisection yang deterministik.
 *
 * Mekanisme ini bersifat "toggle": di dekat kedua ujung, perubahan stroke
 * besar hanya menggerakkan strut sedikit (gerak halus, seperti downlock
 * sungguhan), sedangkan di tengah strut berayun cepat.
 *
 * Geometri default adalah hasil pencarian numerik agar mendekati tampilan
 * lama dengan link yang benar-benar rigid (bukan dimensi rig nyata). Dimensi
 * rig yang sebenarnya cukup diberikan lewat createKinematics(geometry).
 */

export type Point = { x: number; y: number }

export type KinematicGeometry = {
  // Titik tetap
  pivot: Point // P: poros strut
  anchor: Point // A: tumpuan upper arm pada rangka
  actuatorBase: Point // B: mata silinder (silinder berputar di sini)

  // Panjang rigid
  strutLength: number // P -> pusat roda
  braceDistance: number // P -> S (sambungan lower arm pada strut)
  upperArm: number // A -> K
  lowerArm: number // K -> S

  // Langkah penuh silinder (mm)
  maxStrokeMm: number

  // Pilihan perpotongan dua lingkaran untuk knee (+1 / -1), tetap sepanjang gerak.
  kneeSide: 1 | -1
}

export type KinematicPose = {
  // 0 = turun, 90 = simpan
  angleDeg: number
  // Langkah silinder (mm), 0 = simpan, maxStrokeMm = turun
  strokeMm: number

  strutJoint: Point // S
  wheelCenter: Point
  knee: Point // K (rod end)

  // |B - K| dalam unit SVG
  actuatorLength: number
  // Kemiringan silinder dari vertikal-ke-bawah (derajat, + ke arah +x)
  actuatorTiltDeg: number

  // Untuk verifikasi rigid: harus selalu sama dengan geometri
  upperArmLength: number
  lowerArmLength: number

  // false jika link tidak bisa mencapai titik itu (hasil di-clamp ke lurus/terlipat)
  reachable: boolean
}

export type Kinematics = {
  geometry: KinematicGeometry
  // Panjang silinder pada posisi simpan dan turun (unit SVG)
  stowedActuatorLength: number
  downActuatorLength: number
  // Skala: unit SVG per mm stroke
  unitsPerMm: number

  solveFromAngle(angleDeg: number): KinematicPose
  solveFromStroke(strokeMm: number): KinematicPose
  angleFromStroke(strokeMm: number): number
  strokeFromAngle(angleDeg: number): number
}

/*
 * Titik tetap dan panjang strut/brace diambil dari GearVisualization.
 * upperArm / lowerArm hasil pencarian numerik (margin 0.7 unit sebelum link
 * lurus penuh di posisi turun, 8.3 unit sebelum terlipat penuh di posisi
 * simpan; panjang silinder monoton terhadap sudut).
 */
export const DEFAULT_GEOMETRY: KinematicGeometry = {
  pivot: { x: 235, y: 125 },
  anchor: { x: 455, y: 118 },
  actuatorBase: { x: 330, y: -18 },

  strutLength: 235,
  braceDistance: 150,
  upperArm: 166.5,
  lowerArm: 104.5,

  maxStrokeMm: MAX_ACTUATOR_STROKE_MM,

  kneeSide: 1,
}

const DEG = Math.PI / 180
const BISECTION_STEPS = 64

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

// Input tidak valid (NaN / Infinity) diperlakukan sebagai 0 (posisi simpan).
function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0
}

export function createKinematics(
  geometry: KinematicGeometry = DEFAULT_GEOMETRY,
): Kinematics {
  const g = geometry

  const jointAt = (thetaDeg: number): Point => ({
    x: g.pivot.x + Math.sin(thetaDeg * DEG) * g.braceDistance,
    y: g.pivot.y + Math.cos(thetaDeg * DEG) * g.braceDistance,
  })

  const wheelAt = (thetaDeg: number): Point => ({
    x: g.pivot.x + Math.sin(thetaDeg * DEG) * g.strutLength,
    y: g.pivot.y + Math.cos(thetaDeg * DEG) * g.strutLength,
  })

  // Perpotongan lingkaran (A, upperArm) dan (S, lowerArm).
  function solveKnee(joint: Point): { knee: Point; reachable: boolean } {
    const dx = joint.x - g.anchor.x
    const dy = joint.y - g.anchor.y
    const dist = Math.hypot(dx, dy)

    if (dist === 0) {
      return {
        knee: { x: g.anchor.x + g.upperArm, y: g.anchor.y },
        reachable: false,
      }
    }

    const lowest = Math.abs(g.upperArm - g.lowerArm)
    const highest = g.upperArm + g.lowerArm
    const reachable = dist >= lowest && dist <= highest

    // Tak terjangkau -> jepit ke kondisi lurus penuh / terlipat penuh
    // (hasil tetap berhingga, tidak NaN).
    const d = clamp(dist, lowest, highest)

    const a = (g.upperArm ** 2 - g.lowerArm ** 2 + d * d) / (2 * d)
    const h = Math.sqrt(Math.max(0, g.upperArm ** 2 - a * a))

    const ux = dx / dist
    const uy = dy / dist

    return {
      knee: {
        x: g.anchor.x + a * ux - g.kneeSide * h * uy,
        y: g.anchor.y + a * uy + g.kneeSide * h * ux,
      },
      reachable,
    }
  }

  const actuatorLengthAt = (thetaDeg: number): number => {
    const { knee } = solveKnee(jointAt(thetaDeg))
    return Math.hypot(knee.x - g.actuatorBase.x, knee.y - g.actuatorBase.y)
  }

  const stowedActuatorLength = actuatorLengthAt(90)
  const downActuatorLength = actuatorLengthAt(0)
  const lengthSpan = downActuatorLength - stowedActuatorLength

  const unitsPerMm = g.maxStrokeMm > 0 ? lengthSpan / g.maxStrokeMm : 0

  function buildPose(
    thetaDeg: number,
    strokeMm: number,
  ): KinematicPose {
    const joint = jointAt(thetaDeg)
    const { knee, reachable } = solveKnee(joint)

    return {
      angleDeg: thetaDeg,
      strokeMm,
      strutJoint: joint,
      wheelCenter: wheelAt(thetaDeg),
      knee,
      actuatorLength: Math.hypot(
        knee.x - g.actuatorBase.x,
        knee.y - g.actuatorBase.y,
      ),
      actuatorTiltDeg:
        Math.atan2(knee.x - g.actuatorBase.x, knee.y - g.actuatorBase.y) /
        DEG,
      upperArmLength: Math.hypot(knee.x - g.anchor.x, knee.y - g.anchor.y),
      lowerArmLength: Math.hypot(knee.x - joint.x, knee.y - joint.y),
      reachable,
    }
  }

  function strokeAtAngle(thetaDeg: number): number {
    if (lengthSpan <= 0) return 0

    const fraction = (actuatorLengthAt(thetaDeg) - stowedActuatorLength) / lengthSpan

    return clamp(fraction, 0, 1) * g.maxStrokeMm
  }

  function solveFromAngle(angleDeg: number): KinematicPose {
    const theta = clamp(finiteOrZero(angleDeg), 0, 90)

    return buildPose(theta, strokeAtAngle(theta))
  }

  function solveFromStroke(strokeMm: number): KinematicPose {
    const stroke = finiteOrZero(strokeMm)

    // Ujung dijamin tepat (tidak bergantung pada ketelitian bisection), dan
    // nilai di luar rentang otomatis dijepit ke ujung terdekat.
    if (stroke <= 0) return buildPose(90, 0)
    if (stroke >= g.maxStrokeMm) return buildPose(0, g.maxStrokeMm)

    const target =
      stowedActuatorLength + (stroke / g.maxStrokeMm) * lengthSpan

    // Panjang silinder menurun terhadap sudut: bisection pada [0, 90].
    let low = 0
    let high = 90

    for (let i = 0; i < BISECTION_STEPS; i++) {
      const mid = (low + high) / 2

      if (actuatorLengthAt(mid) > target) {
        low = mid
      } else {
        high = mid
      }
    }

    return buildPose((low + high) / 2, stroke)
  }

  return {
    geometry: g,
    stowedActuatorLength,
    downActuatorLength,
    unitsPerMm,
    solveFromAngle,
    solveFromStroke,
    angleFromStroke: (strokeMm) => solveFromStroke(strokeMm).angleDeg,
    strokeFromAngle: (angleDeg) => solveFromAngle(angleDeg).strokeMm,
  }
}

// Instans default (geometri DEFAULT_GEOMETRY) untuk pemakaian sehari-hari.
export const KINEMATICS = createKinematics()

export const solveFromAngle = KINEMATICS.solveFromAngle
export const solveFromStroke = KINEMATICS.solveFromStroke
export const angleFromStroke = KINEMATICS.angleFromStroke
export const strokeFromAngle = KINEMATICS.strokeFromAngle
