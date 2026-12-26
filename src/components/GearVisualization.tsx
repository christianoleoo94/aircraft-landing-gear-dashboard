import { DEFAULT_GEOMETRY, solveFromStroke } from '../domain/kinematics'
import { MAX_ACTUATOR_STROKE_MM, type GearStatus } from '../types/landingGear'

import './GearVisualization.css'

type GearVisualizationProps = {
  // Kondisi mekanis NYATA (persen langkah silinder): dipakai untuk menggambar.
  position: number
  status: GearStatus
  // Nilai yang DIBACA sensor (telemetri): dipakai HUD. Bisa berbeda saat sensor rusak.
  actuatorStrokeMm?: number
  sensedAngleDeg?: number
}

type HydraulicState = 'PUSHING' | 'PULLING' | 'HOLDING'

/* ==========================================================
   HELPERS
========================================================== */

function clamp(value: number, min = 0, max = 100) {
  return Math.min(max, Math.max(min, value))
}

function getHydraulicState(status: GearStatus): HydraulicState {
  if (status === 'EXTENDING') return 'PUSHING'
  if (status === 'RETRACTING') return 'PULLING'
  return 'HOLDING'
}

/* ==========================================================
   GEOMETRI (satuan = unit SVG)

   0%   = RETRACTED / UP    -> strut menunjuk ke kanan (90 deg)
   100% = EXTENDED / DOWN   -> strut menunjuk ke bawah (0 deg)
========================================================== */

/*
 * Titik tetap dan panjang strut diambil dari solver kinematik
 * (domain/kinematics.ts): satu-satunya sumber kebenaran, sehingga gambar
 * tidak bisa menyimpang dari telemetri. Posisi knee dan sambungan strut
 * TIDAK lagi didefinisikan di sini; keduanya dihitung dari link rigid.
 */
const PIVOT = DEFAULT_GEOMETRY.pivot
const STRUT_LENGTH = DEFAULT_GEOMETRY.strutLength

const BRACE_ANCHOR = DEFAULT_GEOMETRY.anchor

/* Pusat mata (eye) belakang silinder: silinder BERPUTAR di titik ini */
const HYDRAULIC_BASE = DEFAULT_GEOMETRY.actuatorBase

/* Dimensi silinder */
const BARREL_OFFSET = 10 /* jarak eye -> awal barrel */
/* Dipendekkan dari 72: panjang silinder minimum solver sekitar 96 unit. */
const BARREL_LENGTH = 60
const ROD_END_LENGTH = 16 /* clevis di ujung rod, di atas knee */

/* HUD menandai SENSOR != ACTUAL jika selisihnya melebihi toleransi ini. */
const SENSOR_TOLERANCE_MM = 0.5
const SENSOR_TOLERANCE_DEG = 0.5

/* Bawah ban saat gear turun penuh */
const GROUND_Y = PIVOT.y + STRUT_LENGTH + 55

const TRAVEL_ARC = `M ${PIVOT.x} ${PIVOT.y + STRUT_LENGTH} A ${STRUT_LENGTH} ${STRUT_LENGTH} 0 0 0 ${PIVOT.x + STRUT_LENGTH} ${PIVOT.y}`

