import { Component, type ReactNode } from 'react';

/** Si una pantalla falla, muestra un aviso con salida en vez de dejar toda la app en blanco. */
export class Boundary extends Component<{ children: ReactNode; /** al cambiar (otra pantalla), se vuelve a intentar */ resetKey?: string }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error(error); }
  componentDidUpdate(prev: { resetKey?: string }) { if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null }); }
  render() {
    if (!this.state.error) return this.props.children;
    return <section className="page" role="alert" data-testid="boundary"><div className="card">
      <h2>No se pudo mostrar esta pantalla</h2>
      <p>Tus datos siguen guardados en este equipo. Toca Reintentar; si vuelve a pasar, regresa al inicio.</p>
      <p className="muted small">Detalle: {this.state.error.message}</p>
      <div className="actions">
        <button className="btn primary" onClick={() => this.setState({ error: null })}>Reintentar</button>
        <button className="btn" onClick={() => { location.hash = '#/inicio'; location.reload(); }}>Ir al inicio</button>
      </div>
    </div></section>;
  }
}
