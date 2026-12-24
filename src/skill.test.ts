// @vitest-environment node
/// <reference types="node" />
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { reducer } from './domain/reducer'
import { currentStreak } from './domain/selectors'
import { emptyState, type AppState, type Task } from './domain/types'
import { addDays, today as todayId } from './lib/date'

/** The command line of `skills/today`, which has to do what the app does. */
const SCRIPT = join(process.cwd(), 'skills/today/scripts/today.mjs')

let folder: string
let file: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'today-'))
  file = join(folder, 'today.json')
})
afterEach(() => rmSync(folder, { recursive: true, force: true }))

const today = todayId()
const yesterday = addDays(today, -1)

const task = (id: string, day: string, more: Partial<Task> = {}): Task => ({
  id,
  title: 'Water the plants',
  notes: '',
  status: 'open',
  day,
  order: 1024,
  priority: 0,
  tags: [],
  subtasks: [],
  estimateMin: null,
  createdAt: '2026-08-01T08:00:00.000Z',
  completedAt: null,
  carriedFrom: null,
  seriesId: null,
  ...more,
})

const listOf = (...tasks: Task[]): AppState => ({
  ...emptyState(),
  tasks: Object.fromEntries(tasks.map((one) => [one.id, one])),
})

const write = (content: object) => writeFileSync(file, JSON.stringify(content))
const read = () => JSON.parse(readFileSync(file, 'utf8')) as AppState & { exportedAt: string }
const run = (...args: string[]) =>
  execFileSync(process.execPath, [SCRIPT, ...args, '--file', file], { encoding: 'utf8' })

describe('the command line', () => {
  it('says when the file was last touched', () => {
    write({ app: 'today', exportedAt: '2026-08-03T10:00:00.000Z', ...listOf() })
    run('add', 'Call the bank')
    expect(read().exportedAt > '2026-08-03T10:00:00.000Z').toBe(true)
  })

  it('carries what is left over, not the task of the same name written for today', () => {
    write(listOf(task('old', yesterday), task('new', today)))
    run('carry', 'plants', 'drop')
    expect(read().tasks).toMatchObject({ old: { status: 'dropped' }, new: { status: 'open' } })
  })

  it('drops everything left over only when told `all`', () => {
    write(listOf(task('old', yesterday), task('older', addDays(today, -2))))
    expect(() => run('carry', 'drop')).toThrow('today carry all drop')
    expect(read().tasks).toMatchObject({ old: { status: 'open' }, older: { status: 'open' } })

    run('carry', 'all', 'drop')
    expect(read().tasks).toMatchObject({ old: { status: 'dropped' }, older: { status: 'dropped' } })
  })

  it('keeps only the record of a deleted repeat, like the app', () => {
    const repeat = {
      id: 'daily',
      title: 'Water the plants',
      rule: { kind: 'daily' as const },
      startDay: yesterday,
      active: true,
      createdAt: '2026-08-01T08:00:00.000Z',
      tags: ['home'],
      priority: 1 as const,
    }
    const state = {
      ...listOf(
        task(`daily:${today}`, today, {
          title: 'Water the plants of Ann',
          notes: 'The key is under the mat',
          subtasks: [{ id: 's', title: 'Balcony', done: true }],
          tags: ['home'],
          priority: 1,
          estimateMin: 20,
          carriedFrom: yesterday,
          seriesId: 'daily',
        }),
      ),
      templates: { daily: repeat },
    }
    write(state)
    run('rm', 'plants')
    expect(read().tasks).toEqual(reducer(state, { type: 'deleteTask', id: `daily:${today}` }).tasks)
  })

  it('counts a streak of more than a year', () => {
    const state = listOf(
      ...Array.from({ length: 400 }, (_, i) =>
        task(`t${i}`, addDays(today, -i), { status: 'done' }),
      ),
    )
    write(state)
    expect(currentStreak(state, today)).toBe(400)
    expect(run('stats')).toContain('400 day streak')
  })
})
