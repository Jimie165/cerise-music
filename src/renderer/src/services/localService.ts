import type { LocalMethod } from '@shared/local-api';
export async function invokeLocal<T>(
  method: LocalMethod,
  args: Record<string, unknown> = {},
): Promise<T> {
  return (await window.cerise.local.invoke(method, args)) as T;
}
