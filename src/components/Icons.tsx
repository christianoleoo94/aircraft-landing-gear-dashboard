type IconProps = {
  size?: number
  className?: string
}

const baseProps = (size: number, className?: string) => ({
  width: size,
  height: size,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  className,
  'aria-hidden': true,
})

export function IconExtend({ size = 16, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M8 2.5v10" />
      <path d="M4.5 9L8 12.5 11.5 9" />
    </svg>
  )
}

export function IconRetract({ size = 16, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M2.5 8h10" />
      <path d="M9 4.5L12.5 8 9 11.5" />
    </svg>
  )
}

export function IconStop({ size = 16, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="4" y="4" width="8" height="8" rx="1" />
    </svg>
  )
}

export function IconEstop({ size = 16, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <polygon points="5.5,2 10.5,2 14,5.5 14,10.5 10.5,14 5.5,14 2,10.5 2,5.5" />
      <path d="M6 6l4 4M10 6l-4 4" />
    </svg>
  )
}

export function IconAlert({ size = 15, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M8 2.2L14.2 13H1.8L8 2.2z" />
      <path d="M8 6.2v3.5" />
      <path d="M8 11.5h.01" />
    </svg>
  )
}

export function IconChevron({
  size = 14,
  collapsed = false,
  className,
}: IconProps & { collapsed?: boolean }) {
  return (
    <svg {...baseProps(size, className)}>
      {collapsed ? <path d="M4 10l4-4 4 4" /> : <path d="M4 6l4 4 4-4" />}
    </svg>
  )
}

export function IconControl({ size = 16, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <rect x="2" y="3" width="12" height="10" rx="1" />
      <path d="M5 8h6M8 6v4" />
    </svg>
  )
}

export function IconStatus({ size = 16, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M2.5 13V9M6 13V5M9.5 13V7M13 13V3" />
    </svg>
  )
}

export function IconEvents({ size = 16, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <path d="M3 4h10M3 8h10M3 12h6" />
    </svg>
  )
}

export function IconSettings({ size = 16, className }: IconProps) {
  return (
    <svg {...baseProps(size, className)}>
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1" />
    </svg>
  )
}
