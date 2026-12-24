import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyState, type AppState, type Task } from './domain/types'
import { addDays, today } from './lib/date'
import { installFakeDisk } from './test/fakeDisk'

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: () => ({ needRefresh: [false, () => {}], updateServiceWorker: () => {} }),
}))

const KEY = 'app-state'
const DAY = today()

const task = (id: string, title: string, extra: Partial<Task> = {}): Task => ({
  id,
  title,
  notes: '',
  status: 'open',
  day: DAY,
  order: 1024,
  priority: 0,
  tags: [],
  subtasks: [],
  estimateMin: null,
  createdAt: '2026-08-03T09:00:00.000Z',
  completedAt: null,
  carriedFrom: null,
  seriesId: null,
  ...extra,
})

const list = (tasks: Task[], extra: Partial<AppState> = {}): AppState => ({
  ...emptyState(),
  tasks: Object.fromEntries(tasks.map((entry) => [entry.id, entry])),
  ...extra,
})

const daily = {
  templates: {
    t: {
      id: 't',
      title: 'Stretch',
      priority: 0,
      tags: [],
      rule: { kind: 'daily' },
      startDay: DAY,
      active: true,
      createdAt: '2026-08-03T09:00:00.000Z',
    },
  },
} satisfies Partial<AppState>

let disk: ReturnType<typeof installFakeDisk>

const stored = () => disk.data.get(KEY) as AppState
const titles = () =>
  Object.values(stored()?.tasks ?? {})
    .filter((entry) => entry.status !== 'dropped')
    .map((entry) => entry.title)
    .sort()

/** Each call is a tab of its own: separate modules, one shared disk. */
async function openTab(hash = '') {
  window.location.hash = hash
  vi.resetModules()
  const { App } = await import('./App')
  const view = render(<App />)
  await waitFor(() => expect(view.container.querySelector('h1')).not.toBeNull())
  return within(view.container)
}

/** The page is gone, with every write it had not handed over; a new one opens. */
async function reopened() {
  disk.pageClosed = true
  await settled()
  cleanup()
  disk.pageClosed = false
  return openTab()
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 350))
const write = async (tab: Awaited<ReturnType<typeof openTab>>, text: string) =>
  userEvent.type(tab.getByLabelText('Add a task'), `${text}{Enter}`)

const importFile = (tab: Awaited<ReturnType<typeof openTab>>, contents: unknown) => {
  const text = JSON.stringify(contents)
  const file = new File([text], 'today.json', { type: 'application/json' })
  file.text = () => Promise.resolve(text)
  return userEvent.upload(tab.getByLabelText(/^Choose a Today export/), file)
}

