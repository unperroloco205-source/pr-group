import { useState } from 'react';

/** Foto real del volquete trabajando (pantalla de acceso); de noche, la de la carga nocturna. */
export function LockPicture() {
  const [night] = useState(() => { const h = new Date().getHours(); return h >= 18 || h < 5; });
  return <div className="lock-pic" aria-hidden="true"><img src={import.meta.env.BASE_URL + (night ? 'portada-noche.webp' : 'portada.webp')} alt="" /></div>;
}
