/**
 * Export and import.
 *
 * The claim "your data is yours" is only worth something if you can walk away
 * with it. The export is plain, indented JSON — readable in any text editor,
 * diffable, and re-importable here or parseable anywhere else. No proprietary
 * envelope, no compression, no obfuscation.
 *
 * The download is built from a Blob and an object URL: no server round trip,
 * nothing crosses the network to produce the file.
 */

import { migrate } from '../store/migrate'
import { today } from './date'
import type { AppState } from '../domain/types'

export type ExportFile = AppState & {
  exportedAt: string
  app: 'today'
}

export function serialise(state: AppState, now = new Date()): string {
  const file: ExportFile = { app: 'today', exportedAt: now.toISOString(), ...state }
  return JSON.stringify(file, null, 2)
}

export type ImportResult =
  | {
      ok: true
      state: AppState
      taskCount: number
      /** Rows too damaged to keep. */ skipped: number
    }
  | { ok: false; reason: string }

/** Records held by a file, whether it stores them as an array or by id. */
const count = (value: unknown): number =>
  typeof value === 'object' && value !== null ? Object.keys(value).length : 0

/**
 * Stricter than `migrate`, because the answer replaces everything: plenty of
 * JSON files have a `version`, and none of them should empty someone's list.
 */
const isExport = (file: unknown): file is { tasks: object; templates?: unknown } =>
  typeof file === 'object' &&
  file !== null &&
  'tasks' in file &&
  typeof file.tasks === 'object' &&
  file.tasks !== null &&
  (!('app' in file) || file.app === 'today')

export function deserialise(text: string): ImportResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'That file is not valid JSON.' }
  }

  const state = isExport(parsed) ? migrate(parsed) : null
  if (!isExport(parsed) || state === null) {
    return {
      ok: false,
      reason: 'That does not look like a Today export, or it came from a newer version.',
    }
  }

  const taskCount = count(state.tasks)
  const skipped = count(parsed.tasks) + count(parsed.templates) - taskCount - count(state.templates)
  return { ok: true, state, taskCount, skipped }
}

export function downloadJson(contents: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }))
  const link = document.createElement('a')

  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()

  // Revoking immediately can race the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const exportFilename = (day = today()): string => `today-backup-${day}.json`

export function exportState(state: AppState): void {
  downloadJson(serialise(state), exportFilename())
}

export function readFileText(file: File): Promise<string> {
  return file.text()
}
