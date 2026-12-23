/**
 * Reading and writing the one blob that is the whole app.
 *
 * The state is small enough to serialise whole on every change, which removes
 * an entire category of bug: there is no partial write, no per-entity diff, and
 * no way for the store to end up describing a day that never existed. Writes
 * are debounced so a burst of keystrokes costs one round trip, and handed over on
 * `pagehide` so closing the tab mid-sentence still lands.
 *
 * Nothing here ever writes over a list it has not looked at: a write is always
 * this tab's own changes, applied to what is stored at that moment.
 */

import { idbGet, idbLeave, idbSet, isStorageAvailable, type Found } from '../lib/idb'
import { mergeStates, same } from './merge'
import { migrate } from './migrate'
import type { AppState } from '../domain/types'
import { emptyState } from '../domain/types'

const KEY = 'app-state'
const DEBOUNCE_MS = 250
/** Carries the site's name: other sites shared this namespace at the old address. */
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
  revision?: unknown
  problem?: LoadProblem
}

/** What a page being closed had not saved yet. No `base`: it replaced everything. */
type Note = { base: AppState | null; state: AppState }

/** The list on disk, with what closed pages left. Null when it cannot be read. */
function listIn({ value, left }: Found): AppState | null {
  return (left as Note[]).reduce<AppState | null>(
    (list, note) => {
      const state = migrate(note.state)
      if (state === null || note.base === null) return state
      const base = migrate(note.base)
      return list && base && mergeStates(base, state, list)
    },
    value === undefined ? emptyState() : migrate(value),
  )
}

export async function loadState(): Promise<LoadResult> {
  if (!isStorageAvailable()) return { state: emptyState(), persisted: false }

  try {
    // A read can fail once for no lasting reason; the second try settles it.
    const found = await idbGet(KEY).catch(() => idbGet(KEY))
    const migrated = listIn(found)
    // A blob this version cannot read must not cost the session, and the
    // session must not cost the blob.
    if (migrated === null)
      return { state: emptyState(), persisted: true, problem: 'unknown-format' }
    return { state: migrated, persisted: true, revision: found.revision }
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
  let revision: unknown
  /**
   * The last list seen from a version older than revisions, at first the one
   * this tab opened. Such a version writes over everything without looking, so
   * its changes start from there and not from what this tab saved since.
   */
  let fromOlder: AppState | null = null
  let pending: AppState | null = null
  let writing: AppState | null = null
  let inFlight: Promise<void> = Promise.resolve()

  /** Saves what is pending. With nothing pending, looks for what others saved. */
  const write = async () => {
    const before = base
    const state = pending ?? before
    if (state === null) return
    const unsaved = pending !== null
    pending = null
    writing = state

    let next = state
    let older = fromOlder
    let wrote = false
    const decide = (found: Found): AppState | undefined => {
      const theirs = listIn(found)
      // Not opened, and yet something to save: the person chose to replace it.
      if (before !== null) {
        if (theirs === null) throw new Error('The stored list is in an unknown format')
        if (!same(theirs, before)) {
          // What a closed page left starts from what it knew, not from there: only a list that
          // changed by itself, under the same revision, comes from such a version.
          const isOlder =
            found.revision === revision &&
            older !== null &&
            !same(listIn({ ...found, left: [] }), before)
          next = mergeStates(isOlder ? older! : before, state, theirs)
          if (isOlder) older = theirs
        }
      }
      wrote = before === null || found.left.length > 0 || !same(next, theirs)
      return wrote ? next : undefined
    }

    try {
      revision = await idbSet(KEY, decide)
      fromOlder = older
      base = next
      if (before !== null && !same(next, state)) {
        if (pending) pending = mergeStates(before, pending, next)
        onOutside?.(before, next)
      }
      if (wrote) channel?.postMessage('saved')
      if (unsaved) onSaved?.()
    } catch (error) {
      // Kept, so that the next flush tries again even without a new change.
      if (unsaved) {
        pending ??= state
        onError?.(error)
      }
    } finally {
      writing = null
    }
  }

  // One at a time: `base` only makes sense if writes and reads do not overlap.
  const flush = () => {
    clearTimeout(timer)
    return (inFlight = inFlight.then(write))
  }

  const schedule = (state: AppState) => {
    clearTimeout(timer)
    // Already on disk: a change that came from another tab, or one undone.
    if (base && writing === null && same(base, state)) {
      pending = null
      return
    }
    pending = state
    timer = setTimeout(() => void flush(), DEBOUNCE_MS)
  }

  /**
   * For a page that is being closed: what is not saved yet is left beside the
   * list, for the next reader to merge. If the page survives after all, the
   * ordinary write that follows takes the note in again.
   */
  const flushNow = () => {
    const state = pending ?? writing
    if (state !== null) {
      idbLeave(KEY, { base, state } satisfies Note).catch((error: unknown) => onError?.(error))
    }
    void flush()
  }

  const channel =
    onOutside && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null
  if (channel) channel.onmessage = () => void flush()

  return {
    schedule,
    flush,
    flushNow,
    /** Records what was just read from disk. */
    loaded: (state: AppState, seen: unknown) => {
      base = state
      fromOlder = state
      revision = seen
      // What a closed page left becomes part of the list now, not at some later
      // change: until then it would hold on to what may be deleted since.
      void flush()
    },
    close: () => channel?.close(),
  }
}

/** Deletes the stored list, whatever it holds, and rejects if the browser refuses. */
export async function clearStoredState(blank: AppState): Promise<void> {
  if (!isStorageAvailable()) return
  await idbSet(KEY, () => blank)
  if (typeof BroadcastChannel === 'undefined') return
  const channel = new BroadcastChannel(CHANNEL)
  channel.postMessage('saved')
  channel.close()
}
