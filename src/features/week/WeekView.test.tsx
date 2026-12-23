import { act, render } from '@testing-library/react'
import type { DragEndEvent } from '@dnd-kit/core'
import { expect, it, vi } from 'vitest'
import { reducer } from '../../domain/reducer'
import { emptyState } from '../../domain/types'
import { DispatchContext, StoreContext } from '../../store/context'
import { WeekView } from './WeekView'

const board = vi.hoisted(() => ({ drop: undefined as ((event: DragEndEvent) => void) | undefined }))

vi.mock('@dnd-kit/core', async (original) => {
  const core = await original<typeof import('@dnd-kit/core')>()
  return {
    ...core,
    DndContext: (props: Parameters<typeof core.DndContext>[0]) => {
      board.drop = props.onDragEnd
      return <core.DndContext {...props} />
    },
  }
})

it('reads the day from the column, not from the id of the task it is dropped on', () => {
  const MONDAY = '2026-08-03'
  const added = reducer(emptyState(), {
    type: 'addTask',
    day: MONDAY,
    input: 'Alpha',
    now: '2026-08-03T09:00:00.000Z',
  })
  const [alpha] = Object.values(added.tasks)
  // An imported file can call a task anything.
  const bravo = { ...alpha!, id: 'day:project', title: 'Bravo', order: 2048 }
  const state = { ...added, tasks: { ...added.tasks, [bravo.id]: bravo } }
  const dispatch = vi.fn()
  render(
    <StoreContext
      value={{
        state,
        status: 'ready',
        canUndo: false,
        canRedo: false,
        persisted: true,
        saveFailed: false,
        problem: null,
      }}
    >
      <DispatchContext value={dispatch}>
        <WeekView anchor={MONDAY} today={MONDAY} />
      </DispatchContext>
    </StoreContext>,
  )
  act(() =>
    board.drop!({
      active: { id: alpha!.id },
      over: { id: bravo.id, data: { current: {} } },
    } as unknown as DragEndEvent),
  )

  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ toDay: MONDAY, toIndex: 1 }))
})
