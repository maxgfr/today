/**
 * Quick-capture parsing.
 *
 * Typing "call the bank #admin !1 ~20m" should not require reaching for three
 * separate controls. The markers are stripped from the title so what you read
 * back is the task, not the syntax you used to file it.
 *
 * Deliberately small: no natural-language dates. "next tuesday" is ambiguous
 * often enough that guessing wrong costs more trust than the shortcut earns,
 * and every task already lands on a day the user is looking at.
 */

import type { Priority } from './types'

export type ParsedInput = {
  title: string
  tags: string[]
  priority: Priority
  estimateMin: number | null
}

const TAG = /(?:^|\s)#([\p{L}\p{N}][\p{L}\p{N}_-]*)/gu
const PRIORITY = /(?:^|\s)!([1-3])(?=\s|$)/u

/**
 * The trailing `(\d{1,2})` is what makes `~1h30` work.
 *
 * Without it the app could *print* an estimate it could not read back: durations
 * render as `1h30`, so that is the form people copy, and typing it produced a
 * task called "Thing ~1h30" with no estimate at all. The optional unit after it
 * takes `~1h30m`, the other common way to write the same thing.
 */
const ESTIMATE = /(?:^|\s)~(\d+(?:[.,]\d+)?)(m|min|h|hr)?(?:(\d{1,2})(?:m|min)?)?(?=\s|$)/iu

export function parseInput(raw: string): ParsedInput {
  let rest = raw

  const tags: string[] = []
  for (const [, tag] of raw.matchAll(TAG)) {
    const normalised = tag!.toLowerCase()
    if (!tags.includes(normalised)) tags.push(normalised)
  }
  rest = rest.replace(TAG, ' ')

  const priorityMatch = rest.match(PRIORITY)
  const priority = (priorityMatch ? Number(priorityMatch[1]) : 0) as Priority
  if (priorityMatch) rest = rest.replace(PRIORITY, ' ')

  const estimateMatch = rest.match(ESTIMATE)
  let estimateMin: number | null = null
  if (estimateMatch) {
    const amount = Number(estimateMatch[1]!.replace(',', '.'))
    const unit = estimateMatch[2]?.toLowerCase()
    const isHours = unit === 'h' || unit === 'hr'
    // Trailing minutes only mean anything after an hours unit: `1h30` is 90,
    // while a bare `~130` is 130 minutes and its digits are all one number.
    const trailing = isHours ? Number(estimateMatch[3] ?? 0) : 0
    estimateMin = Math.round(isHours ? amount * 60 + trailing : amount)
    rest = rest.replace(ESTIMATE, ' ')
  }

  return {
    title: rest.replace(/\s+/g, ' ').trim(),
    tags,
    priority,
    estimateMin,
  }
}

const LIST_MARK = /^\s*(?:(?:[-*+•–]|\d+[.)])\s+)?(?:\[([ xX]?)\]\s+)?/u

/**
 * The tasks of a pasted list, one per line, without its bullets, numbers and
 * check boxes. A box already ticked is not something left to do: it stays out.
 */
export function parseList(text: string): string[] {
  return text.split(/\r\n|[\n\r]/).flatMap((line) => {
    const mark = line.match(LIST_MARK)
    if (mark?.[1]?.toLowerCase() === 'x') return []
    const task = line.slice(mark?.[0].length ?? 0).trim()
    return parseInput(task).title === '' ? [] : [task]
  })
}

/** Renders a task back into quick-capture syntax, for editing what was parsed. */
export function formatInput(parsed: ParsedInput): string {
  return [
    parsed.title,
    ...parsed.tags.map((tag) => `#${tag}`),
    parsed.priority > 0 ? `!${parsed.priority}` : '',
    parsed.estimateMin === null ? '' : `~${parsed.estimateMin}m`,
  ]
    .filter(Boolean)
    .join(' ')
}
