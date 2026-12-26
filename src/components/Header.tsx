function Header() {
  return (
    <header className="header">
      <div className="brand">
        <div className="brand-mark">LG</div>

        <div>
          <h2>LANDING GEAR</h2>
          <span>CONTROL SYSTEM</span>
        </div>
      </div>

      <div className="connection-status">
        <span className="status-indicator"></span>

        <div>
          <span className="connection-label">SYSTEM STATUS</span>
          <strong>ONLINE</strong>
        </div>
      </div>
    </header>
  )
}

export default Header