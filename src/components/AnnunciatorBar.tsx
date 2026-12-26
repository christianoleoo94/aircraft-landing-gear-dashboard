import { getGearIndication } from '../controllers/landingGearController'
import type { AlertLevel, GearAlert, GearState } from '../types/landingGear'

type Tone = 'green' | 'blue' | 'amber' | 'red'

type AnnunciatorBarProps = {
  state: GearState
  alerts: GearAlert[]
  unackWarning: boolean
  unackCaution: boolean
  // Dipisah per level: Master Warning hanya meng-ack WARNING, Master Caution hanya CAUTION.
  onAcknowledge: (level: AlertLevel) => void
}

function Lamp({ label, tone }: { label: string; tone?: Tone }) {
  return (
    <div className={tone ? `lamp lamp--${tone}` : 'lamp'}>
      <i />
      {label}
    </div>
  )
}

export default function AnnunciatorBar({
  state,
  alerts,
  unackWarning,
  unackCaution,
  onAcknowledge,
}: AnnunciatorBarProps) {
  const gear = getGearIndication(state)
  const f = state.faults

  const hasWarning = alerts.some((a) => a.level === 'WARNING')
  const hasCaution = alerts.some((a) => a.level === 'CAUTION')

  const masterClass = (
    kind: 'warning' | 'caution',
    unack: boolean,
    active: boolean,
  ) =>
    `master master--${kind}${unack ? ' is-flashing' : active ? ' is-lit' : ''}`

  return (
    <section className="annunciator-bar" aria-label="Annunciator panel">
      <button
        type="button"
        className={masterClass('warning', unackWarning, hasWarning)}
        onClick={() => onAcknowledge('WARNING')}
      >
        MASTER WARNING
      </button>

      <button
        type="button"
        className={masterClass('caution', unackCaution, hasCaution)}
        onClick={() => onAcknowledge('CAUTION')}
      >
        MASTER CAUTION
      </button>

      <div className="lamp-group">
        <Lamp label="DOWN & LOCKED" tone={gear.indicatedDown ? 'green' : undefined} />
        <Lamp label="UP & LOCKED" tone={gear.indicatedUp ? 'blue' : undefined} />
        <Lamp
          label={gear.inTransit ? 'IN TRANSIT' : 'UNSAFE'}
          tone={gear.inTransit ? 'amber' : gear.unsafe ? 'red' : undefined}
        />
      </div>

      <div className="lamp-group">
        <Lamp label="HYD PRESS" tone={f.HYD_PRESSURE_LOW ? 'amber' : undefined} />
        <Lamp
          label="ACTUATOR"
          tone={f.ACTUATOR_JAM || f.ACTUATOR_SLOW ? 'amber' : undefined}
        />
        <Lamp
          label="LOCK MECH"
          tone={f.DOWNLOCK_FAIL || f.UPLOCK_FAIL ? 'amber' : undefined}
        />
        <Lamp label="POS SENSOR" tone={f.POSITION_SENSOR_FAIL ? 'amber' : undefined} />
        <Lamp label="LIMIT SW" tone={f.LIMIT_SWITCH_FAIL ? 'amber' : undefined} />
        <Lamp label="E-STOP" tone={state.emergencyLatched ? 'red' : undefined} />
      </div>

      <div className="alert-list">
        {alerts.length === 0 ? (
          <span className="alert-empty">NO ACTIVE MESSAGES</span>
        ) : (
          alerts.map((alert) => (
            <span
              key={alert.id}
              className={`alert-chip alert-chip--${alert.level.toLowerCase()}`}
            >
              {alert.message}
            </span>
          ))
        )}
      </div>
    </section>
  )
}