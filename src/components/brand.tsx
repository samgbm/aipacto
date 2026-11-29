/**
 * The Pacto mark: a "P" whose bowl is a full ring, the same seal as the voice orb.
 * The favicon in src/app/icon.svg is the same drawing with fixed colours.
 */
export function PactoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="pacto-mark-fill" cx="32%" cy="22%" r="100%">
          <stop offset="0" stopColor="var(--color-positive)" />
          <stop offset="0.55" stopColor="var(--color-brand)" />
          <stop offset="1" stopColor="var(--color-brand-strong)" />
        </radialGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="url(#pacto-mark-fill)" />
      <g fill="none" stroke="var(--color-on-brand)" strokeWidth="2.6" strokeLinecap="round">
        <circle cx="17.5" cy="13.5" r="5.5" />
        <path d="M12 9.5v14" />
      </g>
    </svg>
  )
}
