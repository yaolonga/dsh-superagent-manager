import { useEffect, useRef, useState } from 'react'

export interface DropdownOption {
  value: string
  label: string
  sub?: string
}

interface DropdownProps {
  value: string
  options: DropdownOption[]
  placeholder?: string
  disabled?: boolean
  onChange: (value: string) => void
}

export function Dropdown({
  value,
  options,
  placeholder = '（未选择）',
  disabled = false,
  onChange,
}: DropdownProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)

  useEffect(() => {
    if (!open) return
    const onDocClick = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('click', onDocClick)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', onDocClick)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className={`dd${open ? ' open' : ''}`}>
      <button
        type="button"
        className="dd-btn"
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
      >
        <span className="dd-value">{current?.label ?? placeholder}</span>
        <svg
          className="dd-caret"
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <div className="dd-menu" role="listbox">
        {options.length ? (
          options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`dd-item${opt.value === value ? ' selected' : ''}`}
              onClick={() => {
                onChange(opt.value)
                setOpen(false)
              }}
            >
              <span>{opt.label}</span>
              {opt.sub ? <span className="dd-sub">{opt.sub}</span> : null}
            </button>
          ))
        ) : (
          <div className="dd-item">（没有可选项）</div>
        )}
      </div>
    </div>
  )
}
