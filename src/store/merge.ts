import type { AppState } from '../domain/types'

/**
 * One list, changed from several sides.
 *
 * Every change is a pair: the state it started from (`base`) and the state it
 * led to (`mine`). Applying only what differs between the two to the list as it
 * is now (`theirs`) is what lets a tab save without erasing another tab's work,
 * and what lets undo take back one action without touching anything since.
 *
 * The comparison goes down to the fields of a task and to its steps. When both
 * sides changed the same field, `mine` wins.
 */
type Entries = Record<string, unknown>
type Both = (key: string, base: unknown, mine: unknown, theirs: unknown) => unknown

/** By value: what comes back from the disk is never the same object. */
export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same((a as Entries)[key], (b as Entries)[key]))
  )
}

const byId = (steps: unknown): Entries =>
  Object.fromEntries((steps as { id: string }[]).map((step) => [step.id, step]))

/**
 * `revive` decides what happens to an entry changed here and deleted there. A
 * save keeps it, because what was written must not be lost; undo leaves it
 * deleted, because that was somebody's later wish.
 */
export function mergeStates(
  base: AppState,
  mine: AppState,
  theirs: AppState,
  { revive = true } = {},
): AppState {
  const merge = (from: Entries, to: Entries, now: Entries, both: Both): Entries => {
    if (same(from, to)) return now
    if (same(from, now)) return to

    const merged = { ...now }
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      const [before, here, there] = [from, to, now].map((side) => Object.hasOwn(side, key))
      if (before === here && same(from[key], to[key])) continue
      if (!here) delete merged[key]
      else if (before && there) merged[key] = both(key, from[key], to[key], now[key])
      else if (!before || revive) merged[key] = to[key]
    }
    return merged
  }

  const field: Both = (key, from, to, now) =>
    key === 'subtasks' ? Object.values(merge(byId(from), byId(to), byId(now), entry)) : to
  const entry: Both = (_, from, to, now) =>
    merge(from as Entries, to as Entries, now as Entries, field)

  return {
    version: mine.version,
    tasks: merge(base.tasks, mine.tasks, theirs.tasks, entry) as AppState['tasks'],
    templates: merge(
      base.templates,
      mine.templates,
      theirs.templates,
      entry,
    ) as AppState['templates'],
    settings: merge(base.settings, mine.settings, theirs.settings, field) as AppState['settings'],
  }
}
