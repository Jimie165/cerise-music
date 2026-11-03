export interface DesktopEventPayload<T = unknown> {
  payload: T;
}

export type UnlistenFn = () => void;

export function listenDesktopEvent<T = unknown>(
  event: string,
  handler: (event: DesktopEventPayload<T>) => void,
): Promise<UnlistenFn> {
  if (typeof window === 'undefined') {
    return Promise.resolve(() => undefined);
  }

  const listener = (rawEvent: Event) => {
    const customEvent = rawEvent as CustomEvent<T>;
    handler({ payload: customEvent.detail });
  };

  const unlistenNative = window.cerise.local.onEvent((message) => {
    if (message.name === event) handler({ payload: message.payload as T });
  });
  window.addEventListener(event, listener);
  return Promise.resolve(() => {
    window.removeEventListener(event, listener);
    unlistenNative();
  });
}
