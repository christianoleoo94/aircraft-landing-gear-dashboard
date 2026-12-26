# Mobile UI Redesign — Phase 1 Completion (HP Concept A: Flight-Deck Strip)

## 1. Mobile UI Structure
The mobile interface implements **HP Concept A ("Flight-Deck Strip")** in the Industrial Engineering Style (`src/styles/tokens.css`: `#14181C` graphite background, `#1B2026` panel surface, `#2B333B` 1px borders, max `4px` radius, monospace telemetry, no gradients, glow, blur, or emoji).

Persistent shell (`100dvh` flex column):
- **Top bar (`38px`)**: Connection status dot, link status label (`link.pill`), measured RTT (`link.rtt`), active fault badge (`N FLT` when faults > 0), and controller source (`link.controller`).
- **Tab body (`flex: 1 1 auto; min-height: 0`)**: Switches cleanly between the 4 operator views while sharing the exact same `sim` (`useLandingGearSimulation` or `useRemoteGearSimulation`) and `linkStatus` state as desktop.
- **Bottom navigation (`56px + safe-area-inset-bottom`)**: 4-column tab bar (`CONTROL`, `STATUS`, `EVENTS`, `SETTINGS`).

## 2. Mobile Navigation
1. **CONTROL** *(default landing tab)*:
   - Compact Gear State & Position `%` row + `4px` position track.
   - `GearVisualization` stage (`MLG KINEMATICS // SIDE`) with inline lock lamps (`DN`, `UP`, `TR` / `UNSAFE`) derived from `getGearIndication(state)`. Desktop HUD/corner overlays are hidden on mobile so the kinematic SVG receives full width and ample height; `SENSOR ≠ ACTUAL` mismatch flag remains visible.
   - `AnnunciatorBar` rendered as a 2-column `MASTER WARNING` / `MASTER CAUTION` strip preserving flashing/lit acknowledgment behavior.
   - `ControlPanel` rendered compactly with `EXTEND`, `RETRACT`, `STOP` in one 3-column row, `EMERGENCY STOP` separated below a 1px divider, and conditional `RESET E-STOP LATCH` / `OPERATOR RESET` buttons.
   - 4-cell bottom telemetry strip (`HYD`, `FLOW`, `STROKE`, `ANGLE`).
   - Fits on a single screen (`360x800`, `390x844`, `430x932`) without vertical scrolling.
2. **STATUS**:
   - Structured key-value lists for hydraulics & kinematics (`POSITION`, `STRUT ANGLE`, `ACTUATOR STROKE`, `STROKE VELOCITY`, `HYD PRESSURE`, `HYD FLOW RATE`, `HYD PUMP / RELIEF`, `AIRSPEED (IAS)`, `CYCLE / TIME`).
   - Sensors, switches & interlock (`POSITION SENSOR`, `UP LIMIT SWITCH`, `DOWN LIMIT SWITCH`, `LIMIT SW HEALTH`, `SAFETY RELAY`, `MOTION LOCK`, `INTERLOCK STATUS`, `LOCK MECHANISM`, and `CROSSCHECK` when active).
   - Data link & connection info (`LINK STATUS`, `CONTROLLER`, `LATENCY`, `NODE / STREAM`).
   - 60-second `TelemetrySparklines` history at the bottom of the scrollable view.
3. **EVENTS**:
   - Active warnings & cautions section (shown when `alerts.length > 0`).
   - Real `events` list with timestamp, event name, color-coded status, and event details (no dummy events; displays `NO EVENTS RECORDED` when empty).
   - Filter controls (`ALL`, `COMMANDS`, `FAULTS / ALERTS`) and `CLEAR` button wired to `clearEvents`.
4. **SETTINGS**:
   - Real device, viewport dimensions, simulation mode (`LOCAL SIMULATION` vs `BACKEND (SYNCED)`), link status, controller, measured RTT, node/stream, host, and browser network status.
   - In `BACKEND` mode: displays access token status (`SAVED IN BROWSER` / `NOT SET`) and functional `FORGET SERVER ACCESS TOKEN` button (`localStorage` key `lgcs-access-token`).
   - Embedded Test Conductor (`FaultPanelDrawer` with `AirspeedControl` and all 7 `FAULT_IDS` toggles + `CLEAR ALL`), keeping fault injection and `V_LO` testing accessible without cluttering `CONTROL`.

