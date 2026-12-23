/**
 * Splits an error message into its leading codes, outermost first, and the text after them.
 * IPC wraps "AUDIO_UNAVAILABLE: SESSION_EXPIRED: …" as
 * "Error invoking remote method 'local:invoke': Error: AUDIO_UNAVAILABLE: SESSION_EXPIRED: …".
 */
export function parseError(error: unknown): { codes: string[]; text: string } {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const message = raw.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '');
  const prefix = /^(?:[A-Z_]+: )*/.exec(message)![0];
  return { codes: prefix.split(': ').slice(0, -1), text: message.slice(prefix.length).trim() };
}
