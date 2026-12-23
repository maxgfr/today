/**
 * The part of IndexedDB this app relies on, in memory.
 *
 * jsdom has none. This one keeps the rules the storage code depends on:
 * transactions run one after the other, values are copied in and out, nothing is
 * stored before the transaction commits, and a page that goes away takes with it
 * every transaction that still needed an answer.
 */
type Request = { result?: unknown; error?: unknown; onsuccess?: () => void; onerror?: () => void }

type Range = { lower: string; upper: string }

export function installFakeDisk() {
  const data = new Map<string, unknown>()
  let turn: Promise<void> = Promise.resolve()
  const disk = {
    data,
    /** How many of the next reads fail. */
    failingReads: 0,
    /** How many of the next writes and deletions are refused. */
    failingWrites: 0,
    /** From now on only transactions that were committed explicitly go through. */
    pageClosed: false,
  }

  const transaction = () => {
    const written = new Map<string, unknown>()
    const queue: { request: Request; run: () => unknown }[] = []
    let aborted = false
    let committed = false

    const add = (run: () => unknown) => {
      const request: Request = {}
      queue.push({ request, run })
      return request
    }
    const refuseWrite = () => {
      if (disk.failingWrites === 0) return
      disk.failingWrites -= 1
      throw new DOMException('Cannot write', 'QuotaExceededError')
    }
    const keysIn = ({ lower, upper }: Range) =>
      [...new Set([...data.keys(), ...written.keys()])]
        .filter((key) => key >= lower && key <= upper)
        .sort()
    const store = {
      getAll: (range: Range) =>
        add(() =>
          keysIn(range)
            .map((key) => structuredClone(written.has(key) ? written.get(key) : data.get(key)))
            .filter((value) => value !== undefined),
        ),
      get: (key: string) =>
        add(() => {
          if (disk.failingReads > 0) {
            disk.failingReads -= 1
            throw new DOMException('Cannot read', 'UnknownError')
          }
          return structuredClone(written.has(key) ? written.get(key) : data.get(key))
        }),
      put: (value: unknown, key: string) => {
        const copy = structuredClone(value)
        return add(() => {
          refuseWrite()
          written.set(key, copy)
        })
      },
      delete: (key: string | Range) =>
        add(() => {
          refuseWrite()
          for (const each of typeof key === 'string' ? [key] : keysIn(key)) {
            written.set(each, undefined)
          }
        }),
    }
    const tx = {
      error: null as unknown,
      oncomplete: undefined as undefined | (() => void),
      onabort: undefined as undefined | (() => void),
      objectStore: () => Object.assign(store, { transaction: tx }),
      commit: () => void (committed = true),
      abort: () => void (aborted = true),
    }

    turn = turn.then(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (disk.pageClosed && !committed) return
      while (queue.length > 0 && !aborted) {
        const { request, run } = queue.shift()!
        try {
          request.result = run()
          request.onsuccess?.()
        } catch (error) {
          request.error = error
          tx.error = error
          aborted = true
          request.onerror?.()
        }
      }
      if (aborted) return tx.onabort?.()
      for (const [key, value] of written) {
        if (value === undefined) data.delete(key)
        else data.set(key, value)
      }
      tx.oncomplete?.()
    })
    return tx
  }

  Object.defineProperty(globalThis, 'IDBKeyRange', {
    configurable: true,
    value: { bound: (lower: string, upper: string): Range => ({ lower, upper }) },
  })
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open: () => {
        const request: Request = { result: { transaction } }
        setTimeout(() => request.onsuccess?.(), 0)
        return request
      },
    },
  })
  return disk
}
