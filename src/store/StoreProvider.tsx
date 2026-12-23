import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { canRedo, canUndo, historyReducer, initHistory } from '../domain/history'
import type { HistoryAction, HistoryState } from '../domain/history'
import { emptyState } from '../domain/types'
import { createWriter, loadState, type LoadProblem } from './persist'
import { DispatchContext, StoreContext, type StoreStatus } from './context'

const reduce = (state: HistoryState, action: HistoryAction) => historyReducer(state, action)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [history, rawDispatch] = useReducer(reduce, emptyState(), initHistory)
  const [status, setStatus] = useState<StoreStatus>('loading')
  const [persisted, setPersisted] = useState(true)
  const [saveFailed, setSaveFailed] = useState(false)

  const [problem, setProblem] = useState<LoadProblem | null>(null)

  const writer = useRef<ReturnType<typeof createWriter> | null>(null)
  /** False until the stored list is known, and while it must not be replaced. */
  const mayWrite = useRef(false)

  // Boot: read once, then hand control to the reducer.
  useEffect(() => {
    let cancelled = false
    const created = createWriter(
      () => setSaveFailed(true),
      () => setSaveFailed(false),
      (base, stored) => rawDispatch({ type: 'sync', base, stored }),
    )
    writer.current = created

    void loadState().then((result) => {
      if (cancelled) return
      rawDispatch({ type: 'hydrate', state: result.state })
      setPersisted(result.persisted)
      setProblem(result.problem ?? null)
      if (!result.problem) {
        created.loaded(result.state, result.revision)
        mayWrite.current = true
      }
      setStatus('ready')
    })

    return () => {
      cancelled = true
      created.close()
    }
  }, [])

  // Persist every change, but never write the empty pre-hydration state over
  // real data — that would delete everything on a slow first read.
  useEffect(() => {
    if (mayWrite.current) writer.current?.schedule(history.present)
  }, [history.present])

  // Closing the tab mid-sentence should still land the last keystroke.
  // `pagehide` fires on mobile backgrounding where `beforeunload` does not.
  useEffect(() => {
    const flush = () => {
      if (mayWrite.current) void writer.current?.flush()
    }
    const flushNow = () => {
      if (mayWrite.current) writer.current?.flushNow()
    }
    window.addEventListener('pagehide', flushNow)
    document.addEventListener('visibilitychange', flush)
    return () => {
      window.removeEventListener('pagehide', flushNow)
      document.removeEventListener('visibilitychange', flush)
    }
  }, [])

  const dispatch = useCallback((action: HistoryAction) => {
    // Replacing or deleting everything is the one way to write over a stored
    // list that could not be opened: the person asked for exactly that.
    if (action.type === 'importState' || action.type === 'clearAll') {
      mayWrite.current = true
      setProblem(null)
    }
    rawDispatch(action)
  }, [])

  const value = useMemo(
    () => ({
      state: history.present,
      status,
      canUndo: canUndo(history),
      canRedo: canRedo(history),
      persisted,
      saveFailed,
      problem,
    }),
    [history, status, persisted, saveFailed, problem],
  )

  return (
    <StoreContext value={value}>
      <DispatchContext value={dispatch}>{children}</DispatchContext>
    </StoreContext>
  )
}
