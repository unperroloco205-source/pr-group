import { useEffect, useRef, useState } from 'react';

import { equipoModesto } from '../logic/instalar';
import { esMiembro } from '../logic/miembro';

const BASE = import.meta.env.BASE_URL;
const PHOTO_MS = 7000;

/** Portada animada del acceso: la foto real de la carga y la toma en video del HOWO se alternan con un fundido.
 *  De noche queda solo la foto de la carga nocturna. Si el video no puede verse, queda la foto. */
export function LockPicture() {
  const ref = useRef<HTMLVideoElement>(null);
  const [night] = useState(() => { const h = new Date().getHours(); return h >= 18 || h < 5; });
  const [ligero] = useState(() => equipoModesto() || esMiembro()); // celular del chofer o con poca memoria: solo la foto
  const [rolling, setRolling] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v || night || ligero || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let url = '', timer = 0, off = false;
    const play = () => { v.currentTime = 0; v.play().then(() => { if (!off) setRolling(true); }).catch(() => { /* ahorro de batería: queda la foto */ }); };
    const ended = () => { setRolling(false); timer = window.setTimeout(play, PHOTO_MS); };
    v.addEventListener('ended', ended);
    // se carga entero (no por partes) para que el iPhone también lo muestre sin Internet
    fetch(BASE + 'portada.mp4').then(r => r.ok ? r.blob() : Promise.reject()).then(b => {
      if (off) return;
      url = URL.createObjectURL(b); v.src = url; timer = window.setTimeout(play, 1800);
    }).catch(() => { /* sin video: queda la foto */ });
    return () => { off = true; clearTimeout(timer); v.removeEventListener('ended', ended); v.pause(); v.removeAttribute('src'); if (url) URL.revokeObjectURL(url); };
  }, [night, ligero]);
  return <div className="lock-pic" aria-hidden="true">
    <img src={BASE + (night ? 'portada-noche.webp' : 'portada.webp')} alt="" />
    {!night && !ligero && <video ref={ref} className={rolling ? 'on' : ''} muted playsInline preload="auto" tabIndex={-1} />}
  </div>;
}
