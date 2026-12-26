import { HYDRAULIC_SAMPLE_MS } from './hydraulics'

/*
 * STATUS DATA LINK (fungsi murni, tanpa React)
 *
 * Satu sumber kebenaran untuk semua indikator "koneksi" di Dashboard
 * (pill judul, status top bar, RTT, node, laju sampel).
 *
 * Aturan utama: indikator TIDAK BOLEH mengklaim sesuatu yang tidak ada.
 *  - Simulasi lokal: tidak ada bus, node, RTT, maupun hardware.
 *  - RTT hanya ditampilkan jika benar-benar terukur; selain itu "N/A".
 *
 * Saat backend WebSocket tersambung (Fase 5), cukup berikan DataLinkStatus
 * dengan mode "BACKEND" dan state yang sebenarnya; label di bawah sudah siap.
 */

export type LinkMode = 'LOCAL_SIMULATION' | 'BACKEND'

export type LinkState =
  | 'SIMULATION'
  | 'CONNECTING'
  | 'CONNECTED'
  | 'STALE'
  | 'DISCONNECTED'

export type DataLinkStatus = {
  mode: LinkMode
  state: LinkState
  // Round-trip time terukur (ms). null jika tidak ada link yang bisa diukur.
  rttMs: number | null
  // Identitas node sumber data. null jika tidak ada.
  nodeId: string | null
  // Laju sampel telemetri (Hz).
  sampleHz: number
}

// sim = simulasi lokal (netral), ok = tersambung, warning/error = bermasalah.
export type LinkTone = 'sim' | 'ok' | 'warning' | 'error'

export type DataLinkView = {
  tone: LinkTone
  pill: string
  status: string
  controller: string
  rtt: string
  rttTitle: string
  node: string
  runtime: string
  stream: string
  modeLabel: string
}

/*
 * Kondisi saat ini: simulasi berjalan di browser. Laju sampel DITURUNKAN
 * dari konstanta sampler hidrolik, bukan angka tetap, sehingga label tidak
 * bisa berbeda dari kenyataan jika interval diubah.
 */
export const LOCAL_SIMULATION_LINK: DataLinkStatus = {
  mode: 'LOCAL_SIMULATION',
  state: 'SIMULATION',
  rttMs: null,
  nodeId: null,
  sampleHz: 1000 / HYDRAULIC_SAMPLE_MS,
}

function formatRtt(rttMs: number | null): string {
  if (rttMs === null || !Number.isFinite(rttMs) || rttMs < 0) return 'RTT N/A'

  return `RTT ${rttMs.toFixed(rttMs < 10 ? 1 : 0)} ms`
}

function formatNode(nodeId: string | null): string {
  const id = nodeId?.trim()

  return id ? `NODE ${id}` : 'NODE N/A'
}

function formatStream(sampleHz: number): string {
  if (!Number.isFinite(sampleHz) || sampleHz <= 0) return 'SAMPLE / N/A'

  const hz = Number.isInteger(sampleHz) ? String(sampleHz) : sampleHz.toFixed(1)

  return `SAMPLE / ${hz}Hz`
}

const NO_BACKEND_TITLE =
  'RTT tidak tersedia: tidak ada koneksi backend yang aktif.'

export function describeDataLink(link: DataLinkStatus): DataLinkView {
  const stream = formatStream(link.sampleHz)

  // Simulasi lokal tidak pernah punya RTT/node, walau field-nya terisi.
  if (link.mode === 'LOCAL_SIMULATION') {
    return {
      tone: 'sim',
      pill: '● LOCAL SIMULATION',
      status: 'SIMULATOR RUNNING',
      controller: 'CTRL: BROWSER (LOCAL)',
      rtt: 'RTT N/A',
      rttTitle:
        'Tidak ada data link: simulasi berjalan lokal di browser, sehingga RTT tidak terukur.',
      node: 'NODE N/A',
      runtime: 'NO HARDWARE LINK // LOCAL SIM',
      stream,
      modeLabel: 'SIMULATION',
    }
  }

  const common = {
    controller: 'CTRL: BACKEND',
    node: formatNode(link.nodeId),
    stream,
  }

  switch (link.state) {
    case 'CONNECTED':
      return {
        ...common,
        tone: 'ok',
        pill: '● BACKEND LINK',
        status: 'BACKEND CONNECTED',
        rtt: formatRtt(link.rttMs),
        rttTitle: 'Round-trip time terukur ke backend (ping/pong).',
        runtime: 'BACKEND LINK ACTIVE',
        modeLabel: 'TEST STAND',
      }

    case 'STALE':
      return {
        ...common,
        tone: 'warning',
        pill: '● DATA STALE',
        status: 'BACKEND DATA STALE',
        rtt: 'RTT N/A',
        rttTitle: NO_BACKEND_TITLE,
        runtime: 'BACKEND DATA STALE',
        modeLabel: 'NO DATA',
      }

    case 'DISCONNECTED':
      return {
        ...common,
        tone: 'error',
        pill: '● LINK LOST',
        status: 'BACKEND DISCONNECTED',
        rtt: 'RTT N/A',
        rttTitle: NO_BACKEND_TITLE,
        runtime: 'BACKEND LINK LOST',
        modeLabel: 'NO DATA',
      }

    default:
      // CONNECTING, dan state "SIMULATION" yang tidak valid untuk mode BACKEND.
      return {
        ...common,
        tone: 'warning',
        pill: '● CONNECTING',
        status: 'CONNECTING TO BACKEND',
        rtt: 'RTT N/A',
        rttTitle: NO_BACKEND_TITLE,
        runtime: 'BACKEND LINK PENDING',
        modeLabel: 'NO DATA',
      }
  }
}