beforeEach(() => {
  disk = installFakeDisk()
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false
  }
  Element.prototype.scrollIntoView ??= () => {}
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('keeping what was written', () => {
  it('keeps the tasks another tab saved', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha')]))
    const first = await openTab()
    const second = await openTab()

    await write(first, 'From the first')
    await settled()
    await write(second, 'From the second')
    await settled()

    expect(titles()).toEqual(['Alpha', 'From the first', 'From the second'])
    await waitFor(() => first.getByRole('button', { name: 'From the second' }))
  })

  it('does not bring back a task another tab deleted, nor undo its work', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha'), task('b', 'Bravo', { order: 2048 })]))
    const first = await openTab()
    const second = await openTab()

    await write(second, 'Mine')
    await settled()
    fireEvent.keyDown(first.getByRole('button', { name: 'Complete Alpha' }), { key: 'Backspace' })
    await settled()
    await userEvent.click(second.getByRole('button', { name: 'Undo' }))
    await settled()

    expect(titles()).toEqual(['Bravo'])
  })

  it('stores the last change when the page closes at once', async () => {
    const tab = await openTab()
    await write(tab, 'Last thought')
    fireEvent(window, new Event('pagehide'))
    await Promise.resolve()
    const next = await reopened()

    await next.findByRole('button', { name: 'Last thought' })
  })

  it('closes without writing over what another tab had just saved', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha')]))
    const tab = await openTab()
    // Saved elsewhere; the news has not reached this tab yet.
    disk.data.set(KEY, list([task('a', 'Alpha'), task('b', 'From the other')]))
    disk.data.set(`${KEY}:revision`, 'other')
    await write(tab, 'Last thought')
    fireEvent(window, new Event('pagehide'))
    await Promise.resolve()
    const next = await reopened()

    await next.findByRole('button', { name: 'Last thought' })
    next.getByRole('button', { name: 'From the other' })
  })

  it('keeps what a page left when it closed over what was saved here before', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha')]))
    const tab = await openTab()
    await write(tab, 'Bravo')
    await write(tab, 'Charlie')
    await settled()
    // Another tab deletes one of them, renames the other, and closes before it could save.
    const base = stored()
    const [bravo, charlie] = ['Bravo', 'Charlie'].map((title) =>
      Object.values(base.tasks).find((entry) => entry.title === title)!,
    )
    const { [bravo!.id]: _deleted, ...rest } = base.tasks
    const state = { ...base, tasks: { ...rest, [charlie!.id]: { ...charlie!, title: 'Renamed' } } }
    disk.data.set(`${KEY}:closing:1`, { base, state })
    await write(tab, 'Delta')
    await settled()

    expect(titles()).toEqual(['Alpha', 'Delta', 'Renamed'])
  })

  it('keeps both sides when a tab with an older version of the app saves', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha')]))
    const tab = await openTab()
    await write(tab, 'Mine')
    await settled()
    // That version writes everything it knows, over everything, unannounced.
    disk.data.set(KEY, list([task('a', 'Alpha'), task('b', 'Theirs')]))
    await write(tab, 'More')
    await settled()

    expect(titles()).toEqual(['Alpha', 'Mine', 'More', 'Theirs'])
  })

  it('says so when the browser refuses to delete everything', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha')]))
    const tab = await openTab('#/settings')
    await userEvent.click(tab.getByRole('button', { name: 'Delete everything' }))
    disk.failingWrites = 99
    await userEvent.click(tab.getByRole('button', { name: /^Yes, delete/ }))
    await settled()

    expect(tab.queryByText(/Everything is gone/)).toBeNull()
    tab.getByText(/refused to delete/)
  })

  it('leaves a list saved by a newer version alone, and says so', async () => {
    const newer = { ...list([task('a', 'Alpha')]), version: 2 }
    disk.data.set(KEY, newer)
    const tab = await openTab()
    await write(tab, 'Written meanwhile')
    await settled()

    expect(stored()).toEqual(newer)
    expect(tab.getByRole('alert').textContent).toMatch(/will not be saved/)
  })

  it('does not replace a list it failed to read', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha')]))
    disk.failingReads = 9
    const tab = await openTab()
    disk.failingReads = 0
    await write(tab, 'Written meanwhile')
    await settled()

    expect(titles()).toEqual(['Alpha'])
  })
})

describe('importing', () => {
  it('refuses a JSON file that is not a list, instead of emptying the app', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha')]))
    const tab = await openTab('#/settings')
    await importFile(tab, { name: 'something', version: '1.0.0' })
    await settled()

    expect(titles()).toEqual(['Alpha'])
    tab.getByText(/does not look like a Today export/)
  })

  it('asks before replacing, and can put the old list back', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha')]))
    const tab = await openTab('#/settings')
    await importFile(tab, list([task('z', 'Zulu'), task('y', '')]))
    await settled()
    expect(titles()).toEqual(['Alpha'])
    tab.getByText(/holds 1 task, and 1 damaged/)

    await userEvent.click(tab.getByRole('button', { name: 'Replace my list' }))
    await settled()
    expect(titles()).toEqual(['Zulu'])

    await userEvent.click(tab.getByRole('button', { name: 'Put back what was here' }))
    await settled()
    expect(titles()).toEqual(['Alpha'])
  })

  it('lets someone who only has repeats export and delete them', async () => {
    const weekdays = [(new Date().getDay() + 3) % 7]
    const later = { t: { ...daily.templates.t, rule: { kind: 'weekly' as const, weekdays } } }
    disk.data.set(KEY, list([], { templates: later }))
    const tab = await openTab('#/settings')

    for (const name of ['Export JSON', 'Delete everything']) {
      expect(tab.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(false)
    }
  })
})

