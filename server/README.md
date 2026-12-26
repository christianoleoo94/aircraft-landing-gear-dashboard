# LGCS Edge Coordination Server (foundation)

This server is the first independent-control foundation. It provides local-network health checks, device presence, a single-device control lease, and a safe command boundary.

**Important:** the physical controller is not identified yet. The adapter is intentionally `none`, and `/api/commands` always refuses actuation with `HARDWARE_ADAPTER_NOT_CONFIGURED`. This server does not drive an actuator or replace hardware interlocks, emergency-stop circuits, watchdogs, or limit protections.

## Requirements

- Node.js 20.6+ (Node 22 LTS recommended)
- A dedicated local Wi-Fi router/access point
- Laptop and phone connected to the same LAN

## Synced mode: laptop and phone show the same gear

The server owns the simulation (`src/engine/`). Every dashboard (laptop, phone)
only displays the server's state and sends commands to it, so pressing EXTEND
on the phone moves the gear on the laptop too.

Install once (the server now runs TypeScript through `tsx`):

```text
npm install
```

Terminal 1 (Command Prompt on Windows):

```text
set LGCS_ACCESS_TOKEN=choose-a-token
npm run server
```

Terminal 2:

```text
npm run dev
```

Open the `Network:` address printed by Vite on the phone (same Wi-Fi). The first
time you press a control, the page asks for the token once.

- Add `?local=1` to the address for the old browser-only simulation (offline demo).
- `npm test` runs the engine regression tests, the client tests and a
  two-client integration test against a real server process.
- Extra endpoints: `GET /api/ping` (RTT), `POST /api/sim/command`,
  `POST /api/sim/fault`, `POST /api/sim/faults/clear`, `POST /api/sim/airspeed`
  (all POSTs need the Bearer token). The stream adds `sim-init`, `sim-state`
  and `sim-event` messages.
- Current limits: any authenticated device may send simulation commands (the
  single-device control lease is not enforced for the simulation yet); the
  telemetry sparklines start empty on a newly opened screen.

## Run locally (original coordination-only server)

From the project root:

PowerShell:

```powershell
$env:LGCS_ACCESS_TOKEN = "replace-with-a-long-random-token"
npm run server
```

In another terminal:

```powershell
npm run dev:lan
```

The server listens on port `8787`; Vite listens on port `5173`. Vite proxies `/api` to the server. For a phone test, open the Vite network URL printed in the terminal, while both devices are connected to the same Wi-Fi.

## API

- `GET /api/health` — server status and explicit hardware-disabled flag
- `GET /api/devices` — connected dashboard viewers and current control lease
- `GET /api/stream?deviceId=...&deviceName=...` — Server-Sent Events for snapshots and device/control updates
- `POST /api/control/claim` — claim the single active control lease
- `POST /api/control/heartbeat` — renew a lease (15-second TTL)
- `POST /api/control/release` — release the lease
- `POST /api/commands` — intentionally returns `503 HARDWARE_ADAPTER_NOT_CONFIGURED` until a reviewed hardware adapter exists

Control endpoints require `Authorization: Bearer <LGCS_ACCESS_TOKEN>`.

## Current limits

- This is a development foundation; it is not yet a production deployment.
- The server must run on an always-on edge device (e.g. suitable mini PC or Raspberry Pi) before the laptop can be switched off while the phone remains connected.
- The current event stream is SSE plus HTTP commands, not WebSocket. This keeps the first server dependency-free; a WebSocket transport can be added once message schemas and the actual hardware link are agreed.
- Device identity is a prototype identifier, not a substitute for production authentication or device certificates.
