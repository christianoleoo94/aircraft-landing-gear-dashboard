type StatusCardProps = {
  title: string
  value: string
  status: string
}

function StatusCard({ title, value, status }: StatusCardProps) {
  return (
    <div className="status-card">
      <div className="status-card-top">
        <span>{title}</span>
        <span className="status-dot"></span>
      </div>

      <strong>{value}</strong>

      <small>{status}</small>
    </div>
  )
}

export default StatusCard