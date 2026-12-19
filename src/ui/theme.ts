/** Tema claro / oscuro / automático (según el celular). */
export type Theme = 'auto' | 'light' | 'dark';
export const getTheme = (): Theme => (localStorage.getItem('pr_theme') as Theme) || 'auto';
export function applyTheme(t: Theme = getTheme()) {
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0c1014' : '#eef1ec');
}
export function setTheme(t: Theme) { localStorage.setItem('pr_theme', t); applyTheme(t); }
export const isDark = () => document.documentElement.dataset.theme === 'dark';
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyTheme());
