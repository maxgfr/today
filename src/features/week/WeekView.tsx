import { useMemo, useState } from 'react'
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useAppState, useDispatch } from '../../store/context'
import { dayProgress, tasksForDay } from '../../domain/selectors'
import { addDays, formatShortWeekday, fromDayId, startOfWeek, weekDays } from '../../lib/date'
import { navigate } from '../../app/router'
import type { Task } from '../../domain/types'
import { Overlay } from '../../ui/Overlay'
import { IconButton } from '../../ui/Button'
import { Slat } from '../today/Slat'
import { PriorityMark } from '../today/TaskMeta'

/**
 * The concourse: seven boards side by side.
 *
 * This exists to answer one question — is Thursday already full? — and to let
 * you move something off today without deciding it is abandoned. It is
 * deliberately thinner than the day view: no inline editing, no details, no
 * capture. Anything more would make it somewhere to work, and there is only one
 * of those.
 */

const WeekTask = ({ task }: { task: Task }) => {
  const dispatch = useDispatch()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
  })
  const done = task.status === 'done'

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`border-b border-rule last:border-b-0 ${isDragging ? 'opacity-30' : ''}`}
    >
      <div className="flex items-start gap-2 px-2 py-2">
        <Slat
          size="sm"
          done={done}
          label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
          onToggle={() =>
            dispatch({ type: 'toggleTask', id: task.id, now: new Date().toISOString() })
          }
        />
        {/* The mark goes under the title: beside it, a column of a seventh of the page
            is left too narrow for a word, and splits it. */}
        <div className="flex min-w-0 flex-1 flex-col items-start">
          <button
            type="button"
            {...attributes}
            {...listeners}
            dir="auto"
            aria-label={`Move ${task.title} to another day`}
            className={`w-full cursor-grab py-1 text-left text-[0.8125rem] leading-snug wrap-anywhere select-none active:cursor-grabbing ${
              done ? 'text-ink-muted line-through decoration-accent' : 'text-ink'
            }`}
          >
            {task.title}
          </button>
          <PriorityMark priority={task.priority} />
        </div>
      </div>
    </li>
  )
}

function DayColumn({ day, today }: { day: string; today: string }) {
  const state = useAppState()
  const tasks = useMemo(() => tasksForDay(state, day), [state, day])
  const progress = dayProgress(state, day)
  const { setNodeRef, isOver } = useDroppable({ id: `day:${day}`, data: { day } })

  const isToday = day === today

  return (
    <div className="flex min-w-0 flex-col">
      <button
        type="button"
        onClick={() => navigate({ name: 'today', day })}
        className={`flex items-baseline justify-between gap-2 border-b-2 px-2 pb-1.5 text-left transition-colors ${
          isToday ? 'border-accent text-accent' : 'border-rule-strong text-ink hover:text-accent'
        }`}
      >
        <span className="board-label">{formatShortWeekday(day)}</span>
        <span className="board-label tabular text-ink-muted">{fromDayId(day).getDate()}</span>
      </button>

      <div
        ref={setNodeRef}
        className={`min-h-32 flex-1 border-b border-rule transition-colors ${
          isOver ? 'bg-accent-wash' : ''
        }`}
      >
        <SortableContext
          items={tasks.map((task) => task.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul>
            {tasks.map((task) => (
              <WeekTask key={task.id} task={task} />
            ))}
          </ul>
        </SortableContext>
      </div>

      {progress.total > 0 && (
        <p className="board-quantity px-2 pt-1.5 text-ink-muted">
          {progress.done}/{progress.total}
        </p>
      )}
    </div>
  )
}

export function WeekView({ anchor, today }: { anchor: string; today: string }) {
  const state = useAppState()
  const dispatch = useDispatch()
  const [week, setWeek] = useState(() => startOfWeek(anchor))

  const days = useMemo(() => weekDays(week), [week])

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    // A finger has to scroll this rail as well, so it picks a task up by resting
    // on it; moving at once stays a scroll.
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return

    const id = String(active.id)

    // Dropped on empty space in a column: append to that day. Asked of the
    // column and not read from the id, since the id of a task can be anything.
    const toDay = over.data.current?.day as string | undefined
    if (toDay !== undefined) {
      dispatch({ type: 'moveTask', id, toDay, toIndex: tasksForDay(state, toDay).length })
      return
    }

    // Dropped on another task: take its place.
    const overTask = state.tasks[String(over.id)]
    if (!overTask || overTask.id === id) return

    // Counted with the moved task still in place, as on the day view: moving
    // down inside a day has to land after the task it was dropped on.
    const siblings = tasksForDay(state, overTask.day)
    dispatch({
      type: 'moveTask',
      id,
      toDay: overTask.day,
      toIndex: Math.max(
        0,
        siblings.findIndex((task) => task.id === overTask.id),
      ),
    })
  }

  return (
    <Overlay
      title="Week"
      onClose={() => navigate({ name: 'today', day: today })}
      actions={
        <div className="flex items-center gap-1">
          <IconButton
            icon="chevronLeft"
            label="Previous week"
            onClick={() => setWeek(addDays(week, -7))}
          />
          <IconButton
            icon="chevronRight"
            label="Next week"
            onClick={() => setWeek(addDays(week, 7))}
          />
        </div>
      }
    >
      <p className="board-label mb-5 text-ink-muted">
        Drag anything onto another day. Pick a day to open it.
        <span className="hidden pointer-coarse:inline"> Hold a task to pick it up.</span>
      </p>

      <DndContext sensors={sensors} collisionDetection={closestCorners} onDragEnd={onDragEnd}>
        {/* Seven columns on a wide screen; a horizontal rail on a phone, where
            seven columns of task titles would be seven columns of nothing. */}
        <div className="-mx-5 grid snap-x snap-mandatory auto-cols-[minmax(11rem,1fr)] grid-flow-col gap-4 overflow-x-auto px-5 pb-2 sm:mx-0 sm:grid-flow-row sm:grid-cols-7 sm:gap-3 sm:overflow-visible sm:px-0">
          {days.map((day) => (
            <div key={day} className="snap-start">
              <DayColumn day={day} today={today} />
            </div>
          ))}
        </div>
      </DndContext>
    </Overlay>
  )
}