describe('the day', () => {
  it('becomes the next one at midnight, and shows what was left', async () => {
    vi.useFakeTimers({ now: new Date(2026, 7, 3, 23, 59, 30), shouldAdvanceTime: true })
    disk.data.set(KEY, list([task('a', 'Alpha', { day: '2026-08-03' })]))
    const tab = await openTab()
    const before = tab.getByRole('heading', { level: 1 }).textContent
    await act(() => vi.advanceTimersByTimeAsync(40_000))

    expect(tab.getByRole('heading', { level: 1 }).textContent).not.toBe(before)
    tab.getByText(/Left over/)
  })
})

describe('completing', () => {
  it('files two tasks completed in quick succession under Done', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha'), task('b', 'Bravo', { order: 2048 })]))
    const tab = await openTab()
    fireEvent.click(tab.getByRole('button', { name: 'Complete Alpha' }))
    fireEvent.click(tab.getByRole('button', { name: 'Complete Bravo' }))

    await waitFor(() => expect(tab.getAllByRole('button', { name: 'Put back' })).toHaveLength(2))
  })
})

describe('repeats', () => {
  it('shows a repeat added in Settings on today without a reload', async () => {
    const tab = await openTab('#/settings')
    await userEvent.type(tab.getByLabelText('New repeat'), 'Stretch')
    await userEvent.click(tab.getByLabelText('Daily'))
    await userEvent.click(tab.getByRole('button', { name: 'Add repeat' }))
    await settled()

    expect(titles()).toEqual(['Stretch'])
  })

  it('keeps today’s instance deleted after a reload', async () => {
    disk.data.set(KEY, list([], daily))
    const tab = await openTab()
    fireEvent.keyDown(tab.getByRole('button', { name: 'Complete Stretch' }), { key: 'Backspace' })
    await settled()
    cleanup()
    await openTab()
    await settled()

    expect(titles()).toEqual([])
  })

  it('writes one instance when two tabs open the same day', async () => {
    disk.data.set(KEY, list([], daily))
    await Promise.all([openTab(), openTab()])
    await settled()
    await settled()

    expect(titles()).toEqual(['Stretch'])
  })
})

