/**
 * Reading and writing the one blob that is the whole app.
 *
 * The state is small enough to serialise whole on every change, which removes
 * an entire category of bug: there is no partial write, no per-entity diff, and
 * no way for the store to end up describing a day that never existed. Writes
 * are debounced so a burst of keystrokes costs one round trip, and flushed on
 * `pagehide` so closing the tab mid-sentence still lands.
 */

import { idbDelete, idbGet, idbSet, isStorageAvailable } from '../lib/idb'
import { mergeStates, sameState } from './merge'
import { migrate } from './migrate'
import type { AppState } from '../domain/types'
import { emptyState } from '../domain/types'

const KEY = 'app-state'
const DEBOUNCE_MS = 250
/** Carries the site's name: every page of maxgfr.github.io shares this namespace. */
const CHANNEL = 'today:saved'

/**
 * Why the stored list was not opened. In both cases it is still on disk, and
 * nothing may be written over it unless the person asks for that.
 */
export type LoadProblem = 'unreadable' | 'unknown-format'

export type LoadResult = {
  state: AppState
  /** False when the browser refused to give us storage at all. */
  persisted: boolean
  problem?: LoadProblem
}

export async function loadState(): Promise<LoadResult> {
  if (!isStorageAvailable()) return { state: emptyState(), persisted: false }

  try {
    // A read can fail once for no lasting reason; the second try settles it.
    const stored = await idbGet<unknown>(KEY).catch(() => idbGet<unknown>(KEY))
    if (stored === undefined) return { state: emptyState(), persisted: true }

    const migrated = migrate(stored)
    // A blob this version cannot read must not cost the session, and the
    // session must not cost the blob.
    if (migrated === null)
      return { state: emptyState(), persisted: true, problem: 'unknown-format' }
    return { state: migrated, persisted: true }
  } catch {
    return { state: emptyState(), persisted: false, problem: 'unreadable' }
  }
}

/**
 * A debounced writer bound to one store.
 *
 * Returns `flush` so callers can force a write at moments where losing the last
 * 250 ms would be visible, and `flushNow` for the page going away.
 *
 * `onOutside` is told when another tab's changes were found: `base` is the state
 * both tabs last had in common, `stored` is what is on disk now.
 */
export function createWriter(
  onError?: (error: unknown) => void,
  onSaved?: () => void,
  onOutside?: (base: AppState, stored: AppState) => void,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  /** What is on disk, as far as this tab knows. */
  let base: AppState | null = null
  let pending: AppState | null = null
  let writing: AppState | null = null
  let inFlight: Promise<void> = Promise.resolve()

  const channel =
    onOutside && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null

  const adopt = (stored: AppState) => {
    const before = base
    base = stored
    if (before === null) return
    if (pending) pending = mergeStates(before, pending, stored)
    onOutside?.(before, stored)
  }

  const write = async () => {
    const state = pending
    pending = null
    if (state === null) return

    const before = base
    const reconcile =
      before === null
        ? undefined
        : (found: unknown) => {
            if (found === undefined) return state
            const theirs = migrate(found)
            if (theirs === null) throw new Error('The stored list is in an unknown format')
            return mergeStates(before, state, theirs)
          }

    writing = state
    try {
      const stored = await idbSet(KEY, state, reconcile)
      if (stored === undefined || stored === state) base = state
      else adopt(stored)
      channel?.postMessage('saved')
      onSaved?.()
    } catch (error) {
      // Kept, so that the next flush tries again even without a new change.
      pending ??= state
      onError?.(error)
    } finally {
      writing = null
    }
  }

  // One at a time: `base` only makes sense if writes and reads do not overlap.
  const enqueue = (job: () => Promise<void>) => (inFlight = inFlight.then(job))

  const schedule = (state: AppState) => {
    clearTimeout(timer)
    // Already on disk: a change that came from another tab, or one undone.
    if (base && writing === null && sameState(base, state)) {
      pending = null
      return
    }
    pending = state
    timer = setTimeout(() => void enqueue(write), DEBOUNCE_MS)
  }

  const flush = async () => {
    clearTimeout(timer)
    await enqueue(write)
  }

  /**
   * For a page that is being closed: the write is handed to the database before
   * returning, because nothing scheduled for later would run.
   */
  const flushNow = () => {
    clearTimeout(timer)
    const state = pending ?? writing
    if (state === null) return
    pending = null
    void idbSet(KEY, state).then(
      () => {
        base = state
        channel?.postMessage('saved')
      },
      (error: unknown) => {
        pending ??= state
        onError?.(error)
      },
    )
  }

  if (channel) {
    channel.onmessage = () =>
      void enqueue(async () => {
        if (base === null) return
        const stored = migrate(await idbGet<unknown>(KEY).catch(() => null))
        if (stored) adopt(stored)
      })
  }

  return {
    schedule,
    flush,
    flushNow,
    /** Records what was just read from disk. */
    loaded: (state: AppState) => {
      base = state
    },
    close: () => channel?.close(),
  }
}

export async function clearStoredState(): Promise<void> {
  try {
    await idbDelete(KEY)
  } catch {
    // Nothing actionable: the caller has already reset the in-memory state.
  }
}
