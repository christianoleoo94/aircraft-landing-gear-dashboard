import { useEffect, useMemo, useState } from 'react'

import AnnunciatorBar from '../components/AnnunciatorBar'
import ControlPanel from '../components/ControlPanel'
import { FaultPanelDrawer } from '../components/FaultPanel'
import GearVisualization from '../components/GearVisualization'
import {
  IconControl,
  IconEvents,
  IconSettings,
  IconStatus,
} from '../components/Icons'
import TelemetrySparklines from '../components/TelemetrySparklines'

import {
  detectPositionDisagree,
  getGearIndication,
  getHmiStatus,
  isOverspeed,
} from '../controllers/landingGearController'
import type { DataLinkStatus, DataLinkView } from '../domain/dataLink'
import type { useLandingGearSimulation } from '../hooks/useLandingGearSimulation'
import { FAULT_IDS } from '../types/landingGear'

import {
  formatCycle,
  getEventStatusClass,
  getToneClass,
  isAlertOrFaultEvent,
  isCommandEvent,
} from './dashboardShared'

import './MobileDashboard.css'

export type MobileTab = 'control' | 'status' | 'events' | 'settings'
type EventFilter = 'all' | 'commands' | 'alerts'

type SimulationApi = ReturnType<typeof useLandingGearSimulation>

type MobileDashboardProps = {
  sim: SimulationApi
  link: DataLinkView
  linkStatus: DataLinkStatus
  now: Date
}

const TOKEN_STORAGE_KEY = 'lgcs-access-token'

function readSavedTokenExists(): boolean {
  try {
    return Boolean(localStorage.getItem(TOKEN_STORAGE_KEY))
  } catch {
    return false
  }
}

