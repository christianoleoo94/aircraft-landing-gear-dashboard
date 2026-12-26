function Sidebar() {
  return (
    <aside className="sidebar">
      <nav>
        <p className="nav-label">SYSTEM</p>

        <button className="nav-item active">
          <span>01</span>
          Dashboard
        </button>

        <button className="nav-item">
          <span>02</span>
          Control
        </button>

        <button className="nav-item">
          <span>03</span>
          Sensors
        </button>

        <button className="nav-item">
          <span>04</span>
          Telemetry
        </button>

        <button className="nav-item">
          <span>05</span>
          System Logs
        </button>

        <p className="nav-label bottom-label">CONFIGURATION</p>

        <button className="nav-item">
          <span>06</span>
          Settings
        </button>
      </nav>

      <div className="sidebar-footer">
        <span>LGCS v0.1.0</span>
        <span>DEVELOPMENT</span>
      </div>
    </aside>
  )
}

export default Sidebar