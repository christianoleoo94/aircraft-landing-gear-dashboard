import { useEffect, useState } from 'react'

import DesktopDashboard from './DesktopDashboard'
import MobileDashboard from './MobileDashboard'
import '../components/LandingGear.css'
import '../components/DataLink.css'

import { useLandingGearSimulation } from '../hooks/useLandingGearSimulation'
import {
  LOCAL_SIMULATION_LINK,
  describeDataLink,
} from '../domain/dataLink'
import type { DataLinkStatus } from '../domain/dataLink'

type SimulationApi = ReturnType<typeof useLandingGearSimulation>

type DashboardViewProps = {
  // Sumber data: simulasi lokal (browser) atau klien server.
  sim: SimulationApi
  linkStatus: DataLinkStatus
}

export function DashboardView({ sim, linkStatus }: DashboardViewProps) {
  /* Jam berjalan walaupun gear sedang diam */
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(max-width: 760px)').matches,
  )

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(max-width: 760px)')
    const update = () => setIsMobileViewport(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  // Status data link yang jujur: simulasi lokal, atau koneksi server yang
  // sebenarnya (state, RTT terukur, node).
  const link = describeDataLink(linkStatus)

  if (isMobileViewport) {
    return (
      <MobileDashboard
        sim={sim}
        link={link}
        linkStatus={linkStatus}
        now={now}
      />
    )
  }

  return <DesktopDashboard sim={sim} link={link} now={now} />
}

// Mode simulasi lokal (tanpa server): dipakai untuk demo offline dan uji.
function Dashboard() {
  const sim = useLandingGearSimulation()

  return <DashboardView sim={sim} linkStatus={LOCAL_SIMULATION_LINK} />
}

export default Dashboard