export default function MobileDashboard({
  sim,
  link,
  linkStatus,
  now,
}: MobileDashboardProps) {
  const [activeTab, setActiveTab] = useState<MobileTab>('control')
  const [eventFilter, setEventFilter] = useState<EventFilter>('all')
  const [hasToken, setHasToken] = useState<boolean>(readSavedTokenExists)
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 390,
    height: typeof window !== 'undefined' ? window.innerHeight : 844,
  }))

  useEffect(() => {
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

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

  const f = state.faults
  const faultCount = FAULT_IDS.filter((id) => f[id]).length
  const isMoving =
    state.status === 'EXTENDING' || state.status === 'RETRACTING'
  const isAlert = state.emergencyLatched || state.errorLatched
  const gear = getGearIndication(state)
  const hmi = getHmiStatus(state)
  const posDisagree = detectPositionDisagree(state)
  const linkToneClass = getToneClass(link.tone)

  const stateTagText = (() => {
    if (state.status === 'EXTENDED' && gear.indicatedDown) {
      return 'EXTENDED // LOCKED'
    }
    if (state.status === 'RETRACTED' && gear.indicatedUp) {
      return 'RETRACTED // LOCKED'
    }
    return state.status.replace(/_/g, ' ')
  })()

  const stateToneClass = isAlert
    ? 'is-red'
    : isMoving
      ? 'is-amber'
      : gear.unsafe
        ? 'is-red'
        : state.status === 'RETRACTED'
          ? 'is-blue'
          : 'is-green'

  const filteredEvents = useMemo(() => {
    if (eventFilter === 'commands') return events.filter(isCommandEvent)
    if (eventFilter === 'alerts') return events.filter(isAlertOrFaultEvent)
    return events
  }, [events, eventFilter])

  const handleForgetToken = () => {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY)
    } catch {
      /* ignore storage access errors */
    }
    setHasToken(false)
  }

  const deviceKind =
    typeof navigator !== 'undefined' &&
    /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
      ? 'HP / MOBILE'
      : 'MOBILE VIEWPORT'

  const topbarStatusLabel = link.pill.replace(/^●\s*/, '')

  return (
    <div className="mobile-operator-view">
      {/* ================= TOPBAR (38px) ================= */}
      <header className="m-topbar">
        <div className="m-topbar-left">
          <span className={`m-dot ${linkToneClass}`} />
          <strong>{topbarStatusLabel}</strong>
          <span className="m-dim">{link.rtt}</span>
        </div>

        <div className="m-topbar-right">
          {faultCount > 0 && (
            <span className="m-pill is-amber">
              {faultCount} FLT
            </span>
          )}
          <span>{link.controller}</span>
        </div>
      </header>

      {/* ================= TAB: CONTROL ================= */}
      {activeTab === 'control' && (
        <main className="m-body m-body--control" aria-label="Control">
          <section className="m-status-block">
            <div className="m-status-row">
              <div className="m-status-left">
                <span className="m-kicker">GEAR STATE</span>
                <span className={`m-state-tag ${stateToneClass}`}>
                  {stateTagText}
                </span>
              </div>

              <div className="m-pos-readout">
                {telemetry.position.toFixed(1)}
                <span>%</span>
              </div>
            </div>

            <div className="m-pos-track" aria-hidden="true">
              <span
                className={stateToneClass}
                style={{
                  width: `${Math.min(100, Math.max(0, telemetry.position))}%`,
                }}
              />
            </div>
          </section>

          <section className="m-gear-stage">
            <div className="m-gear-stage-head">
              <span>MLG KINEMATICS // SIDE</span>
              <div className="m-lamp-inline" aria-label="Gear lock lamps">
                <span className={`m-pill ${gear.indicatedDown ? 'is-green' : ''}`}>
                  DN
                </span>
                <span className={`m-pill ${gear.indicatedUp ? 'is-blue' : ''}`}>
                  UP
                </span>
                <span
                  className={`m-pill ${
                    gear.inTransit
                      ? 'is-amber'
                      : gear.unsafe
                        ? 'is-red'
                        : ''
                  }`}
                >
                  {gear.unsafe ? 'UNSAFE' : 'TR'}
                </span>
              </div>
            </div>

            <GearVisualization
              position={state.position}
              status={state.status}
              actuatorStrokeMm={telemetry.actuatorStrokeMm}
              sensedAngleDeg={telemetry.angleDeg}
            />
          </section>

          <AnnunciatorBar
            state={state}
            alerts={alerts}
            unackWarning={unackWarning}
            unackCaution={unackCaution}
            onAcknowledge={acknowledgeAlerts}
          />

          <ControlPanel state={state} onCommand={executeCommand} />

          <section className="m-telem-strip" aria-label="Key telemetry">
            <div className="m-telem-cell">
              <span>HYD</span>
              <strong
                className={
                  f.HYD_PRESSURE_LOW || telemetry.reliefOpen ? 'is-amber' : ''
                }
              >
                {telemetry.pressureBar.toFixed(1)}
              </strong>
            </div>
            <div className="m-telem-cell">
              <span>FLOW</span>
              <strong>{telemetry.flowRateLpm.toFixed(1)}</strong>
            </div>
            <div className="m-telem-cell">
              <span>STROKE</span>
              <strong>{telemetry.actuatorStrokeMm.toFixed(1)}</strong>
            </div>
            <div className="m-telem-cell">
              <span>ANGLE</span>
              <strong>{telemetry.angleDeg.toFixed(1)}°</strong>
            </div>
          </section>
        </main>
      )}

      {/* ================= TAB: STATUS ================= */}
      {activeTab === 'status' && (
        <main className="m-body m-body--scroll" aria-label="Status">
          <div className="m-section-head">
            <span className="m-kicker">HYDRAULICS &amp; KINEMATICS</span>
            <span className={`m-pill ${stateToneClass}`}>{stateTagText}</span>
          </div>

          <div className="m-kv-list">
            <KvRow
              label="POSITION"
              value={`${telemetry.position.toFixed(1)} %`}
            />
            <KvRow
              label="STRUT ANGLE"
              value={`${telemetry.angleDeg.toFixed(1)} DEG`}
            />
            <KvRow
              label="ACTUATOR STROKE"
              value={`${telemetry.actuatorStrokeMm.toFixed(1)} MM`}
            />
            <KvRow
              label="STROKE VELOCITY"
              value={`${telemetry.strokeVelocityMmS.toFixed(1)} MM/S`}
            />
            <KvRow
              label="HYD PRESSURE"
              value={`${telemetry.pressureBar.toFixed(1)} BAR`}
              tone={
                f.HYD_PRESSURE_LOW || telemetry.reliefOpen ? 'is-amber' : 'is-green'
              }
            />
            <KvRow
              label="HYD FLOW RATE"
              value={`${telemetry.flowRateLpm.toFixed(1)} L/M`}
            />
            <KvRow
              label="HYD PUMP / RELIEF"
              value={`${telemetry.pumpOn ? 'PUMP ON' : 'STANDBY'} // ${
                telemetry.reliefOpen ? 'RELIEF OPEN' : 'CLOSED'
              }`}
              tone={telemetry.reliefOpen ? 'is-amber' : undefined}
            />
            <KvRow
              label="AIRSPEED (IAS)"
              value={`${state.airspeedKt} KT`}
              tone={isOverspeed(state) ? 'is-amber' : undefined}
            />
            <KvRow
              label="CYCLE / TIME"
              value={`#${state.cycleCount.toString().padStart(3, '0')} // ${formatCycle(telemetry.movementTimeMs)}`}
            />
          </div>

          <div className="m-section-head">
            <span className="m-kicker">SENSORS, SWITCHES &amp; INTERLOCK</span>
            <span className={`m-pill ${faultCount > 0 ? 'is-amber' : 'is-green'}`}>
              {faultCount} FAULT{faultCount === 1 ? '' : 'S'}
            </span>
          </div>

          <div className="m-kv-list">
            <KvRow
              label="POSITION SENSOR"
              value={f.POSITION_SENSOR_FAIL ? 'SIGNAL LOST' : 'NOMINAL'}
              tone={f.POSITION_SENSOR_FAIL ? 'is-amber' : 'is-green'}
            />
            <KvRow
              label="UP LIMIT SWITCH"
              value={telemetry.upLimitActive ? 'ACTIVE' : 'INACTIVE'}
              tone={telemetry.upLimitActive ? 'is-green' : 'is-dim'}
            />
            <KvRow
              label="DOWN LIMIT SWITCH"
              value={telemetry.downLimitActive ? 'ACTIVE' : 'INACTIVE'}
              tone={telemetry.downLimitActive ? 'is-green' : 'is-dim'}
            />
            <KvRow
              label="LIMIT SW HEALTH"
              value={f.LIMIT_SWITCH_FAIL ? 'NO SIGNAL' : 'NOMINAL'}
              tone={f.LIMIT_SWITCH_FAIL ? 'is-amber' : 'is-green'}
            />
            <KvRow
              label="SAFETY RELAY"
              value={!state.emergencyLatched ? 'ACTIVE' : 'TRIPPED'}
              tone={!state.emergencyLatched ? 'is-green' : 'is-red'}
            />
            <KvRow
              label="MOTION LOCK"
              value={isMoving ? 'ACTIVE' : 'CLEAR'}
              tone={isMoving ? 'is-amber' : undefined}
            />
            <KvRow
              label="INTERLOCK STATUS"
              value={`${hmi.headline} (${hmi.commandLabel})`}
              tone={hmi.tone === 'error' ? 'is-red' : 'is-green'}
            />
            <KvRow
              label="LOCK MECHANISM"
              value={
                f.DOWNLOCK_FAIL
                  ? 'DOWNLOCK FAIL'
                  : f.UPLOCK_FAIL
                    ? 'UPLOCK FAIL'
                    : 'LOCK OK'
              }
              tone={f.DOWNLOCK_FAIL || f.UPLOCK_FAIL ? 'is-amber' : 'is-green'}
            />
            {posDisagree && (
              <KvRow
                label="CROSSCHECK"
                value={posDisagree}
                tone="is-red"
              />
            )}
          </div>

          <div className="m-section-head">
            <span className="m-kicker">DATA LINK &amp; CONNECTION</span>
            <span className={`m-pill ${linkToneClass}`}>{linkStatus.state}</span>
          </div>

          <div className="m-kv-list">
            <KvRow label="LINK STATUS" value={link.status} tone={linkToneClass} />
            <KvRow label="CONTROLLER" value={link.controller} />
            <KvRow label="LATENCY" value={link.rtt} />
            <KvRow label="NODE / STREAM" value={`${link.node} // ${link.stream}`} />
          </div>

          <TelemetrySparklines history={history} />
        </main>
      )}

      {/* ================= TAB: EVENTS ================= */}
      {activeTab === 'events' && (
        <main className="m-body m-body--scroll" aria-label="Events">
          {alerts.length > 0 && (
            <section className="m-alert-box" aria-label="Active alerts">
              <div className="m-section-head">
                <span className="m-kicker">ACTIVE WARNINGS &amp; CAUTIONS ({alerts.length})</span>
              </div>
              <div className="m-kv-list">
                {alerts.map((alert) => (
                  <div key={alert.id} className="m-kv-row">
                    <span
                      className={`m-pill ${
                        alert.level === 'WARNING' ? 'is-red' : 'is-amber'
                      }`}
                    >
                      {alert.level}
                    </span>
                    <strong className="m-mono">{alert.message}</strong>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="m-events-bar">
            <span className="m-kicker">
              AVIONICS EVENT LOG ({filteredEvents.length}
              {eventFilter !== 'all' ? `/${events.length}` : ''})
            </span>

            <button
              type="button"
              className="m-mini-btn"
              onClick={clearEvents}
              disabled={events.length === 0}
            >
              CLEAR
            </button>
          </div>

          <div className="m-filter-row" role="group" aria-label="Filter events">
            <button
              type="button"
              className={`m-filter-btn ${eventFilter === 'all' ? 'is-active' : ''}`}
              onClick={() => setEventFilter('all')}
            >
              ALL ({events.length})
            </button>
            <button
              type="button"
              className={`m-filter-btn ${eventFilter === 'commands' ? 'is-active' : ''}`}
              onClick={() => setEventFilter('commands')}
            >
              COMMANDS
            </button>
            <button
              type="button"
              className={`m-filter-btn ${eventFilter === 'alerts' ? 'is-active' : ''}`}
              onClick={() => setEventFilter('alerts')}
            >
              FAULTS / ALERTS
            </button>
          </div>

          <div className="m-kv-list">
            {filteredEvents.length === 0 ? (
              <div className="m-empty">NO EVENTS RECORDED</div>
            ) : (
              filteredEvents.slice(0, 100).map((event) => (
                <article key={event.id} className="m-event-row">
                  <div className="m-event-top">
                    <time>{new Date(event.timestamp).toLocaleTimeString()}</time>
                    <strong className="m-event-name">{event.event}</strong>
                    <span className={`m-event-status ${getEventStatusClass(event.status)}`}>
                      {event.status}
                    </span>
                  </div>
                  <p className="m-event-detail">{event.details}</p>
                </article>
              ))
            )}
          </div>
        </main>
      )}

      {/* ================= TAB: SETTINGS ================= */}
      {activeTab === 'settings' && (
        <main className="m-body m-body--scroll" aria-label="Settings">
          <div className="m-section-head">
            <span className="m-kicker">DEVICE &amp; CONNECTION</span>
            <span className="m-dim m-mono">{now.toLocaleTimeString()}</span>
          </div>

          <div className="m-kv-list">
            <KvRow label="DEVICE" value={deviceKind} />
            <KvRow
              label="VIEWPORT"
              value={`${viewport.width} x ${viewport.height} PX`}
            />
            <KvRow
              label="SIMULATION MODE"
              value={
                linkStatus.mode === 'BACKEND'
                  ? 'BACKEND (SYNCED)'
                  : 'LOCAL SIMULATION'
              }
              tone={linkStatus.mode === 'BACKEND' ? 'is-green' : 'is-blue'}
            />
            <KvRow label="LINK STATUS" value={link.status} tone={linkToneClass} />
            <KvRow label="CONTROLLER" value={link.controller} />
            <KvRow label="RTT MEASURED" value={link.rtt} title={link.rttTitle} />
            <KvRow label="NODE / STREAM" value={`${link.node} // ${link.stream}`} />
            <KvRow
              label="HOST"
              value={
                typeof window !== 'undefined' && window.location.host
                  ? window.location.host
                  : 'N/A'
              }
            />
            <KvRow
              label="BROWSER NETWORK"
              value={
                typeof navigator !== 'undefined'
                  ? navigator.onLine
                    ? 'ONLINE'
                    : 'OFFLINE'
                  : 'N/A'
              }
            />
            {linkStatus.mode === 'BACKEND' && (
              <KvRow
                label="ACCESS TOKEN"
                value={hasToken ? 'SAVED IN BROWSER' : 'NOT SET'}
                tone={hasToken ? 'is-green' : 'is-amber'}
              />
            )}
          </div>

          {linkStatus.mode === 'BACKEND' && (
            <button
              type="button"
              className="m-action-btn is-danger"
              disabled={!hasToken}
              onClick={handleForgetToken}
            >
              {hasToken ? 'FORGET SERVER ACCESS TOKEN' : 'NO SERVER TOKEN SAVED'}
            </button>
          )}

          <div className="m-section-head">
            <span className="m-kicker">TEST CONDUCTOR // FAULT INJECTION</span>
            <span className={`m-pill ${faultCount > 0 ? 'is-amber' : 'is-green'}`}>
              {faultCount} ACTIVE
            </span>
          </div>

          <div className="m-conductor-wrap">
            <FaultPanelDrawer
              faults={state.faults}
              onInject={injectFault}
              onClear={clearFault}
              onClearAll={clearAllFaults}
              airspeedKt={state.airspeedKt}
              onAirspeedChange={setAirspeed}
            />
          </div>
        </main>
      )}

      {/* ================= BOTTOM NAVIGATION (56px) ================= */}
      <nav className="m-tabbar" aria-label="Mobile navigation">
        <button
          type="button"
          className={`m-tab ${activeTab === 'control' ? 'is-active' : ''}`}
          aria-current={activeTab === 'control' ? 'page' : undefined}
          onClick={() => setActiveTab('control')}
        >
          <IconControl size={16} />
          <span>CONTROL</span>
        </button>

        <button
          type="button"
          className={`m-tab ${activeTab === 'status' ? 'is-active' : ''}`}
          aria-current={activeTab === 'status' ? 'page' : undefined}
          onClick={() => setActiveTab('status')}
        >
          <IconStatus size={16} />
          <span>STATUS</span>
        </button>

        <button
          type="button"
          className={`m-tab ${activeTab === 'events' ? 'is-active' : ''}`}
          aria-current={activeTab === 'events' ? 'page' : undefined}
          onClick={() => setActiveTab('events')}
        >
          <IconEvents size={16} />
          <span>EVENTS</span>
          {alerts.length > 0 && (
            <b className="m-tab-badge is-red">{alerts.length}</b>
          )}
        </button>

        <button
          type="button"
          className={`m-tab ${activeTab === 'settings' ? 'is-active' : ''}`}
          aria-current={activeTab === 'settings' ? 'page' : undefined}
          onClick={() => {
            setHasToken(readSavedTokenExists())
            setActiveTab('settings')
          }}
        >
          <IconSettings size={16} />
          <span>SETTINGS</span>
          {faultCount > 0 && (
            <b className="m-tab-badge is-amber">{faultCount}</b>
          )}
        </button>
      </nav>
    </div>
  )
}

function KvRow({
  label,
  value,
  tone,
  title,
}: {
  label: string
  value: string
  tone?: string
  title?: string
}) {
  return (
    <div className="m-kv-row" title={title}>
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
    </div>
  )
}
