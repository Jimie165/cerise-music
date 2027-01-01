export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export function field(value: Json, ...keys: string[]): Json {
  let current = value;
  for (const key of keys) {
    if (current === null || typeof current !== 'object') return null;
    current = (current as Record<string, Json>)[key] ?? null;
  }
  return current;
}
export function str(value: Json): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}
export function list(value: Json): Json[] {
  return Array.isArray(value) ? value : [];
}
export function url(base: string, params: Record<string, string>): string {
  const result = new URL(base);
  result.search = new URLSearchParams(params).toString();
  return result.href;
}
export function requestError(message: string, limited: boolean): Error {
  return new Error(limited ? `RATE_LIMITED: ${message}` : message);
}
export async function request(endpoint: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('User-Agent')) headers.set('User-Agent', 'CeriseMusic/0.1 (online music)');
  const response = await fetch(endpoint, {
    ...init,
    headers,
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(18000)])
      : AbortSignal.timeout(18000),
  });
  if (!response.ok) {
    const error = requestError(`平台请求失败（HTTP ${response.status}）`, response.status === 429);
    error.cause = response.status;
    throw error;
  }
  return response;
}
export async function json(endpoint: string, init?: RequestInit): Promise<Json> {
  return (await (await request(endpoint, init)).json()) as Json;
}
export function cookie(raw: string, key: string): string {
  return (
    raw
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${key}=`))
      ?.slice(key.length + 1) ?? ''
  );
}
export function mergeCookies(previous: string, headers: string[], body: Json): string {
  const values = new Map<string, string>();
  const add = (part: string) => {
    const index = part.indexOf('=');
    if (index < 1) return;
    const key = part.slice(0, index).trim();
    if (['path', 'domain', 'expires', 'max-age', 'samesite'].includes(key.toLowerCase())) return;
    values.set(key, part.slice(index + 1).trim());
  };
  previous.split(';').forEach(add);
  headers.forEach((header) => add(header.split(';')[0]!));
  str(field(body, 'cookie')).split(';').forEach(add);
  return [...values]
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
}
