/** NEXUS-Bildmarke: drei verbundene isometrische Würfel. */
export function Logo({ size = 40, glow = false }: { size?: number; glow?: boolean }) {
  const cube = (cx: number, cy: number, s: number, key: string) => {
    const h = s * 0.5;
    const top = `${cx},${cy - s} ${cx + s * 0.87},${cy - h} ${cx},${cy} ${cx - s * 0.87},${cy - h}`;
    const left = `${cx - s * 0.87},${cy - h} ${cx},${cy} ${cx},${cy + s} ${cx - s * 0.87},${cy + h}`;
    const right = `${cx + s * 0.87},${cy - h} ${cx},${cy} ${cx},${cy + s} ${cx + s * 0.87},${cy + h}`;
    return (
      <g key={key} strokeLinejoin="round" stroke="#0f0f10" strokeWidth="0.9">
        <polygon points={top} fill="#7cc0ff" />
        <polygon points={left} fill="#2389ff" />
        <polygon points={right} fill="#1256b8" />
      </g>
    );
  };
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" role="img" aria-label="NEXUS Logo">
      {glow && (
        <>
          <defs>
            <radialGradient id="nx-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0" stopColor="#2389ff" stopOpacity="0.45" />
              <stop offset="1" stopColor="#2389ff" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="24" cy="25" r="23" fill="url(#nx-glow)" />
        </>
      )}
      {cube(24, 15, 9.4, 'a')}
      {cube(15.8, 29.2, 9.4, 'b')}
      {cube(32.2, 29.2, 9.4, 'c')}
    </svg>
  );
}
