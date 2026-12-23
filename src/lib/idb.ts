/**
 * A single-key IndexedDB store, hand-rolled.
 *
 * Why IndexedDB and not localStorage: localStorage caps at about 5 MB and, more
 * importantly, is synchronous — every write would block the main thread while
 * someone is typing. IndexedDB has no practical quota here and writes off the
 * critical path.
 *
 * Why hand-rolled and not `idb`: the app needs get, set and delete on one key.
 * A wrapper library would be more code to audit for a promise-shaped adapter
 * that fits in one short file, and auditability is the point of this project.
 */

import { newId } from './id'

const DB_NAME = 'today'
const DB_VERSION = 1
const STORE = 'state'

let connection: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE)
      }
    }
    request.onsuccess = () => {
      const db = request.result
      // The browser can close a connection by itself (a phone waking up does).
      db.onclose = () => {
        connection = null
      }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
    // Another tab is holding an older version open; it will resolve when it closes.
    request.onblocked = () => reject(new Error('IndexedDB upgrade blocked by another tab'))
  })

  return connection
}

/** A connection that failed or was closed is replaced once, never kept for good. */
async function begin(mode: IDBTransactionMode): Promise<IDBTransaction> {
  try {
    return (await open()).transaction(STORE, mode)
  } catch {
    connection = null
    return (await open()).transaction(STORE, mode)
  }
}

/**
 * Runs one transaction. `run` hands its result to `done`, which may be called
 * from a later request of the same transaction.
 */
async function transact<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, done: (value: T) => void) => void,
): Promise<T> {
  const tx = await begin(mode)
  return new Promise<T>((resolve, reject) => {
    let result: T
    let failure: unknown

    // A write is only stored once its transaction commits: a full quota (this
    // origin, maxgfr.github.io, is shared by many apps) aborts it after the
    // request itself has already succeeded.
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('The write was refused'))
    try {
      run(tx.objectStore(STORE), (value) => {
        result = value
      })
    } catch (error) {
      failure = error
      tx.abort()
    }
  })
}

/**
 * Every write stamps the value with a new revision. A tab that finds a revision
 * it has not seen knows another tab wrote in between.
 */
const revisionOf = (key: string) => `${key}:revision`
const seen = new Map<string, unknown>()

export const idbGet = <T>(key: string): Promise<T | undefined> =>
  transact('readonly', (store, done) => {
    const revision = store.get(revisionOf(key))
    const value = store.get(key) as IDBRequest<T | undefined>
    value.onsuccess = () => {
      seen.set(key, revision.result)
      done(value.result)
    }
  })

/**
 * Stores `value` and resolves with what was stored.
 *
 * With `reconcile`, a value written by another tab since the last read is
 * handed over first, and its answer is stored instead, all in one transaction.
 * Without it the write needs no answer from the database, which is what lets it
 * survive the page being closed.
 */
export const idbSet = <T>(
  key: string,
  value: T,
  reconcile?: (stored: unknown) => T,
): Promise<T | undefined> => {
  const revision = newId()
  return transact<T>('readwrite', (store, done) => {
    const put = (next: T) => {
      store.put(next, key)
      store.put(revision, revisionOf(key))
      store.transaction.commit?.()
      done(next)
    }
    if (!reconcile) return put(value)

    const current = store.get(revisionOf(key))
    current.onsuccess = () => {
      if (current.result === seen.get(key)) return put(value)
      const stored = store.get(key)
      stored.onsuccess = () => {
        try {
          put(reconcile(stored.result))
        } catch {
          // What is stored must not be replaced: leave it exactly as it is.
          store.transaction.abort()
        }
      }
    }
  }).then((stored) => {
    seen.set(key, revision)
    return stored
  })
}

export const idbDelete = (key: string): Promise<void> =>
  transact('readwrite', (store) => {
    store.delete(key)
  })

/** True when the browser can persist at all — private windows sometimes cannot. */
export function isStorageAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null
  } catch {
    return false
  }
}

/**
 * Asks the browser not to evict this origin's data under storage pressure.
 *
 * Best-effort by design: browsers may grant it silently, prompt, or refuse, and
 * a refusal is not an error worth surfacing — the data is still written either
 * way. It matters here because eviction would mean losing tasks that exist
 * nowhere else.
 */
export async function requestPersistence(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false
    if (await navigator.storage.persisted()) return true
    return await navigator.storage.persist()
  } catch {
    return false
  }
}