describe('editing', () => {
  it('takes off a tag, a priority and an estimate that were removed from the text', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha', { tags: ['dev'], priority: 1, estimateMin: 30 })]))
    const tab = await openTab()
    await userEvent.click(tab.getByRole('button', { name: 'Alpha' }))
    await userEvent.clear(tab.getByLabelText('Edit Alpha'))
    await userEvent.type(tab.getByLabelText('Edit Alpha'), 'Alpha{Enter}')
    await settled()

    expect(stored().tasks.a).toMatchObject({ tags: [], priority: 0, estimateMin: null })
  })

  it('leaves a title alone when it was opened and closed unchanged', async () => {
    disk.data.set(KEY, list([task('a', 'Compare !2 and !3', { priority: 1 })]))
    const tab = await openTab()
    await userEvent.click(tab.getByRole('button', { name: 'Compare !2 and !3' }))
    await userEvent.type(tab.getByLabelText(/^Edit/), '{Enter}')
    await settled()

    expect(stored().tasks.a).toMatchObject({ title: 'Compare !2 and !3', priority: 1 })
  })

  it('accepts spaces in a step, and lets it be cleared and written again', async () => {
    disk.data.set(
      KEY,
      list([task('a', 'Alpha', { subtasks: [{ id: 's', title: 'Buy', done: false }] })]),
    )
    const tab = await openTab()
    await userEvent.click(tab.getByLabelText('Show details of Alpha'))
    const step = tab.getByLabelText<HTMLInputElement>(/^Step:/)
    await userEvent.type(step, ' oat milk')
    expect(step.value).toBe('Buy oat milk')

    await userEvent.clear(step)
    expect(step.value).toBe('')
    await userEvent.type(step, 'Sell')
    await settled()
    expect(stored().tasks.a!.subtasks[0]!.title).toBe('Sell')
  })

  it('makes a pasted list as many tasks, which one undo takes back', async () => {
    const tab = await openTab()
    const field = tab.getByLabelText('Add a task')
    const paste = (text: string) =>
      fireEvent.paste(field, { clipboardData: { getData: () => text } })
    // A single line is left to the field, even copied with its line break.
    expect(paste('Alpha\n')).toBe(true)
    expect(tab.queryByRole('button', { name: 'Alpha' })).toBeNull()

    expect(paste('- Alpha #home\n- Bravo\n- [x] Charlie')).toBe(false)
    expect(tab.queryByRole('button', { name: 'Alpha' })).not.toBeNull()
    expect(tab.queryByRole('button', { name: 'Bravo' })).not.toBeNull()
    expect(tab.queryByRole('button', { name: 'Charlie' })).toBeNull()

    fireEvent.keyDown(field, { key: 'z', ctrlKey: true })
    expect(tab.queryByRole('button', { name: 'Alpha' })).toBeNull()
    expect(tab.queryByRole('button', { name: 'Bravo' })).toBeNull()
  })

  it('leaves undo to the field while a new task is being written', async () => {
    const tab = await openTab()
    await write(tab, 'Alpha')
    await userEvent.type(tab.getByLabelText('Add a task'), 'Bra')
    fireEvent.keyDown(tab.getByLabelText('Add a task'), { key: 'z', ctrlKey: true })
    expect(tab.queryByRole('button', { name: 'Alpha' })).not.toBeNull()

    // Once the field is empty again, undo is about the list.
    await userEvent.clear(tab.getByLabelText('Add a task'))
    fireEvent.keyDown(tab.getByLabelText('Add a task'), { key: 'z', ctrlKey: true })
    expect(tab.queryByRole('button', { name: 'Alpha' })).toBeNull()
  })

  it('moves and deletes a task from its details, without a drag or a key', async () => {
    disk.data.set(KEY, list([task('a', 'Alpha'), task('b', 'Bravo', { order: 2048 })]))
    const tab = await openTab()
    await userEvent.click(tab.getByLabelText('Show details of Alpha'))
    fireEvent.change(tab.getByLabelText('Day'), { target: { value: addDays(DAY, 1) } })
    await userEvent.click(tab.getByRole('button', { name: 'Move' }))
    await userEvent.click(tab.getByLabelText('Show details of Bravo'))
    await userEvent.click(tab.getByRole('button', { name: 'Delete task' }))
    await settled()

    expect(Object.values(stored().tasks).map((entry) => [entry.title, entry.day])).toEqual([
      ['Alpha', addDays(DAY, 1)],
    ])
  })
})

describe('the theme command', () => {
  it('leaves the dark theme that the system chose', async () => {
    const inSystem = window.matchMedia
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
      ...inSystem(query),
      matches: query.includes('dark'),
    }))
    const tab = await openTab()
    expect(document.documentElement.dataset.theme).toBe('dark')

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    await userEvent.type(tab.getByRole('combobox', { hidden: true }), 'theme{Enter}')
    expect(document.documentElement.dataset.theme).toBe('light')
  })
})

describe('the keyboard away from the day', () => {
  it('opens the commands from the week, and Escape closes only them', async () => {
    const tab = await openTab('#/week')
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    const field = tab.getByRole('combobox', { hidden: true })
    fireEvent.keyDown(field, { key: 'Escape' })

    expect(tab.queryByRole('combobox', { hidden: true })).toBeNull()
    expect(tab.getByRole('heading', { level: 1 }).textContent).toBe('Week')
  })

  it('keeps the focus on a control that changes the screen it is on', async () => {
    const tab = await openTab('#/stats')
    const button = tab.getByRole('button', { name: 'Previous week' })
    button.focus()
    await userEvent.click(button)
    expect(document.activeElement).toBe(button)
  })

  it('gives the focus back to the button that opened an overlay', async () => {
    const tab = await openTab()
    await userEvent.click(tab.getByRole('button', { name: 'Stats' }))
    await waitFor(() => tab.getByRole('heading', { name: 'Stats' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() =>
      expect(document.activeElement).toBe(tab.getByRole('button', { name: 'Stats' })),
    )
  })
})
