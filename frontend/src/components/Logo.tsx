/** A lens around the one signal that matters. */
export const Mark = ({ size = 24 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
    <circle cx="12" cy="12" r="10.4" stroke="#4d9eff" strokeWidth="1.3" strokeDasharray="13.6 2.73" transform="rotate(-37 12 12)" />
    <path d="M4.6 13h3.6l1.9-5.6 3 10 2-4.4h4.3" stroke="#55e5ff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
export const Logo = () => (
  <span className="inline-flex items-center gap-2.5 text-[15px] font-medium tracking-[-0.01em]">
    <Mark />
    TraceLens
  </span>
)
