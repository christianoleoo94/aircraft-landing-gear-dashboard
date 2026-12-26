import { useState } from 'react'

import AnnunciatorBar from '../components/AnnunciatorBar'
import ControlPanel from '../components/ControlPanel'
import { FaultPanelDrawer, FaultPanelToggle } from '../components/FaultPanel'
import GearVisualization from '../components/GearVisualization'
import { IconChevron } from '../components/Icons'
import TelemetrySparklines from '../components/TelemetrySparklines'

import { isOverspeed } from '../controllers/landingGearController'
import type { DataLinkView } from '../domain/dataLink'
import type { useLandingGearSimulation } from '../hooks/useLandingGearSimulation'
import {
  FAULT_IDS,
  FULL_EXTEND_DURATION_MS,
  FULL_RETRACT_DURATION_MS,
} from '../types/landingGear'

import {
  getSystemHealthRows,
  getTelemetryCells,
  type HealthTone,
} from './dashboardShared'

import './DesktopDashboard.css'

export type SimulationApi = ReturnType<typeof useLandingGearSimulation>

const formatFixed = (ms: number) =>
  `${(ms / 1000).toFixed(2).padStart(5, '0')}s`

type DesktopDashboardProps = {
  sim: SimulationApi
  link: DataLinkView
  now: Date
}

