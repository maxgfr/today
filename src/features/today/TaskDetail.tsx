import { useState } from 'react'
import { useDispatch } from '../../store/context'
import type { Subtask, Task } from '../../domain/types'
import { isValidDayId } from '../../lib/date'
import { Slat } from './Slat'
import { Button, IconButton } from '../../ui/Button'
import { Icon } from '../../ui/Icon'

/**
 * One step. What is being typed is kept here as typed and saved along the way:
 * the stored title is trimmed and never empty, so a field showing the stored
 * one would swallow every space and refuse to be cleared.
 */
function Step({ taskId, step }: { taskId: string; step: Subtask }) {
  const dispatch = useDispatch()
  const [draft, setDraft] = useState<string | null>(null)

  return (
    <li className="group/step flex items-center gap-3 py-1">
      <Slat
        size="sm"
        done={step.done}
        label={step.done ? `Reopen step ${step.title}` : `Complete step ${step.title}`}
        onToggle={() => dispatch({ type: 'toggleSubtask', taskId, subtaskId: step.id })}
      />
      <input
        dir="auto"
        value={draft ?? step.title}
        onChange={(event) => {
          setDraft(event.target.value)
          dispatch({
            type: 'editSubtask',
            taskId,
            subtaskId: step.id,
            title: event.target.value,
          })
        }}
        onBlur={() => setDraft(null)}
        aria-label={`Step: ${step.title}`}
        className={`min-w-0 flex-1 py-0.5 text-left text-[0.95rem] pointer-coarse:text-base ${
          step.done ? 'text-ink-muted line-through decoration-accent' : 'text-ink'
        }`}
      />
      <IconButton
        icon="close"
        size={14}
        label={`Delete step ${step.title}`}
        onClick={() => dispatch({ type: 'deleteSubtask', taskId, subtaskId: step.id })}
        className="transition-opacity pointer-fine:opacity-0 group-hover/step:opacity-100 focus-visible:opacity-100"
      />
    </li>
  )
}

/**
 * What sits under a row when it is opened: steps and a note.
 *
 * Deliberately not a modal. Breaking a task into steps is thinking out loud
 * about the day, and interrupting the day to do it — dimming the board, taking
 * focus, requiring a dismissal — would make the smaller move feel like the
 * bigger one. The row grows instead.
 */
export function TaskDetail({ task }: { task: Task }) {
  const dispatch = useDispatch()
  const [draft, setDraft] = useState('')
  const [day, setDay] = useState(task.day)

  const addStep = () => {
    if (draft.trim() === '') return
    dispatch({ type: 'addSubtask', taskId: task.id, title: draft })
    setDraft('')
  }

  return (
    <div className="animate-rise border-t border-rule bg-sunken/60 px-4 py-4 sm:pl-[4.5rem]">
      <ul className="flex flex-col gap-1">
        {task.subtasks.map((subtask) => (
          <Step key={subtask.id} taskId={task.id} step={subtask} />
        ))}
      </ul>

      <div className="mt-1 flex items-center gap-3 py-1">
        <span className="flex size-5 shrink-0 items-center justify-center text-ink-muted">
          <Icon name="plus" size={14} />
        </span>
        <input
          dir="auto"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              addStep()
            }
          }}
          onBlur={addStep}
          placeholder="Add a step"
          aria-label="Add a step"
          className="min-w-0 flex-1 py-0.5 text-left text-[0.95rem] pointer-coarse:text-base"
        />
      </div>

      <label className="mt-3 block">
        <span className="board-label text-ink-muted">Note</span>
        <textarea
          dir="auto"
          value={task.notes}
          onChange={(event) =>
            dispatch({ type: 'setNotes', id: task.id, notes: event.target.value })
          }
          rows={task.notes.split('\n').length + 1}
          placeholder="Anything worth remembering about this one"
          className="mt-1.5 w-full resize-y border-l-2 border-rule py-1 pl-3 text-left text-[0.95rem] leading-relaxed focus:border-accent pointer-coarse:text-base"
        />
      </label>

      {/* The two things that otherwise take a drag in the week or a key on the
          row, neither of which a phone has. Both can be undone. */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3">
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={day}
            onChange={(event) => setDay(event.target.value)}
            aria-label="Day"
            className="tabular border-b border-rule py-1 text-[0.95rem] focus:border-accent pointer-coarse:text-base"
          />
          <Button
            className="px-3 py-1.5"
            disabled={!isValidDayId(day) || day === task.day}
            onClick={() =>
              dispatch({
                type: 'moveTask',
                id: task.id,
                toDay: day,
                toIndex: Number.POSITIVE_INFINITY,
              })
            }
          >
            Move
          </Button>
        </div>
        <Button
          variant="ghost"
          icon="trash"
          className="px-3 py-1.5"
          onClick={() => dispatch({ type: 'deleteTask', id: task.id })}
        >
          Delete task
        </Button>
      </div>
    </div>
  )
}
