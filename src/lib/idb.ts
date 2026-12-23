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
 * Beside the value of a key live two things of its own:
 *
 * - a revision, new with every write, which tells who wrote last: a version of
 *   the app older than revisions leaves it as it was;
 * - what closing pages left (see `idbLeave`), until the next write takes it in.
 */
const revisionOf = (key: string) => `${key}:revision`
const leftBeside = (key: string) => `${key}:closing:`
const allLeftBeside = (key: string) =>
  IDBKeyRange.bound(leftBeside(key), `${leftBeside(key)}\uffff`)

export type Found = {
  value: unknown
  revision: unknown
  /** Oldest first. */
  left: unknown[]
}

const look = (store: IDBObjectStore, key: string, then: (found: Found) => void) => {
  const revision = store.get(revisionOf(key))
  const left = store.getAll(allLeftBeside(key))
  const value = store.get(key)
  value.onsuccess = () =>
    then({ value: value.result, revision: revision.result, left: left.result })
}

export const idbGet = (key: string): Promise<Found> =>
  transact<Found>('readonly', (store, done) => look(store, key, done))

/**
 * Shows what is stored to `decide` and stores its answer, in one transaction, so
 * that no other tab can write in between. `undefined` leaves everything as it is.
 *
 * Resolves with the revision that is stored afterwards.
 */
export const idbSet = (key: string, decide: (found: Found) => unknown): Promise<unknown> =>
  transact<unknown>('readwrite', (store, done) =>
    look(store, key, (found) => {
      try {
        const next = decide(found)
        if (next === undefined) return done(found.revision)
        const revision = newId()
        store.put(next, key)
        store.put(revision, revisionOf(key))
        store.delete(allLeftBeside(key))
        store.transaction.commit?.()
        done(revision)
      } catch {
        // What is stored must not be replaced: leave it exactly as it is.
        store.transaction.abort()
      }
    }),
  )

/**
 * Leaves a note for the next reader, without looking at anything first: a page
 * that is being closed will not be there for the answer to a question.
 */
export const idbLeave = (key: string, note: unknown): Promise<void> =>
  transact<void>('readwrite', (store) => {
    store.put(note, `${leftBeside(key)}${Date.now()}:${newId()}`)
    store.transaction.commit?.()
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
