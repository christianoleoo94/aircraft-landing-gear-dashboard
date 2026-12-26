import { useRemoteGearSimulation } from '../hooks/useRemoteGearSimulation'
import { DashboardView } from './Dashboard'

// Mode normal: status gear berasal dari server, jadi laptop dan HP selaras.
function RemoteDashboard() {
  const { link, ...sim } = useRemoteGearSimulation()

  return <DashboardView sim={sim} linkStatus={link} />
}

export default RemoteDashboard
