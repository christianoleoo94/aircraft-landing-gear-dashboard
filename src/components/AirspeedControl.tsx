import { useState } from 'react'

import {
  GEAR_OPERATING_SPEED_LIMIT_KT,
  MAX_AIRSPEED_KT,
} from '../types/landingGear'

import './AirspeedControl.css'

type AirspeedControlProps = {
  airspeedKt: number
  onChange: (airspeedKt: number) => void
}

const PRESETS: Array<{ label: string; value: number }> = [
  { label: 'GND', value: 0 },
  { label: 'APPR', value: 180 },
  { label: 'VLO', value: GEAR_OPERATING_SPEED_LIMIT_KT },
  { label: 'OVSP', value: 280 },
]

/*
 * Input kecepatan udara (IAS) untuk Test Conductor.
 * Slider + kolom teks + preset. Validasi akhir (angka valid, clamp 0..max)
 * dilakukan di setAirspeed() pada hook simulasi.
 */
export default function AirspeedControl({
  airspeedKt,
  onChange,
}: AirspeedControlProps) {
  // null = tidak sedang mengetik, kolom teks mengikuti nilai dari state.
  const [draft, setDraft] = useState<string | null>(null)

  const overspeed = airspeedKt > GEAR_OPERATING_SPEED_LIMIT_KT

  const commitDraft = () => {
    if (draft === null) return

    const parsed = Number(draft)

    if (draft.trim() !== '' && Number.isFinite(parsed)) {
      onChange(parsed)
    }

    setDraft(null)
  }

  return (
    <section
      className={
        overspeed ? 'airspeed-control is-over' : 'airspeed-control'
      }
      aria-label="Airspeed simulation"
    >
      <div className="airspeed-control__head">
        <div>
          <strong>AIRSPEED (IAS)</strong>
          <small>
            VLO {GEAR_OPERATING_SPEED_LIMIT_KT} KT // EXTEND/RETRACT
            diblokir di atas batas
          </small>
        </div>

        <span className="airspeed-control__badge">
          {overspeed ? 'OVERSPEED' : 'WITHIN VLO'}
        </span>
      </div>

      <div className="airspeed-control__inputs">
        <input
          type="range"
          className="airspeed-control__slider"
          min={0}
          max={MAX_AIRSPEED_KT}
          step={1}
          value={airspeedKt}
          aria-label="Airspeed slider (knots)"
          aria-valuetext={`${airspeedKt} knots`}
          onChange={(event) => onChange(Number(event.target.value))}
        />

        <label className="airspeed-control__field">
          <input
            type="text"
            inputMode="numeric"
            value={draft ?? String(airspeedKt)}
            aria-label="Airspeed (knots)"
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commitDraft}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur()
              } else if (event.key === 'Escape') {
                setDraft(null)
              }
            }}
          />
          <span>KT</span>
        </label>
      </div>

      <div className="airspeed-control__presets">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className={airspeedKt === preset.value ? 'is-selected' : ''}
            onClick={() => onChange(preset.value)}
          >
            {preset.label} {preset.value}
          </button>
        ))}
      </div>
    </section>
  )
}
