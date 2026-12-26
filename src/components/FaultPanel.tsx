import { useState } from 'react'

import AirspeedControl from './AirspeedControl'
import { IconAlert } from './Icons'

import { FAULT_IDS, FAULT_INFO } from '../types/landingGear'
import type { FaultId, FaultState } from '../types/landingGear'

export type FaultPanelProps = {
  faults: FaultState
  onInject: (fault: FaultId) => void
  onClear: (fault: FaultId) => void
  onClearAll: () => void

  // Opsional: jika diisi, panel menampilkan kontrol airspeed (V_LO interlock).
  airspeedKt?: number
  onAirspeedChange?: (airspeedKt: number) => void
}

type FaultPanelToggleProps = {
  activeCount: number
  open: boolean
  onToggle: () => void
  className?: string
}

export function FaultPanelToggle({
  activeCount,
  open,
  onToggle,
  className,
}: FaultPanelToggleProps) {
  const classes = [
    'fault-toggle',
    activeCount > 0 ? 'has-faults' : '',
    open ? 'is-open' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <button
      type="button"
      className={classes}
      aria-expanded={open}
      onClick={onToggle}
    >
      <IconAlert size={14} />
      <span>FAULT INJECTION</span>
      {activeCount > 0 && <b>{activeCount}</b>}
    </button>
  )
}

export function FaultPanelDrawer({
  faults,
  onInject,
  onClear,
  onClearAll,
  airspeedKt,
  onAirspeedChange,
  onClose,
}: FaultPanelProps & { onClose?: () => void }) {
  const activeCount = FAULT_IDS.filter((id) => faults[id]).length

  return (
    <aside className="fault-panel" aria-label="Fault injection">
      <div className="fault-panel__header">
        <div>
          <span className="panel-kicker">TEST CONDUCTOR</span>
          <h2>FAULT INJECTION</h2>
        </div>

        <div className="fault-panel__actions">
          <button
            type="button"
            className="console-clear"
            onClick={onClearAll}
            disabled={activeCount === 0}
          >
            CLEAR ALL
          </button>

          {onClose && (
            <button
              type="button"
              className="console-clear"
              onClick={onClose}
            >
              CLOSE
            </button>
          )}
        </div>
      </div>

      {airspeedKt !== undefined && onAirspeedChange && (
        <AirspeedControl
          airspeedKt={airspeedKt}
          onChange={onAirspeedChange}
        />
      )}

      <div className="fault-list">
        {FAULT_IDS.map((id) => {
          const active = faults[id]

          return (
            <div
              key={id}
              className={active ? 'fault-row is-active' : 'fault-row'}
            >
              <div>
                <strong>{FAULT_INFO[id].label}</strong>
                <small>{FAULT_INFO[id].detail}</small>
              </div>

              <button
                type="button"
                onClick={() => (active ? onClear(id) : onInject(id))}
              >
                {active ? 'CLEAR' : 'INJECT'}
              </button>
            </div>
          )
        })}
      </div>
    </aside>
  )
}

export default function FaultPanel(props: FaultPanelProps) {
  const [open, setOpen] = useState(false)
  const activeCount = FAULT_IDS.filter((id) => props.faults[id]).length

  return (
    <>
      <FaultPanelToggle
        activeCount={activeCount}
        open={open}
        onToggle={() => setOpen((value) => !value)}
      />

      {open && <FaultPanelDrawer {...props} />}
    </>
  )
}
