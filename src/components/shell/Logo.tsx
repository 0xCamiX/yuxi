/** App mark: a gable roof with a wind turbine ventilator on the ridge. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1024 1024" className={className} aria-hidden>
      <rect width="1024" height="1024" rx="224" fill="#0d6b80" />
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M232 620 L512 470 L792 620" stroke="#f4f3ef" strokeWidth="56" />
        <path d="M300 660 V820 H724 V660" stroke="#f4f3ef" strokeWidth="44" opacity=".55" />
        <ellipse cx="512" cy="330" rx="138" ry="110" stroke="#9ee6f0" strokeWidth="44" />
        <path d="M512 220 V440 M436 240 Q470 330 436 420 M588 240 Q554 330 588 420" stroke="#9ee6f0" strokeWidth="30" />
      </g>
    </svg>
  )
}
