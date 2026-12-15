export function HaloclineLogo() {
  return (
    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10, userSelect: 'none' }}>
      <svg
        width="26"
        height="26"
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="Halocline"
      >
        <rect
          x="0.5"
          y="0.5"
          width="31"
          height="31"
          rx="6"
          fill="#07090B"
          stroke="rgba(255,255,255,0.14)"
        />
        {/* Halocline boundary meridian */}
        <line x1="4" y1="16" x2="28" y2="16" stroke="rgba(255,255,255,0.18)" strokeWidth="1" strokeDasharray="2 2" />
        {/* Outflow arc */}
        <path
          d="M27 10.5C21.5 10.5 19.5 21.5 13.5 21.5C9.5 21.5 7.5 18 5 18"
          stroke="#FF5A36"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
        {/* Inflow arc */}
        <path
          d="M5 21.5C10.5 21.5 12.5 10.5 18.5 10.5C22.5 10.5 24.5 14 27 14"
          stroke="#00D4AA"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <circle cx="18.5" cy="10.5" r="2.2" fill="#00D4AA" />
        <circle cx="13.5" cy="21.5" r="2" fill="#FF5A36" />
      </svg>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
        <span
          style={{
            fontFamily: 'var(--font-display)',
            fontWeight: 700,
            fontSize: 14,
            letterSpacing: '0.14em',
            color: 'var(--ink-1)',
          }}
        >
          HALOCLINE
        </span>
        <span
          className="mono"
          style={{
            fontSize: 10,
            color: 'var(--ink-3)',
            letterSpacing: '0.06em',
          }}
        >
          SOLANA FLOW TOPOLOGY
        </span>
      </div>
    </div>
  );
}