function GearVisualization({
  position,
  status,
  actuatorStrokeMm,
  sensedAngleDeg,
}: GearVisualizationProps) {
  const progress = clamp(position) / 100

  /*
   * Pose mekanisme dari solver kinematik. "position" = persen langkah
   * silinder (kondisi NYATA), jadi stroke = progress x langkah penuh.
   * Semua link rigid; gambar tidak lagi memakai interpolasi.
   */
  const trueStrokeMm = progress * MAX_ACTUATOR_STROKE_MM
  const pose = solveFromStroke(trueStrokeMm)

  /* Main strut + titik sambungan folding arm + knee */
  const angleDeg = pose.angleDeg
  const strutBrace = pose.strutJoint
  const braceKnee = pose.knee

  /*
   * Hydraulic: eye belakang tetap, tetapi silinder BERPUTAR di eye itu
   * mengikuti knee. Bagian silinder digambar dalam koordinat lokal
   * (sumbu tegak ke bawah dari eye), lalu grupnya diputar. Panjang
   * silinder (eye -> knee) berasal dari solver.
   */
  const tiltRad = (pose.actuatorTiltDeg * Math.PI) / 180
  /* SVG rotate(a) memutar vektor (0, L) ke (-L sin a, L cos a); kita butuh (L sin t, L cos t). */
  const actuatorRotationDeg = -pose.actuatorTiltDeg

  const barrelTop = HYDRAULIC_BASE.y + BARREL_OFFSET
  const barrelEnd = barrelTop + BARREL_LENGTH
  const rodStart = barrelEnd + 2
  /* Ujung silinder (knee) dalam koordinat lokal. */
  const kneeLocalY = HYDRAULIC_BASE.y + pose.actuatorLength
  const rodEnd = kneeLocalY - ROD_END_LENGTH
  const rodLength = Math.max(0, rodEnd - rodStart)

  const hx = HYDRAULIC_BASE.x

  /* Titik lokal (silinder tegak) -> koordinat gambar (setelah diputar di eye). */
  const toWorld = (lx: number, ly: number) => {
    const dx = lx - HYDRAULIC_BASE.x
    const dy = ly - HYDRAULIC_BASE.y

    return {
      x: HYDRAULIC_BASE.x + dx * Math.cos(tiltRad) + dy * Math.sin(tiltRad),
      y: HYDRAULIC_BASE.y - dx * Math.sin(tiltRad) + dy * Math.cos(tiltRad),
    }
  }

  /*
   * Hose: dari port (ikut berputar bersama barrel) ke bracket airframe
   * (ujung tetap, tidak bergerak), sehingga selang melentur.
   */
  const hosePath = (
    port: [number, number],
    control1: [number, number],
    control2: [number, number],
    endX: number,
  ) => {
    const p = toWorld(port[0], port[1])
    const c1 = toWorld(control1[0], control1[1])
    const c2 = toWorld(control2[0], control2[1])

    return `M ${p.x} ${p.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${endX} ${HYDRAULIC_BASE.y - 13}`
  }

  const rearHose = hosePath(
    [hx + 23, barrelTop + 12],
    [hx + 40, barrelTop + 12],
    [hx + 46, barrelTop - 4],
    hx + 46,
  )

  const frontHose = hosePath(
    [hx - 23, barrelEnd - 20],
    [hx - 40, barrelEnd - 20],
    [hx - 46, barrelEnd - 40],
    hx - 46,
  )

  /* Label HYD ACTUATOR menempel di sisi barrel yang berputar. */
  const hydLabel = toWorld(hx + 18, barrelTop + 30)

  /* Status */
  const hydraulicState = getHydraulicState(status)
  /* Extend: oli masuk dari port belakang. Retract: dari port depan. */
  const extendPortActive = hydraulicState === 'PUSHING'
  const retractPortActive = hydraulicState === 'PULLING'
  const stateText = status.replace(/_/g, ' ')

  const isMoving = status === 'EXTENDING' || status === 'RETRACTING'
  const isAlert = status === 'EMERGENCY_STOPPED' || status === 'ERROR'

  const stateTone = isAlert ? 'is-alert' : isMoving ? 'is-moving' : ''

  /* HUD menampilkan nilai SENSOR (instrumen); gambar menunjukkan kondisi NYATA. */
  const strokeMm = actuatorStrokeMm ?? trueStrokeMm
  const hudAngleDeg = sensedAngleDeg ?? angleDeg

  const sensorDisagree =
    Math.abs(strokeMm - trueStrokeMm) > SENSOR_TOLERANCE_MM ||
    Math.abs(hudAngleDeg - angleDeg) > SENSOR_TOLERANCE_DEG

  /*
   * Lampu posisi:
   * - berkedip saat sedang bergerak
   * - menyala tetap saat sudah mencapai ujung (extended / retracted)
   */
  const atDown = position >= 99.9
  const atUp = position <= 0.1

  const extendBlink = status === 'EXTENDING'
  const retractBlink = status === 'RETRACTING'

  const lampClass = (color: string, lit: boolean, blink: boolean) =>
    `gear-lamp gear-lamp--${color}${lit ? ' on' : ''}${blink ? ' blink' : ''}`

  return (
    <section className="gear-visualization">
      {/* ====================================================
          HUD
      ===================================================== */}

      <div className="gear-visualization__hud">
        <div className={`gear-hud-item gear-hud-item--state ${stateTone}`}>
          <span className="gear-label">STATE</span>
          <strong>{stateText}</strong>
        </div>

        <div className={`gear-hud-item ${isMoving ? 'is-moving' : ''}`}>
          <span className="gear-label">ACTUATOR</span>
          <strong>{hydraulicState}</strong>
        </div>

        <div className="gear-hud-item">
          <span className="gear-label">STROKE</span>
          <strong>{strokeMm.toFixed(1)} mm</strong>
        </div>

        <div className="gear-hud-item">
          <span className="gear-label">STRUT ANGLE</span>
          <strong>{hudAngleDeg.toFixed(1)}°</strong>
        </div>
      </div>

      {/* ====================================================
          CANVAS
      ===================================================== */}

      <div className="gear-canvas">
        <div className="gear-corner gear-corner--tl">
          REF: TEST-RIG / SIDE ORTHO
        </div>

        <div className="gear-corner gear-corner--tr">
          KINEMATIC SOLVER ACTIVE
        </div>

        {/* Nilai HUD berasal dari sensor dan berbeda dari kondisi mekanis nyata. */}
        {sensorDisagree && (
          <div
            className="gear-sensor-flag"
            role="status"
            title="HUD menampilkan nilai sensor yang berbeda dari kondisi mekanis nyata (gambar)"
          >
            SENSOR ≠ ACTUAL
          </div>
        )}

        {/* Lampu proses gerak: overlay, tidak memakan ruang gambar */}
        <div
          className="gear-lamps"
          role="group"
          aria-label="Movement indicators"
        >
          <span
            className={lampClass('green', extendBlink || (atDown && !isMoving), extendBlink)}
            title={atDown && !isMoving ? 'EXTENDED (DOWN)' : 'EXTENDING'}
            aria-label="Extend indicator"
          />

          <span
            className={lampClass('blue', retractBlink || (atUp && !isMoving), retractBlink)}
            title={atUp && !isMoving ? 'RETRACTED (UP)' : 'RETRACTING'}
            aria-label="Retract indicator"
          />

          <span
            className={lampClass('amber', isMoving, isMoving)}
            title="IN PROCESS"
            aria-label="In process indicator"
          />
        </div>

        <div className="gear-stage">
          <svg
            className="gear-svg"
            viewBox="40 -46 640 480"
            preserveAspectRatio="xMidYMid meet"
            role="img"
            aria-label="Landing gear kinematic mechanism"
          >
            <defs>
              <linearGradient id="gearMetal" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#0d1117" />
                <stop offset="0.4" stopColor="#4c5661" />
                <stop offset="0.6" stopColor="#252b31" />
                <stop offset="1" stopColor="#0a0d11" />
              </linearGradient>

              <linearGradient id="gearChrome" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0" stopColor="#737e89" />
                <stop offset="0.5" stopColor="#f1f4f7" />
                <stop offset="1" stopColor="#737e89" />
              </linearGradient>

              <pattern
                id="gearGridMinor"
                width="32"
                height="32"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 32 0 L 0 0 0 32"
                  fill="none"
                  stroke="#65717d"
                  strokeOpacity="0.1"
                  strokeWidth="1"
                />
              </pattern>

              <pattern
                id="gearGridMajor"
                width="160"
                height="160"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 160 0 L 0 0 0 160"
                  fill="none"
                  stroke="#65717d"
                  strokeOpacity="0.2"
                  strokeWidth="1"
                />
              </pattern>
            </defs>

            {/* Grid memenuhi seluruh kanvas, bukan hanya viewBox */}
            <rect
              x="-2000"
              y="-2000"
              width="6000"
              height="6000"
              fill="url(#gearGridMinor)"
            />
            <rect
              x="-2000"
              y="-2000"
              width="6000"
              height="6000"
              fill="url(#gearGridMajor)"
            />

            {/* Garis tanah: terlihat jelas saat gear terangkat */}
            <line
              x1="-2000"
              y1={GROUND_Y}
              x2="4000"
              y2={GROUND_Y}
              stroke="#8fd0ff"
              strokeOpacity="0.35"
              strokeWidth="1.5"
            />

            {/* Lintasan gerak roda */}
            <path
              d={TRAVEL_ARC}
              fill="none"
              stroke="#93ccff"
              strokeOpacity="0.22"
              strokeWidth="1.5"
              strokeDasharray="6 6"
            />

            {/* ================================================
                LABEL
                Semua label ada di jalur yang tidak pernah
                dilewati bagian yang bergerak.
                Digambar lebih dulu supaya berada di belakang.
            ================================================= */}

            <g>
              {/* Airframe mount */}
              <line
                className="gear-svg-leader"
                x1="512"
                y1="110"
                x2="534"
                y2="110"
              />
              <text className="gear-svg-label" x="540" y="115">
                AIRFRAME MOUNT
              </text>

              {/* Hydraulic actuator (menempel di barrel yang berputar) */}
              <line
                className="gear-svg-leader"
                x1={hydLabel.x}
                y1={hydLabel.y}
                x2={HYDRAULIC_BASE.x + 66}
                y2={hydLabel.y}
              />
              <text
                className="gear-svg-label"
                x={HYDRAULIC_BASE.x + 72}
                y={hydLabel.y + 5}
              >
                HYD ACTUATOR
              </text>

              {/* Main pivot */}
              <line
                className="gear-svg-leader"
                x1={PIVOT.x - 38}
                y1={PIVOT.y}
                x2={PIVOT.x - 22}
                y2={PIVOT.y}
              />
              <text
                className="gear-svg-label"
                x={PIVOT.x - 44}
                y={PIVOT.y + 5}
                textAnchor="end"
              >
                MAIN PIVOT
              </text>

              {/* Ujung lintasan */}
              <text
                className="gear-svg-label gear-svg-label--dim"
                x="184"
                y={PIVOT.y + STRUT_LENGTH + 5}
                textAnchor="end"
              >
                0° DOWN
              </text>

              <text
                className="gear-svg-label gear-svg-label--dim"
                x="540"
                y={PIVOT.y + 8}
              >
                90° STOWED
              </text>

              {/* Ground */}
              <text
                className="gear-svg-label gear-svg-label--dim"
                x="672"
                y={GROUND_Y - 8}
                textAnchor="end"
              >
                GROUND LEVEL
              </text>
            </g>

            {/* ================================================
                FIXED MOUNT
            ================================================= */}

            <g>
              <rect
                x="400"
                y="103"
                width="110"
                height="14"
                rx="3"
                fill="#151a20"
                stroke="#3c4650"
                strokeWidth="1.5"
              />

              <circle
                cx={BRACE_ANCHOR.x}
                cy={BRACE_ANCHOR.y}
                r="11"
                fill="#11151b"
                stroke="#8b959f"
                strokeWidth="2"
              />

              <circle
                cx={BRACE_ANCHOR.x}
                cy={BRACE_ANCHOR.y}
                r="4"
                fill="#e6ebf0"
              />
            </g>

            {/* ================================================
                FOLDING ARM
            ================================================= */}

            <g>
              {/* Upper arm */}
              <line
                data-part="upper-arm"
                x1={BRACE_ANCHOR.x}
                y1={BRACE_ANCHOR.y}
                x2={braceKnee.x}
                y2={braceKnee.y}
                stroke="#555f69"
                strokeWidth="13"
                strokeLinecap="round"
              />

              <line
                x1={BRACE_ANCHOR.x}
                y1={BRACE_ANCHOR.y - 1}
                x2={braceKnee.x}
                y2={braceKnee.y - 1}
                stroke="#78838d"
                strokeWidth="2"
                opacity="0.65"
              />

              {/* Lower arm */}
              <line
                data-part="lower-arm"
                x1={braceKnee.x}
                y1={braceKnee.y}
                x2={strutBrace.x}
                y2={strutBrace.y}
                stroke="#555f69"
                strokeWidth="13"
                strokeLinecap="round"
              />

              <line
                x1={braceKnee.x}
                y1={braceKnee.y - 1}
                x2={strutBrace.x}
                y2={strutBrace.y - 1}
                stroke="#78838d"
                strokeWidth="2"
                opacity="0.65"
              />

              {/* Knee */}
              <circle
                data-part="knee"
                cx={braceKnee.x}
                cy={braceKnee.y}
                r="10"
                fill="#12171c"
                stroke="#53e0a1"
                strokeWidth="2.5"
              />

              <circle
                cx={braceKnee.x}
                cy={braceKnee.y}
                r="3"
                fill="#e7ebf0"
              />

              {/* Strut joint */}
              <circle
                data-part="strut-joint"
                cx={strutBrace.x}
                cy={strutBrace.y}
                r="8"
                fill="#12171c"
                stroke="#8fd0ff"
                strokeWidth="2"
              />
            </g>

            {/* ================================================
                HYDRAULIC ACTUATOR
                Eye belakang dan bracket: tetap.
                Silinder (barrel + rod): berputar di eye mengikuti knee.
            ================================================= */}

            <g>
              {/* Hose (di belakang barrel). Sisi yang aktif menyala amber */}
              <path
                d={rearHose}
                fill="none"
                stroke="#161b21"
                strokeWidth="6"
                strokeLinecap="round"
              />
              <path
                d={rearHose}
                fill="none"
                stroke={extendPortActive ? '#ffb75d' : '#46515c'}
                strokeWidth="1.6"
                strokeLinecap="round"
                opacity="0.85"
              />

              <path
                d={frontHose}
                fill="none"
                stroke="#161b21"
                strokeWidth="6"
                strokeLinecap="round"
              />
              <path
                d={frontHose}
                fill="none"
                stroke={retractPortActive ? '#ffb75d' : '#46515c'}
                strokeWidth="1.6"
                strokeLinecap="round"
                opacity="0.85"
              />

              {/* Bracket airframe */}
              <rect
                x={hx - 52}
                y={HYDRAULIC_BASE.y - 22}
                width="104"
                height="9"
                rx="2"
                fill="#151a20"
                stroke="#3c4650"
                strokeWidth="1.5"
              />
              <circle cx={hx - 40} cy={HYDRAULIC_BASE.y - 17.5} r="2" fill="#6d7883" />
              <circle cx={hx + 40} cy={HYDRAULIC_BASE.y - 17.5} r="2" fill="#6d7883" />

              {/* Silinder: berputar di eye belakang mengikuti knee */}
              <g
                data-part="actuator"
                transform={`rotate(${actuatorRotationDeg} ${hx} ${HYDRAULIC_BASE.y})`}
              >
              {/* Clevis belakang */}
              <rect
                x={hx - 7}
                y={HYDRAULIC_BASE.y - 13}
                width="14"
                height="15"
                fill="#1b2128"
                stroke="#55606a"
                strokeWidth="1.2"
              />

              {/* Eye / pin belakang */}
              <circle
                cx={hx}
                cy={HYDRAULIC_BASE.y}
                r="11"
                fill="#10141a"
                stroke="#8b959f"
                strokeWidth="2"
              />
              <circle cx={hx} cy={HYDRAULIC_BASE.y} r="4" fill="#e7ebf0" />

              {/* Barrel */}
              <rect
                x={hx - 15}
                y={barrelTop}
                width="30"
                height={BARREL_LENGTH}
                rx="4"
                fill="url(#gearMetal)"
                stroke="#697580"
                strokeWidth="1.5"
              />

              {/* Highlight memanjang */}
              <line
                x1={hx - 7}
                y1={barrelTop + 6}
                x2={hx - 7}
                y2={barrelEnd - 6}
                stroke="#a9b4be"
                strokeWidth="2"
                opacity="0.35"
              />

              {/* Cincin las */}
              <line
                x1={hx - 15}
                y1={barrelTop + 22}
                x2={hx + 15}
                y2={barrelTop + 22}
                stroke="#05080b"
                strokeWidth="2"
              />
              <line
                x1={hx - 15}
                y1={barrelEnd - 22}
                x2={hx + 15}
                y2={barrelEnd - 22}
                stroke="#05080b"
                strokeWidth="2"
              />

              {/* End cap belakang */}
              <rect
                x={hx - 17}
                y={barrelTop - 2}
                width="34"
                height="8"
                rx="2"
                fill="#1d242b"
                stroke="#697580"
                strokeWidth="1.2"
              />

              {/* Gland depan */}
              <rect
                x={hx - 17}
                y={barrelEnd - 8}
                width="34"
                height="10"
                rx="2"
                fill="#1d242b"
                stroke="#697580"
                strokeWidth="1.2"
              />

              {/* Port: belakang (extend) dan depan (retract) */}
              <rect
                x={hx + 15}
                y={barrelTop + 8}
                width="8"
                height="8"
                rx="1.5"
                fill={extendPortActive ? '#ffb75d' : '#2c343c'}
                stroke="#8b959f"
                strokeWidth="1.2"
              />
              <rect
                x={hx - 23}
                y={barrelEnd - 24}
                width="8"
                height="8"
                rx="1.5"
                fill={retractPortActive ? '#ffb75d' : '#2c343c'}
                stroke="#8b959f"
                strokeWidth="1.2"
              />

              {/* Rod chrome */}
              {rodLength > 0 && (
                <>
                  <rect
                    data-part="rod"
                    x={hx - 6}
                    y={rodStart}
                    width="12"
                    height={rodLength}
                    fill="url(#gearChrome)"
                  />

                  {/* Tanda skala pada rod: menegaskan rod yang meluncur */}
                  {Array.from({ length: 7 }, (_, i) => {
                    const y = rodEnd - 12 - i * 20
                    return y > rodStart + 4 ? (
                      <line
                        key={i}
                        x1={hx - 6}
                        y1={y}
                        x2={hx + 6}
                        y2={y}
                        stroke="#4c5661"
                        strokeWidth="1.2"
                      />
                    ) : null
                  })}
                </>
              )}

              {/* Seal / wiper di mulut gland */}
              <rect
                x={hx - 8}
                y={barrelEnd + 1}
                width="16"
                height="3"
                rx="1"
                fill="#05080b"
              />

              {/* Clevis ujung rod */}
              <rect
                x={hx - 8}
                y={rodEnd}
                width="16"
                height="12"
                rx="2"
                fill="#2a3138"
                stroke="#8b959f"
                strokeWidth="1.2"
              />

              {/* Eye ujung rod (pin ke knee) */}
              <circle
                cx={hx}
                cy={kneeLocalY}
                r="9"
                fill="#11161c"
                stroke="#8fd0ff"
                strokeWidth="2"
              />
              </g>
            </g>

            {/* ================================================
                MAIN STRUT
            ================================================= */}

            <g
              data-part="strut"
              transform={`translate(${PIVOT.x} ${PIVOT.y}) rotate(${-angleDeg})`}
            >
              <rect
                x="-16"
                y="0"
                width="32"
                height={STRUT_LENGTH}
                rx="4"
                fill="url(#gearMetal)"
                stroke="#697580"
                strokeWidth="1.5"
              />

              <line
                x1="-8"
                y1="8"
                x2="-8"
                y2={STRUT_LENGTH - 12}
                stroke="#7f8a95"
                strokeWidth="2"
                opacity="0.45"
              />

              {/* Oleo */}
              <rect
                x="-9"
                y="145"
                width="18"
                height="90"
                fill="url(#gearChrome)"
                stroke="#8b959f"
                strokeWidth="1"
              />

              {/* Torque link */}
              <polyline
                points="-12,80 -30,110 -12,140"
                fill="none"
                stroke="#89939d"
                strokeWidth="3"
              />

              <circle cx="-30" cy="110" r="4" fill="#e7ebf0" />

              {/* Pivot */}
              <circle
                cx="0"
                cy="0"
                r="17"
                fill="#242a31"
                stroke="#8fd0ff"
                strokeWidth="2"
              />

              <circle cx="0" cy="0" r="6" fill="#e7ebf0" />

              {/* Wheel */}
              <g transform={`translate(0 ${STRUT_LENGTH})`}>
                <circle
                  cx="0"
                  cy="0"
                  r="17"
                  fill="#11161b"
                  stroke="#48535e"
                  strokeWidth="3"
                />

                <rect
                  x="-42"
                  y="-55"
                  width="84"
                  height="110"
                  rx="21"
                  fill="#080b0f"
                  stroke="#3e4851"
                  strokeWidth="3"
                />

                <line
                  x1="-35"
                  y1="0"
                  x2="35"
                  y2="0"
                  stroke="#1e252c"
                  strokeWidth="3"
                />

                <rect
                  x="-24"
                  y="-36"
                  width="48"
                  height="72"
                  rx="10"
                  fill="#1c2228"
                  stroke="#7a858f"
                  strokeWidth="2"
                />

                <circle
                  cx="0"
                  cy="0"
                  r="8"
                  fill="#272e35"
                  stroke="#8fd0ff"
                  strokeWidth="1.5"
                />
              </g>
            </g>

            {/* Pivot reticle */}
            <line
              x1={PIVOT.x - 28}
              y1={PIVOT.y}
              x2={PIVOT.x + 28}
              y2={PIVOT.y}
              stroke="#8fd0ff"
              strokeOpacity="0.25"
            />

            <line
              x1={PIVOT.x}
              y1={PIVOT.y - 28}
              x2={PIVOT.x}
              y2={PIVOT.y + 28}
              stroke="#8fd0ff"
              strokeOpacity="0.25"
            />
          </svg>
        </div>

        {/* ==================================================
            POSITION BAR
        =================================================== */}

        <div className="gear-position-indicator">
          <span>STOWED</span>

          <div className="gear-position-track">
            <div
              className="gear-position-fill"
              style={{ width: `${clamp(position)}%` }}
            />
          </div>

          <span>DOWNLOCK</span>

          <strong>{position.toFixed(1)}%</strong>
        </div>
      </div>
    </section>
  )
}

export default GearVisualization