## 3. Component & File Changes
- **`src/pages/MobileDashboard.tsx`** *(new)*: Dedicated mobile operator UI implementing the 4-tab layout, reusing `GearVisualization`, `ControlPanel`, `AnnunciatorBar`, `TelemetrySparklines`, `FaultPanelDrawer`, and `landingGearController` helpers (`getGearIndication`, `getHmiStatus`, `detectPositionDisagree`, `isOverspeed`) with zero duplicated business/safety logic.
- **`src/pages/MobileDashboard.css`** *(rewritten)*: Scoped strictly to `@media (max-width: 760px)` using `tokens.css` variables, replacing the legacy gradient/blur card layout and fixed bottom-right fault button.
- **`src/pages/Dashboard.tsx`** *(updated)*: Replaced the inline `MobileDashboardView` with `<MobileDashboard sim={sim} link={link} linkStatus={linkStatus} now={now} />` while keeping desktop routing (`DesktopDashboard`) intact.
- **`src/pages/MobileDashboard.test.tsx`** *(new)*: Unit and integration tests covering mobile navigation, `CONTROL` actions/E-STOP/reset, `STATUS` metrics/interlocks, `EVENTS` filtering/clearing, `SETTINGS` real metadata/token/fault injection, `RemoteDashboard` SSE sync, and desktop viewport isolation.
- **Unchanged**: `DesktopDashboard.tsx`, `DesktopDashboard.css`, `ControlPanel.tsx`, `GearVisualization.tsx`, `AnnunciatorBar.tsx`, `FaultPanel.tsx`, `useLandingGearSimulation.ts`, `useRemoteGearSimulation.ts`, `simulationEngine.ts`, `landingGearController.ts`, `server/index.mjs`.

## 4. Responsive Behavior
- **`<= 760px`**: `DashboardView` renders `MobileDashboard`; `.lgcs-shell` is hidden via CSS. Short/narrow viewports (`<= 375px` width or `<= 810px` height, such as `360x800`) tighten padding and button heights so `CONTROL` remains scroll-free.
- **`>= 761px`**: `DashboardView` renders `DesktopDashboard` (Desktop Concept 1); `.mobile-operator-view` is hidden via CSS.

## 5. Testing Results
- **ESLint (`npm run lint`)**: Passed (0 errors).
- **TypeScript + Vite Production Build (`npm run build`: `tsc -b && vite build`)**: Passed (`dist/index.html`, `dist/assets/index-DlKW4ZSz.css`, `dist/assets/index-BTqceKwj.js`).
- **Vitest (`npm run test`)**: Passed — 16 test files, 246/246 tests passed (including `MobileDashboard.test.tsx`, `Dashboard.test.tsx`, `useRemoteGearSimulation.test.tsx`, and `server/sync.test.ts`).
- **Headless Chrome Viewport & Interaction Checks** (`http://localhost:4173/?local=1`, 0 console errors):
  - `360 x 800`: `scrollWidth=360` (no horizontal overflow), `CONTROL` `scrollHeight=706 === clientHeight=706` (no scroll), `gear-svg` height `285px`, `E-STOP` bottom `609 <= tabbarTop 744`.
  - `390 x 844`: `scrollWidth=390` (no horizontal overflow), `CONTROL` `scrollHeight=750 === clientHeight=750` (no scroll, including when `RESET E-STOP LATCH` is visible), `gear-svg` height `283px`, `E-STOP` bottom `630 <= tabbarTop 788`.
  - `430 x 932`: `scrollWidth=430` (no horizontal overflow), `CONTROL` `scrollHeight=838 === clientHeight=838` (no scroll), `gear-svg` height `283px`, `E-STOP` bottom `630 <= tabbarTop 876`.
  - Interactive checks at `390 x 844`: `RETRACT` -> `RETRACTING` (`99.4%`), `STOP` -> `STOPPED` (`99.4%`), `EMERGENCY STOP` -> `EMERGENCY STOPPED` + `RESET E-STOP LATCH`, `STATUS` / `EVENTS` / `SETTINGS` tab switches all had zero horizontal overflow.
  - `1366 x 768`: Desktop shell visible, mobile hidden, `scrollWidth=1366`, `scrollHeight=768` (no overflow).
  - `1440 x 900`: Desktop shell visible, mobile hidden, `scrollWidth=1440`, `scrollHeight=900` (no overflow).

## 6. Known Issues / Notes
- On ultra-short mobile viewports (e.g., landscape orientation `< ~620px` height), `.m-body--control` falls back to `overflow-y: auto` so controls remain reachable rather than clipped.
- `SETTINGS` tab token status refreshes when entering `SETTINGS` or clicking `FORGET SERVER ACCESS TOKEN`; in `?local=1` mode, token controls are omitted because no server token is used.
- `server/sync.test.ts` binds a local loopback port (`127.0.0.1`), so restricted sandboxes without loopback socket permissions must run it outside the socket restriction.
