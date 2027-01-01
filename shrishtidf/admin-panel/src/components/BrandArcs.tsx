/** The ploughed-field arcs from the Shrishti logo, as a quiet background. */
export default function BrandArcs({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 400 260" fill="none" stroke="currentColor" strokeWidth="16" aria-hidden="true" className={className} preserveAspectRatio="xMidYMax slice">
      {[40, 78, 116, 154, 192].map((r) => <circle key={`l${r}`} cx="90" cy="270" r={r} />)}
      {[40, 78, 116, 154, 192].map((r) => <circle key={`r${r}`} cx="330" cy="290" r={r} />)}
    </svg>
  );
}
