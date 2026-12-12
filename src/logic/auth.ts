export function salt() {
  const a = new Uint8Array(16); crypto.getRandomValues(a);
  return Array.from(a, b => b.toString(16).padStart(2, '0')).join('');
}

export async function hashPin(pin: string, s: string): Promise<string> {
  const data = new TextEncoder().encode(s + ':' + pin);
  let buf = await crypto.subtle.digest('SHA-256', data);
  for (let i = 0; i < 999; i++) buf = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}
