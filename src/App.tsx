import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { StoreProvider } from './store/StoreProvider'
import { useAppState, useDispatch, useStore } from './store/context'
import { useToday } from './app/useToday'
import { useRoute, navigate } from './app/router'
import { useThemeEffect } from './app/theme'
import { useShortcuts } from './app/shortcuts'
import { needsTriage } from './domain/reducer'
import { noFilters, type Filters } from './domain/selectors'
import { addDays } from './lib/date'
import { requestPersistence } from './lib/idb'
import { TodayView } from './features/today/TodayView'
import type { CaptureHandle } from './features/today/Capture'
import { TriageTray } from './features/triage/TriageTray'
import { WeekView } from './features/week/WeekView'
import { StatsView } from './features/stats/StatsView'
import { SettingsView } from './features/settings/SettingsView'
import { CommandPalette, type Command } from './features/palette/CommandPalette'
import { HelpPanel } from './features/help/HelpPanel'
import { UpdatePrompt } from './features/pwa/UpdatePrompt'
import { IconButton } from './ui/Button'
import { Icon } from './ui/Icon'

const PROBLEMS = {
  unreadable:
    'Your saved list could not be read. Nothing has been changed on this device, and what you write now will not be saved. Reload the page to try again.',
  'unknown-format':
    'Your saved list is in a form this version of Today cannot read, most likely from a newer one. It has been left untouched, and what you write now will not be saved. Reload the page to update.',
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="mb-6 flex items-start gap-2.5 border-2 border-accent px-4 py-3 text-[0.9375rem]"
    >
      <span className="mt-0.5 shrink-0 text-accent">
        <Icon name="offline" size={16} />
      </span>
      <span>{children}</span>
    </p>
  )
}

