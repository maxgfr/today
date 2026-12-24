/**
 * Undo/redo as a wrapper around the domain reducer.
 *
 * A step is the pair of states around one action. Undoing applies the way back
 * from one to the other to the list as it is now, so whatever happened since,
 * in another tab or by itself, stays as it is. There is no second
 * implementation of every mutation to keep in sync, and the states share their
 * structure, so keeping the last hundred is cheap.
 *
 * History is deliberately not persisted. Reopening the app tomorrow and being
 * able to undo something from last week would be a way to lose work, not a way
 * to recover it.
 */

import type { AppState } from './types'
import type { Action } from './reducer'
import { reducer } from './reducer'
import { mergeStates } from '../store/merge'

const LIMIT = 100

/** Actions that are not user edits, so they must not become undo steps. */
const NOT_UNDOABLE = new Set<Action['type']>(['materialise', 'setTheme', 'sync'])

/** Actions that invalidate history entirely: the old timeline no longer applies. */
const RESETS_HISTORY = new Set<Action['type']>(['hydrate', 'importState', 'clearAll'])

type Step = { before: AppState; after: AppState }

/** Applies to `state` only what differs between `from` and `to`. */
const replay = (from: AppState, to: AppState, state: AppState): AppState =>
  mergeStates(from, to, state, { yields: true })

/** A repeat that is taken back takes along the tasks it wrote, if still untouched. */
function withoutInstances({ before, after }: Step, state: AppState): AppState {
  const gone = Object.keys(after.templates).filter((id) => !(id in before.templates))
  if (gone.length === 0) return state
  const tasks = Object.entries(state.tasks).filter(
    ([, { seriesId, title, status, notes, subtasks }]) =>
      seriesId === null ||
      !gone.includes(seriesId) ||
      title !== after.templates[seriesId]!.title ||
      status !== 'open' ||
      notes !== '' ||
      subtasks.length > 0,
  )
  return { ...state, tasks: Object.fromEntries(tasks) }
}

/**
 * Rapid edits to the same target collapse into one undo step, so `⌘Z` after
 * typing a title returns to before the sentence, not before the last letter.
 */
const COALESCE_WINDOW_MS = 600

type Coalescing = { key: string; at: number }

export type HistoryState = {
  present: AppState
  past: Step[]
  future: Step[]
  coalescing: Coalescing | null
}

export type HistoryAction = Action | { type: 'undo' } | { type: 'redo' }

export const initHistory = (present: AppState): HistoryState => ({
  present,
  past: [],
  future: [],
  coalescing: null,
})

/** Identifies a run of edits that should collapse together. */
function coalesceKey(action: Action): string | null {
  switch (action.type) {
    case 'editTask':
      return `editTask:${action.id}`
    case 'setNotes':
      return `setNotes:${action.id}`
    case 'editSubtask':
      return `editSubtask:${action.taskId}:${action.subtaskId}`
    default:
      return null
  }
}

export function historyReducer(
  state: HistoryState,
  action: HistoryAction,
  now: number = Date.now(),
): HistoryState {
  if (action.type === 'undo') {
    const step = state.past.at(-1)
    if (!step) return state
    const present = withoutInstances(step, replay(step.after, step.before, state.present))
    return {
      present,
      past: state.past.slice(0, -1),
      // What is there now, not what the step remembers: redo brings all of it back.
      future: [{ before: present, after: state.present }, ...state.future],
      coalescing: null,
    }
  }

  if (action.type === 'redo') {
    const [step, ...rest] = state.future
    if (!step) return state
    const present = replay(step.before, step.after, state.present)
    return {
      present,
      past: [...state.past, { before: state.present, after: present }],
      future: rest,
      coalescing: null,
    }
  }

  const present = reducer(state.present, action)

  // A no-op action (empty title, unknown id) must not consume an undo slot.
  if (present === state.present) return state

  if (RESETS_HISTORY.has(action.type)) {
    return { present, past: [], future: [], coalescing: null }
  }

  if (NOT_UNDOABLE.has(action.type)) {
    // The next letter typed starts a step of its own: a step that went on across
    // someone else's change would take that change back as well.
    return { ...state, present, coalescing: null }
  }

  const key = coalesceKey(action)
  const continues =
    key !== null && state.coalescing?.key === key && now - state.coalescing.at < COALESCE_WINDOW_MS

  // Continuing a run keeps the checkpoint from before the run started.
  const last = continues ? state.past.at(-1) : undefined
  const step = { before: last?.before ?? state.present, after: present }

  return {
    present,
    past: [...(last ? state.past.slice(0, -1) : state.past), step].slice(-LIMIT),
    future: [],
    coalescing: key === null ? null : { key, at: now },
  }
}

export const canUndo = (state: HistoryState): boolean => state.past.length > 0
export const canRedo = (state: HistoryState): boolean => state.future.length > 0
