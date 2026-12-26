import { useEffect, useRef, useState } from 'react';

/** Foto del volquete trabajando, con polvo en movimiento (pantalla de acceso). */
export function LockPicture() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current, x = c?.getContext('2d');
    if (!c || !x || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const puff = document.createElement('canvas'); puff.width = puff.height = 64;
    const p = puff.getContext('2d')!, g = p.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,214,140,.55)'); g.addColorStop(1, 'rgba(255,214,140,0)');
    p.fillStyle = g; p.fillRect(0, 0, 64, 64);
    const size = () => { c.width = c.clientWidth; c.height = c.clientHeight; };
    size(); addEventListener('resize', size);
    // nubes grandes detrás del volquete y partículas pequeñas por toda la escena
    const dust = Array.from({ length: 46 }, (_, i) => ({ big: i < 16, a: Math.random(), b: Math.random(), t: Math.random(), v: .05 + Math.random() * .07 }));
    let last = 0, raf = 0;
    const frame = (now: number) => {
      if (now - last > 32) {
        const dt = Math.min((now - last) / 1000, .1), W = c.width, H = c.height; last = now;
        x.clearRect(0, 0, W, H);
        for (const d of dust) {
          d.t += dt * d.v; if (d.t > 1) { d.t = 0; d.a = Math.random(); d.b = Math.random(); }
          const r = d.big ? W * (.16 + .3 * d.t) : 2.5 + d.b * 4;
          const px = W * (d.big ? .42 + d.a * .25 + d.t * .25 : d.a + d.t * .25);
          const py = H * (d.big ? .68 - d.t * .25 + d.b * .12 : .95 - d.t * .7 * (.4 + d.b));
          x.globalAlpha = Math.sin(Math.PI * d.t) * (d.big ? .38 : 1);
          x.drawImage(puff, px - r, py - r, r * 2, r * 2);
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); removeEventListener('resize', size); };
  }, []);
  // de noche, la foto de la carga nocturna
  const [night] = useState(() => { const h = new Date().getHours(); return h >= 18 || h < 5; });
  return <div className="lock-pic" aria-hidden="true"><img src={import.meta.env.BASE_URL + (night ? 'portada-noche.webp' : 'portada.webp')} alt="" /><canvas ref={ref} /></div>;
}