function Board() {
  const state = useAppState()
  const dispatch = useDispatch()
  const { status, canUndo, canRedo, saveFailed, problem } = useStore()

  const today = useToday()
  const route = useRoute(today)

  const [filters, setFilters] = useState<Filters>(noFilters)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const capture = useRef<CaptureHandle>(null)

  /**
   * Undo is invisible to anyone who cannot see the list redraw, so it says what
   * it did. The counter is what makes a repeated `⌘Z` announce again: a live
   * region only speaks when its text actually changes.
   */
  const [announcement, setAnnouncement] = useState('')
  const announce = useCallback((text: string) => {
    setAnnouncement((previous) => `${text}${previous.endsWith('​') ? '' : '​'}`)
  }, [])

  const undo = useCallback(() => {
    dispatch({ type: 'undo' })
    announce('Undone')
  }, [dispatch, announce])

  const redo = useCallback(() => {
    dispatch({ type: 'redo' })
    announce('Redone')
  }, [dispatch, announce])

  useThemeEffect(state.settings.theme)

  const day = route.name === 'today' ? route.day : today

  // Ask once, after the first real interaction has had time to happen, for the
  // browser not to evict the only copy of the user's data.
  useEffect(() => {
    if (status === 'ready') void requestPersistence()
  }, [status])

  // Recurring instances appear when a day is actually opened — never behind
  // your back, and never backfilled onto days already gone. A repeat added or
  // imported a moment ago counts too, and so does one an undo took back.
  useEffect(() => {
    if (status !== 'ready' || day < today) return
    dispatch({ type: 'materialise', day, now: new Date().toISOString() })
  }, [status, day, today, dispatch, state.templates, state.settings.lastMaterialisedDay])

  const goToDay = useCallback((target: string) => navigate({ name: 'today', day: target }), [])

  // The capture field only exists on the day view, so from anywhere else the
  // wish to write is remembered until that view is there.
  const wantsCapture = useRef(false)
  const writeTask = useCallback(() => {
    if (capture.current) return capture.current.focus()
    wantsCapture.current = true
    goToDay(today)
  }, [goToDay, today])

  // Coming back from an overlay, the keyboard returns to the button that opened
  // it. Without scrolling: it sits at the foot of the page.
  const previousRoute = useRef(route.name)
  useEffect(() => {
    const from = previousRoute.current
    previousRoute.current = route.name
    if (route.name !== 'today') return
    if (wantsCapture.current) {
      wantsCapture.current = false
      capture.current?.focus()
    } else if (from !== 'today') {
      document.querySelector<HTMLElement>(`[data-opens="${from}"]`)?.focus({ preventScroll: true })
    }
  }, [route])

  const commands = useMemo<Command[]>(
    () => [
      {
        id: 'new',
        label: 'Write a new task',
        icon: 'plus',
        keys: 'N',
        run: () => {
          goToDay(today)
          // After the palette has handed the focus back.
          setTimeout(writeTask, 0)
        },
      },
      {
        id: 'week',
        label: 'Open the week',
        icon: 'week',
        keys: 'W',
        run: () => navigate({ name: 'week', anchor: day }),
      },
      {
        id: 'stats',
        label: 'Open stats',
        icon: 'stats',
        keys: 'S',
        run: () => navigate({ name: 'stats' }),
      },
      {
        id: 'settings',
        label: 'Open settings',
        icon: 'settings',
        keys: ',',
        run: () => navigate({ name: 'settings' }),
      },
      {
        id: 'today',
        label: 'Go to today',
        icon: 'arrowRight',
        keys: 'T',
        run: () => goToDay(today),
      },
      {
        id: 'tomorrow',
        label: 'Go to tomorrow',
        icon: 'chevronRight',
        run: () => goToDay(addDays(today, 1)),
      },
      {
        id: 'yesterday',
        label: 'Go to yesterday',
        icon: 'chevronLeft',
        run: () => goToDay(addDays(today, -1)),
      },
      {
        id: 'undo',
        label: 'Undo',
        icon: 'undo',
        keys: '⌘Z',
        run: undo,
      },
      {
        id: 'redo',
        label: 'Redo',
        icon: 'redo',
        keys: '⇧⌘Z',
        run: redo,
      },
      {
        id: 'theme',
        label: `Switch to ${state.settings.theme === 'dark' ? 'light' : 'dark'} theme`,
        icon: state.settings.theme === 'dark' ? 'sun' : 'moon',
        run: () =>
          dispatch({ type: 'setTheme', theme: state.settings.theme === 'dark' ? 'light' : 'dark' }),
      },
      {
        id: 'help',
        label: 'Show the keyboard map',
        icon: 'keyboard',
        keys: '?',
        run: () => setHelpOpen(true),
      },
    ],
    [day, today, goToDay, writeTask, dispatch, undo, redo, state.settings.theme],
  )

  useShortcuts(
    useMemo(
      () => ({
        openPalette: () => setPaletteOpen(true),
        focusCapture: writeTask,
        undo,
        redo,
        openWeek: () => navigate({ name: 'week', anchor: day }),
        openStats: () => navigate({ name: 'stats' }),
        openSettings: () => navigate({ name: 'settings' }),
        toggleHelp: () => setHelpOpen((open) => !open),
        previousDay: () => goToDay(addDays(day, -1)),
        nextDay: () => goToDay(addDays(day, 1)),
        goToToday: () => goToDay(today),
      }),
      [day, today, goToDay, writeTask, undo, redo],
    ),
  )

  if (status === 'loading') {
    return <div className="min-h-dvh" aria-busy="true" />
  }

  // Commands, the key map and what undo announces work on every surface.
  const everywhere = (
    <>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {paletteOpen && (
        <CommandPalette
          commands={commands}
          onClose={() => setPaletteOpen(false)}
          onOpenTask={goToDay}
        />
      )}
      {helpOpen && <HelpPanel onClose={() => setHelpOpen(false)} />}
    </>
  )

  if (route.name !== 'today') {
    return (
      <>
        {route.name === 'week' && <WeekView anchor={route.anchor} today={today} />}
        {route.name === 'stats' && <StatsView today={today} />}
        {route.name === 'settings' && <SettingsView today={today} />}
        {everywhere}
      </>
    )
  }

  const showTriage = day === today && needsTriage(state, today)

  return (
    // `my-auto` rather than `justify-center`: a short day sits in the optical
    // centre of the screen instead of clinging to the top with half the viewport
    // empty below it, and a long one still scrolls from the top without the
    // clipping that centred flex children are famous for.
    <div className="flex min-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom))] flex-col">
      <div className="mx-auto my-auto w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
        {saveFailed && (
          <Alert>
            Storage for this site is full, so your latest changes will be lost on reload. Export
            JSON from Settings to keep them.
          </Alert>
        )}
        {problem && <Alert>{PROBLEMS[problem]}</Alert>}

        {showTriage && <TriageTray today={today} />}

        <TodayView
          day={day}
          today={today}
          filters={filters}
          onFiltersChange={setFilters}
          captureRef={capture}
        />

        {/* Navigation lives under the board, not over it: on this screen the day
          is the subject and everything here is a way to leave it. */}
        <nav
          aria-label="Elsewhere"
          className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4"
        >
          <div className="flex items-center gap-1">
            <IconButton
              icon="chevronLeft"
              label="Previous day"
              onClick={() => goToDay(addDays(day, -1))}
            />
            {day !== today ? (
              <button
                type="button"
                onClick={() => goToDay(today)}
                className="board-label px-2 py-2 text-accent underline underline-offset-4 hover:no-underline"
              >
                Back to today
              </button>
            ) : (
              <span className="board-label px-2 py-2 text-ink-muted">Today</span>
            )}
            <IconButton
              icon="chevronRight"
              label="Next day"
              onClick={() => goToDay(addDays(day, 1))}
            />
          </div>

          <div className="flex flex-wrap items-center sm:gap-1">
            <IconButton icon="undo" label="Undo" disabled={!canUndo} onClick={undo} />
            <IconButton icon="redo" label="Redo" disabled={!canRedo} onClick={redo} />
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-rule" />
            <IconButton
              icon="search"
              label="Commands and search"
              onClick={() => setPaletteOpen(true)}
            />
            <IconButton
              icon="week"
              label="Week"
              data-opens="week"
              onClick={() => navigate({ name: 'week', anchor: day })}
            />
            <IconButton
              icon="stats"
              label="Stats"
              data-opens="stats"
              onClick={() => navigate({ name: 'stats' })}
            />
            <IconButton
              icon="settings"
              label="Settings"
              data-opens="settings"
              onClick={() => navigate({ name: 'settings' })}
            />
            <IconButton icon="keyboard" label="Keyboard map" onClick={() => setHelpOpen(true)} />
          </div>
        </nav>

        <p className="mt-6 flex items-center gap-2 text-[0.75rem] text-ink-muted">
          <Icon name="shield" size={13} />
          Stored in this browser only. Nothing is sent anywhere.
        </p>
      </div>
      {everywhere}
    </div>
  )
}

export function App() {
  return (
    <StoreProvider>
      <Board />
      <UpdatePrompt />
    </StoreProvider>
  )
}
