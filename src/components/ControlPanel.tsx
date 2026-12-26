import {
  COMMAND_BLOCKER_TAG,
  getCommandAvailability,
  getHmiStatus,
  isWarningBlocker,
} from '../controllers/landingGearController'

import type {
  GearCommand,
  GearState,
} from '../types/landingGear'

import {
  IconEstop,
  IconExtend,
  IconRetract,
  IconStop,
} from './Icons'
import './HmiSafety.css'

type ControlPanelProps = {
  state: GearState
  onCommand: (
    command: GearCommand,
  ) => void
}

export default function ControlPanel({
  state,
  onCommand,
}: ControlPanelProps) {
  const isMoving =
    state.status === 'EXTENDING' ||
    state.status === 'RETRACTING'

  const isEStopped =
    state.status === 'EMERGENCY_STOPPED'

  // Sumber kebenaran yang SAMA dengan hook simulasi (lihat controller),
  // sehingga tombol dan label HMI tidak bisa berbeda dari keputusan interlock.
  const extend = getCommandAvailability(state, 'EXTEND')
  const retract = getCommandAvailability(state, 'RETRACT')
  const operatorReset = getCommandAvailability(state, 'OPERATOR_RESET')
  const hmi = getHmiStatus(state)

  // Penghalang struktural (E-STOP, bergerak, sudah di ujung): tombol
  // dinonaktifkan. Penghalang fault/interlock (jam, tekanan rendah,
  // overspeed, error latched): tombol tetap bisa ditekan supaya penolakan
  // tercatat REJECTED di event log, tetapi menampilkan indikasi warning.
  const extendWarn = isWarningBlocker(extend.blockedBy)
  const retractWarn = isWarningBlocker(retract.blockedBy)

  const extendDisabled = !extend.allowed && !extendWarn
  const retractDisabled = !retract.allowed && !retractWarn

  const stopDisabled =
    !isMoving

  // Operator Reset hanya muncul saat ada latch ERROR (dan E-STOP sudah lepas).
  const showOperatorReset = state.errorLatched && !isEStopped

  return (
    <section className="control-panel">
      {/* HEADER */}
      <div className="control-panel__header">
        <div>
          <span className="gear-label">
            ACTUATION CONTROL
          </span>

          <h2>
            LANDING GEAR
          </h2>
        </div>

        <span
          className={
            hmi.tone === 'error'
              ? 'control-panel__status control-panel__status--error'
              : 'control-panel__status'
          }
        >
          {hmi.headline}
        </span>
      </div>

      {/* COMMAND BUTTONS */}
      <div className="control-panel__buttons">
        {/* EXTEND */}
        <button
          type="button"
          className={extendWarn ? 'is-warning' : undefined}
          disabled={extendDisabled}
          title={extend.reason ?? undefined}
          onClick={() =>
            onCommand('EXTEND')
          }
        >
          <span className="control-icon">
            <IconExtend size={18} />
          </span>

          <strong>
            EXTEND
          </strong>

          <small>
            {extendWarn && extend.blockedBy
              ? COMMAND_BLOCKER_TAG[extend.blockedBy]
              : 'WHEEL DOWN'}
          </small>
        </button>

        {/* RETRACT */}
        <button
          type="button"
          className={retractWarn ? 'is-warning' : undefined}
          disabled={retractDisabled}
          title={retract.reason ?? undefined}
          onClick={() =>
            onCommand('RETRACT')
          }
        >
          <span className="control-icon">
            <IconRetract size={18} />
          </span>

          <strong>
            RETRACT
          </strong>

          <small>
            {retractWarn && retract.blockedBy
              ? COMMAND_BLOCKER_TAG[retract.blockedBy]
              : 'WHEEL UP / RIGHT'}
          </small>
        </button>

        {/* STOP */}
        <button
          type="button"
          className="control-panel__stop"
          disabled={stopDisabled}
          onClick={() =>
            onCommand('STOP')
          }
        >
          <span className="control-icon">
            <IconStop size={16} />
          </span>

          <strong>
            STOP
          </strong>

          <small>
            HOLD POSITION
          </small>
        </button>
      </div>

      {/* EMERGENCY STOP */}
      <button
        type="button"
        className="control-panel__estop"
        disabled={isEStopped}
        onClick={() =>
          onCommand(
            'EMERGENCY_STOP',
          )
        }
      >
        <span className="control-icon">
          <IconEstop size={18} />
        </span>

        <strong>
          EMERGENCY STOP
        </strong>

        <small>
          SAFETY INTERLOCK
        </small>
      </button>

      {/* RESET E-STOP */}
      {isEStopped && (
        <button
          type="button"
          className="control-panel__reset"
          onClick={() =>
            onCommand(
              'RESET_ESTOP',
            )
          }
        >
          RESET E-STOP LATCH
        </button>
      )}

      {/* OPERATOR RESET (melepas latch ERROR) */}
      {showOperatorReset && (
        <button
          type="button"
          className="control-panel__reset control-panel__reset--fault"
          title={operatorReset.reason ?? undefined}
          onClick={() =>
            onCommand(
              'OPERATOR_RESET',
            )
          }
        >
          {operatorReset.allowed
            ? 'OPERATOR RESET // CLEAR ERROR LATCH'
            : 'OPERATOR RESET // ACTUATOR JAM ACTIVE'}
        </button>
      )}

      {/* INTERLOCK INFORMATION */}
      <div className="control-panel__interlock">
        <div>
          <span>
            MOTION
          </span>

          <strong>
            {isMoving
              ? 'ACTIVE'
              : 'STATIONARY'}
          </strong>
        </div>

        <div>
          <span>
            POSITION
          </span>

          <strong>
            {state.position.toFixed(1)}%
          </strong>
        </div>

        <div>
          <span>
            COMMAND
          </span>

          <strong
            className={
              hmi.tone === 'error'
                ? 'is-locked'
                : undefined
            }
          >
            {hmi.commandLabel}
          </strong>
        </div>
      </div>
    </section>
  )
}
