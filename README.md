# Landing Gear Dashboard

React + TypeScript + Vite prototype for a simulated aircraft landing-gear dashboard.

## Setup

```bash
npm install
npm run dev
```

## Validation

```bash
npm run build
npm run lint
npm run test
```

## Safety behavior updated in this revision

- `POSITION_SENSOR_FAIL` inhibits EXTEND/RETRACT commands.
- `LIMIT_SWITCH_FAIL` inhibits EXTEND/RETRACT commands.
- Either sensor fault occurring while the gear is moving stops the simulation and latches `ERROR`.
- After a transit sensor fault, the operator must clear the active fault and then issue `OPERATOR_RESET`.
- `OPERATOR_RESET` is refused while the corresponding position-sensor or limit-switch fault remains active.
- Existing E-STOP, movement-direction interlock, overspeed handling, hydraulic model, and telemetry behavior are retained.

This repository is a simulation/prototype, not a certified aircraft flight-control or safety system. Do not connect it directly to real aircraft actuators.
