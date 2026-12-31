/** The spike is the one signal that matters. */
export const Mark = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden>
    <path d="M1 14h5.5L9 6l3.5 13L15 14h8" stroke="#537bff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
)
export const Logo = () => (
  <span className="inline-flex items-center gap-2 font-display text-[15px] font-medium">
    <Mark />
    TraceLens
  </span>
)
