export type EventQueue<T> = AsyncIterable<T> & { readonly push: (item: T) => void; readonly end: () => void };

/** A stream a producer pushes to and one consumer reads. `onClose` runs once, when either side ends it. */
export function createEventQueue<T>(onClose: () => void = () => undefined): EventQueue<T> {
  const items: T[] = [];
  let waiting: ((result: IteratorResult<T, undefined>) => void) | undefined;
  let ended = false;
  const close = (): void => {
    if (ended) return;
    ended = true;
    onClose();
    const resolve = waiting;
    waiting = undefined;
    resolve?.({ value: undefined, done: true });
  };
  return {
    push: (item) => {
      if (ended) return;
      const resolve = waiting;
      waiting = undefined;
      if (resolve === undefined) items.push(item);
      else resolve({ value: item, done: false });
    },
    end: close,
    [Symbol.asyncIterator]: () => ({
      next: () => {
        if (items.length > 0) return Promise.resolve({ value: items.shift() as T, done: false });
        if (ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise<IteratorResult<T, undefined>>((resolve) => {
          waiting = resolve;
        });
      },
      return: () => {
        close();
        return Promise.resolve({ value: undefined, done: true });
      },
    }),
  };
}
