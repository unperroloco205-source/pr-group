/** Portada del acceso: P&R como ventana a la obra, con tu HOWO delante. */
export function LockPicture() {
  return <div className="lock-pic" aria-hidden="true"><img src={import.meta.env.BASE_URL + 'portada.webp'} alt="" /></div>;
}

/** Titular de afiche: cada línea ocupa todo el ancho. */
export function BigTitle({ lines }: { lines: string[] }) {
  return <h1 className="big-title" aria-label={lines.join(' ')}>
    <svg viewBox={`0 0 358 ${lines.length * 84 + 14}`} aria-hidden="true">
      {lines.map((l, i) => <text key={l} x={-3} y={92 + i * 84} textLength={364} lengthAdjust="spacingAndGlyphs">{l}</text>)}
    </svg>
  </h1>;
}
