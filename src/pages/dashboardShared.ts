import type { DataLinkView } from '../domain/dataLink'
import type { GearEvent, GearState, Telemetry } from '../types/landingGear'

export type HealthTone = 'caution' | 'warning' | undefined

export type SystemHealthRowData = {
  label: string
  value: string
  tone?: HealthTone
}

export type TelemetryCellData = {
  label: string
  value: string
  unit: string
  tone?: 'blue' | 'green' | 'amber'
}

export const formatCycle = (ms: number) => `${(ms / 1000).toFixed(2)}s`

export function getToneClass(tone: DataLinkView['tone']): string {
  switch (tone) {
    case 'ok':
      return 'is-green'
    case 'warning':
      return 'is-amber'
    case 'error':
      return 'is-red'
    default:
      return 'is-blue'
  }
}

export function getEventStatusClass(status: string): string {
  if (status === 'TRIPPED' || status === 'FAILED' || status === 'ALERT') {
    return 'is-red'
  }
  if (
    status === 'REJECTED' ||
    status === 'INJECTED' ||
    status === 'LATCHED' ||
    status === 'NOT SENT'
  ) {
    return 'is-amber'
  }
  if (
    status === 'ACCEPTED' ||
    status === 'COMPLETE' ||
    status === 'ENGAGED' ||
    status === 'CLEARED' ||
    status === 'RESET'
  ) {
    return 'is-green'
  }
  return ''
}

export function isCommandEvent(event: GearEvent): boolean {
  return (
    event.event.endsWith('_CMD') ||
    event.event.endsWith('_CYCLE') ||
    event.event === 'STOP_CMD' ||
    event.event === 'EMERGENCY_STOP' ||
    event.event === 'RESET_ESTOP' ||
    event.event === 'OPERATOR_RESET'
  )
}

export function isAlertOrFaultEvent(event: GearEvent): boolean {
  return (
    event.event.startsWith('FAULT_') ||
    event.event === 'FAULTS_RESET' ||
    event.event === 'SENSOR_CROSSCHECK' ||
    event.event === 'OVERSPEED_ALERT' ||
    event.event === 'HYD_OVERPRESSURE' ||
    event.event === 'TRANSIT_TIMEOUT' ||
    event.event === 'MOTION_STALLED' ||
    event.event === 'ERROR_LATCH' ||
    event.event === 'SAFETY_INTERLOCK' ||
    event.event === 'EMERGENCY_STOP' ||
    event.status === 'REJECTED' ||
    event.status === 'FAILED' ||
    event.status === 'ALERT' ||
    event.status === 'TRIPPED'
  )
}

export function getSystemHealthRows(state: GearState): SystemHealthRowData[] {
  const f = state.faults
  return [
    {
      label: 'POS SENSOR',
      value: f.POSITION_SENSOR_FAIL ? 'SIGNAL LOST' : 'NOMINAL',
      tone: f.POSITION_SENSOR_FAIL ? 'caution' : undefined,
    },
    {
      label: 'LIMIT SW',
      value: f.LIMIT_SWITCH_FAIL ? 'NO SIGNAL' : 'NOMINAL',
      tone: f.LIMIT_SWITCH_FAIL ? 'caution' : undefined,
    },
    {
      label: 'HYDRAULICS',
      value: f.ACTUATOR_JAM
        ? 'ACTUATOR JAM'
        : f.HYD_PRESSURE_LOW
          ? 'PRESSURE LOW'
          : f.ACTUATOR_SLOW
            ? 'FLOW DEGRADED'
            : 'NOMINAL',
      tone:
        f.ACTUATOR_JAM || f.HYD_PRESSURE_LOW || f.ACTUATOR_SLOW
          ? 'caution'
          : undefined,
    },
    {
      label: 'LOCK MECH',
      value: f.DOWNLOCK_FAIL
        ? 'DOWNLOCK FAIL'
        : f.UPLOCK_FAIL
          ? 'UPLOCK FAIL'
          : 'LOCK OK',
      tone: f.DOWNLOCK_FAIL || f.UPLOCK_FAIL ? 'caution' : undefined,
    },
    {
      label: 'CONTROLLER',
      value: state.emergencyLatched
        ? 'E-STOP LATCHED'
        : state.errorLatched
          ? 'ERROR LATCHED'
          : 'INTERLOCK ON',
      tone:
        state.emergencyLatched || state.errorLatched ? 'warning' : undefined,
    },
  ]
}

export function getTelemetryCells(
  state: GearState,
  telemetry: Telemetry,
): TelemetryCellData[] {
  const f = state.faults
  return [
    {
      label: 'POSITION',
      value: telemetry.position.toFixed(1),
      unit: '%',
      tone: 'blue',
    },
    {
      label: 'STRUT ANGLE',
      value: telemetry.angleDeg.toFixed(1),
      unit: 'DEG',
    },
    {
      label: 'ACTUATOR',
      value: telemetry.actuatorStrokeMm.toFixed(1),
      unit: 'MM',
    },
    {
      label: 'HYD PRESSURE',
      value: telemetry.pressureBar.toFixed(1),
      unit: 'BAR',
      tone: f.HYD_PRESSURE_LOW || telemetry.reliefOpen ? 'amber' : 'green',
    },
    {
      label: 'FLOW RATE',
      value: telemetry.flowRateLpm.toFixed(1),
      unit: 'L/M',
    },
    {
      label: 'CYCLE TIME',
      value: formatCycle(telemetry.movementTimeMs),
      unit: '',
      tone: 'amber',
    },
  ]
}
