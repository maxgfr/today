import type { AppState } from '../domain/types'

/**
 * Two tabs, one list.
 *
 * Each tab holds the whole state in memory, so a tab that simply wrote what it
 * knew would erase everything another tab had saved since. Instead a tab keeps
 * the last state it shared with the disk (`base`) and applies only its own
 * changes on top of what is stored now.
 *
 * Entries are compared by reference: the reducer replaces the object of a task
 * it touches and keeps every other one, so "same object" means "not mine".
 * When both sides changed the same task, the tab that is writing wins.
 */
function pick<T>(base: Record<string, T>, mine: Record<string, T>, theirs: Record<string, T>) {
  const merged = { ...theirs }
  for (const key of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if (mine[key] === base[key]) continue
    if (key in mine) merged[key] = mine[key]!
    else delete merged[key]
  }
  return merged
}

export const mergeStates = (base: AppState, mine: AppState, theirs: AppState): AppState => ({
  version: mine.version,
  tasks: pick(base.tasks, mine.tasks, theirs.tasks),
  templates: pick(base.templates, mine.templates, theirs.templates),
  settings: pick<unknown>(base.settings, mine.settings, theirs.settings) as AppState['settings'],
})

const sameEntries = (a: object, b: object): boolean => {
  const left = Object.entries(a)
  return (
    left.length === Object.keys(b).length &&
    left.every(([key, value]) => (b as Record<string, unknown>)[key] === value)
  )
}

/** True when `b` holds nothing that `a` does not already hold. */
export const sameState = (a: AppState, b: AppState): boolean =>
  sameEntries(a.tasks, b.tasks) &&
  sameEntries(a.templates, b.templates) &&
  sameEntries(a.settings, b.settings)
