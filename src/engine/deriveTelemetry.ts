import { angleFromStroke } from '../domain/kinematics'
import type { HydraulicState } from '../domain/hydraulics'
import { MAX_ACTUATOR_STROKE_MM } from '../types/landingGear'
import type { GearState, Telemetry } from '../types/landingGear'

/*
 * Telemetri turunan (fungsi murni): dihitung dari state gear + state
 * hidrolik. Dipakai di sisi klien setelah menerima snapshot dari server.
 */
export function deriveTelemetry(
  state: GearState,
  hydraulics: HydraulicState,
): Telemetry {
  const f = state.faults
  const progress = state.position / 100

  // Sensor posisi open circuit: pembacaan jadi 0.
  const reading = f.POSITION_SENSOR_FAIL ? 0 : progress

  return {
    position: reading * 100,
    // Sudut dari solver kinematik (non-linear terhadap stroke), dihitung
    // dari stroke yang DIBACA sensor.
    angleDeg: angleFromStroke(reading * MAX_ACTUATOR_STROKE_MM),
    actuatorStrokeMm: reading * MAX_ACTUATOR_STROKE_MM,
    pressureBar: hydraulics.pressureBar,
    flowRateLpm: hydraulics.flowRateLpm,
    strokeVelocityMmS: hydraulics.strokeVelocityMmS,
    pumpOn: hydraulics.pumpOn,
    reliefOpen: hydraulics.reliefOpen,
    upLimitActive: !f.LIMIT_SWITCH_FAIL && state.position <= 0.001,
    downLimitActive: !f.LIMIT_SWITCH_FAIL && state.position >= 99.999,
    movementTimeMs: state.movementElapsedMs,
  }
}
