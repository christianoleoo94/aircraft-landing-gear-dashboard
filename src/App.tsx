import './App.css'
import Dashboard from './pages/Dashboard'
import RemoteDashboard from './pages/RemoteDashboard'

function App() {
  // Normal: tersambung ke server (laptop dan HP selaras).
  // Tambahkan ?local=1 di alamat untuk simulasi lokal tanpa server (demo offline).
  const useLocalSimulation = new URLSearchParams(window.location.search).has(
    'local',
  )

  return useLocalSimulation ? <Dashboard /> : <RemoteDashboard />
}

export default App