export default function DesktopDashboard({
  sim,
  link,
  now,
}: DesktopDashboardProps) {
  const {
    state,
    telemetry,
    events,
    executeCommand,
    clearEvents,
    alerts,
    unackWarning,
    unackCaution,
    acknowledgeAlerts,
    injectFault,
    clearFault,
    clearAllFaults,
    setAirspeed,
    history,
  } = sim

  const [conductorOpen, setConductorOpen] = useState(false)
  const [eventsCollapsed, setEventsCollapsed] = useState(false)

  const f = state.faults
  const faultCount = FAULT_IDS.filter((id) => f[id]).length
  const isMoving =
    state.status === 'EXTENDING' || state.status === 'RETRACTING'

  return (
    <div className="lgcs-shell">
      <div className="lgcs-main">
        {/* ================= SLIM 1-LINE HEADER ================= */}
        <header className="lgcs-topbar">
          <div className="topbar-title-row">
            <h1>LANDING GEAR CONTROL SYSTEM</h1>
            <span className={`status-pill status-pill--${link.tone}`}>
              {link.pill}
            </span>
          </div>

          <div className="topbar-right">
            <div className="topbar-status">
              <span className={`online-dot online-dot--${link.tone}`} />
              {link.status}
            </div>

            <div className="topbar-status">{link.controller}</div>

            <div className="topbar-rtt" title={link.rttTitle}>
              {link.rtt}
            </div>

            <div className="topbar-clock">
              <span>LOC</span>
              <strong>{now.toLocaleTimeString()}</strong>
            </div>

            <FaultPanelToggle
              activeCount={faultCount}
              open={conductorOpen}
              onToggle={() => setConductorOpen((open) => !open)}
            />
          </div>
        </header>

        {/* ================= WORKSTATION CONTENT ================= */}
        <main className="lgcs-content">
          {/* ---------- RUNTIME STRIP (DATA NYATA) ---------- */}
          <section className="runtime-strip" aria-label="Simulation runtime">
            <RuntimeItem
              label="CYCLE TOTAL"
              value={`#${state.cycleCount.toString().padStart(3, '0')}`}
              green
            />

            <RuntimeItem
              label="IAS"
              value={`${state.airspeedKt} KT`}
              warning={isOverspeed(state)}
            />

            <RuntimeItem
              label="T-EXT"
              value={formatFixed(FULL_EXTEND_DURATION_MS)}
            />

            <RuntimeItem
              label="T-RET"
              value={formatFixed(FULL_RETRACT_DURATION_MS)}
            />

            <RuntimeItem
              label="MODE"
              value={state.emergencyLatched ? 'E-STOP' : link.modeLabel}
              warning={state.emergencyLatched}
            />

            <div className={`runtime-live runtime-live--${link.tone}`}>
              <span className={`live-dot live-dot--${link.tone}`} />
              {link.runtime}
            </div>
          </section>

          {/* ---------- ANNUNCIATOR BAR ---------- */}
          <AnnunciatorBar
            state={state}
            alerts={alerts}
            unackWarning={unackWarning}
            unackCaution={unackCaution}
            onAcknowledge={acknowledgeAlerts}
          />

          {/* ---------- WORKSTATION GRID ---------- */}
          <section
            className={
              conductorOpen ? 'desktop-grid has-conductor' : 'desktop-grid'
            }
          >
            {/* LEFT COLUMN: GEAR KINEMATICS + COMPACT HEALTH/SENSORS */}
            <div className="desktop-col desktop-col--left">
              <section className="panel panel-gear">
                <div className="panel-heading compact">
                  <div className="heading-title">
                    <span className="panel-kicker">VIEW / 01</span>
                    <h2>MLG KINEMATICS</h2>
                  </div>

                  <div className="heading-meta">
                    <span>SIDE ORTHO</span>
                    <span>SCALE 1:10</span>
                  </div>
                </div>

                <GearVisualization
                  position={state.position}
                  status={state.status}
                  actuatorStrokeMm={telemetry.actuatorStrokeMm}
                  sensedAngleDeg={telemetry.angleDeg}
                />
              </section>

              <section className="panel health-panel">
                <div className="panel-heading compact">
                  <div className="heading-title">
                    <span className="panel-kicker">DIAGNOSTICS</span>
                    <h2>SYSTEM HEALTH &amp; SENSORS</h2>
                  </div>

                  <span
                    className={
                      state.emergencyLatched
                        ? 'health-count error'
                        : faultCount > 0
                          ? 'health-count warn'
                          : 'health-count'
                    }
                  >
                    {state.emergencyLatched
                      ? 'E-STOP'
                      : `${faultCount} FAULT${faultCount === 1 ? '' : 'S'}`}
                  </span>
                </div>

                <div className="health-table-grid">
                  <table className="health-table">
                    <tbody>
                      {getSystemHealthRows(state).map((row) => (
                        <HealthTableRow
                          key={row.label}
                          label={row.label}
                          value={row.value}
                          tone={row.tone}
                        />
                      ))}
                    </tbody>
                  </table>

                  <table className="health-table">
                    <tbody>
                      <SensorTableRow
                        label="UP LIMIT"
                        active={telemetry.upLimitActive}
                      />
                      <SensorTableRow
                        label="DOWN LIMIT"
                        active={telemetry.downLimitActive}
                      />
                      <SensorTableRow
                        label="SAFETY RELAY"
                        active={!state.emergencyLatched}
                      />
                      <SensorTableRow
                        label="MOTION LOCK"
                        active={isMoving}
                        activeText="ACTIVE"
                        inactiveText="CLEAR"
                      />
                      <HealthTableRow
                        label="SOURCE"
                        value={link.controller.replace('CTRL: ', '')}
                      />
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            {/* RIGHT COLUMN: CONTROL + GROUPED TELEMETRY + COLLAPSIBLE LOG */}
            <div className="desktop-col desktop-col--right">
              <ControlPanel state={state} onCommand={executeCommand} />

              <section className="panel telemetry-panel">
                <div className="panel-heading compact">
                  <div className="heading-title">
                    <span className="panel-kicker">{link.stream}</span>
                    <h2>LIVE TELEMETRY</h2>
                  </div>

                  <span className="panel-node">{link.node}</span>
                </div>

                <div className="telemetry-matrix">
                  {getTelemetryCells(state, telemetry).map((cell) => (
                    <TelemetryCell
                      key={cell.label}
                      label={cell.label}
                      value={cell.value}
                      unit={cell.unit}
                      tone={cell.tone}
                    />
                  ))}
                </div>

                <TelemetrySparklines history={history} />
              </section>

              <section
                className={
                  eventsCollapsed
                    ? 'panel event-panel is-collapsed'
                    : 'panel event-panel'
                }
              >
                <div className="panel-heading compact">
                  <div className="heading-title">
                    <span className="panel-kicker">DIAGNOSTIC STREAM</span>
                    <h2>EVENT CONSOLE ({events.length})</h2>
                  </div>

                  <div className="event-actions">
                    <button
                      className="console-clear"
                      type="button"
                      onClick={clearEvents}
                    >
                      CLEAR
                    </button>

                    <button
                      className="console-clear console-collapse"
                      type="button"
                      aria-expanded={!eventsCollapsed}
                      onClick={() => setEventsCollapsed((c) => !c)}
                    >
                      <IconChevron size={13} collapsed={eventsCollapsed} />
                      <span>{eventsCollapsed ? 'BUKA' : 'CIUTKAN'}</span>
                    </button>
                  </div>
                </div>

                {!eventsCollapsed && (
                  <>
                    <div className="event-header">
                      <span>TIME</span>
                      <span>EVENT</span>
                      <span>STATUS</span>
                      <span>DETAIL</span>
                    </div>

                    <div className="event-list">
                      {events.length === 0 ? (
                        <div className="event-empty">NO EVENTS RECORDED</div>
                      ) : (
                        events.slice(0, 20).map((event) => (
                          <div className="event-row" key={event.id}>
                            <span>
                              {new Date(event.timestamp).toLocaleTimeString()}
                            </span>

                            <span className="event-name">{event.event}</span>

                            <span
                              className={
                                event.status === 'REJECTED' ||
                                event.status === 'INJECTED' ||
                                event.status === 'LATCHED'
                                  ? 'event-status warning'
                                  : event.status === 'TRIPPED' ||
                                      event.status === 'FAILED' ||
                                      event.status === 'ALERT'
                                    ? 'event-status error'
                                    : 'event-status'
                              }
                            >
                              {event.status}
                            </span>

                            <span>{event.details}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </>
                )}
              </section>
            </div>

            {/* DOCKED TEST CONDUCTOR DRAWER */}
            {conductorOpen && (
              <div className="desktop-col desktop-col--conductor">
                <FaultPanelDrawer
                  faults={state.faults}
                  onInject={injectFault}
                  onClear={clearFault}
                  onClearAll={clearAllFaults}
                  airspeedKt={state.airspeedKt}
                  onAirspeedChange={setAirspeed}
                  onClose={() => setConductorOpen(false)}
                />
              </div>
            )}
          </section>
        </main>
      </div>
    </div>
  )
}

function RuntimeItem({
  label,
  value,
  green = false,
  warning = false,
}: {
  label: string
  value: string
  green?: boolean
  warning?: boolean
}) {
  return (
    <div className="runtime-item">
      <span>{label}</span>
      <strong
        className={[green ? 'green' : '', warning ? 'warning' : '']
          .filter(Boolean)
          .join(' ')}
      >
        {value}
      </strong>
    </div>
  )
}

function TelemetryCell({
  label,
  value,
  unit,
  tone,
}: {
  label: string
  value: string
  unit: string
  tone?: 'blue' | 'green' | 'amber'
}) {
  return (
    <div className="telemetry-cell">
      <span>{label}</span>
      <div>
        <strong className={tone ? `tone-${tone}` : undefined}>{value}</strong>
        {unit && <small>{unit}</small>}
      </div>
    </div>
  )
}

function HealthTableRow({
  label,
  value,
  tone,
}: {
  label: string
  value: string
  tone?: HealthTone
}) {
  return (
    <tr className={tone ? `health-tr health-tr--${tone}` : 'health-tr'}>
      <th>
        <span className="health-led" />
        {label}
      </th>
      <td>{value}</td>
    </tr>
  )
}

function SensorTableRow({
  label,
  active,
  activeText = 'ACTIVE',
  inactiveText = 'INACTIVE',
}: {
  label: string
  active: boolean
  activeText?: string
  inactiveText?: string
}) {
  return (
    <tr className={active ? 'health-tr is-active' : 'health-tr'}>
      <th>
        <span className="health-led" />
        {label}
      </th>
      <td>{active ? activeText : inactiveText}</td>
    </tr>
  )
}
