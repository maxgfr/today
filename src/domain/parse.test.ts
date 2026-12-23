import { describe, expect, it } from 'vitest'
import { formatInput, parseInput, parseList } from './parse'

describe('parseList', () => {
  it('takes one task per line, without bullets, numbers and boxes', () => {
    const text =
      'Water the plants\n- Call the bank #admin !1\r\n* [ ] Buy bread\n\n  • Read\n3. Ship it ~2h\n#tag\n'
    expect(parseList(text)).toEqual([
      'Water the plants',
      'Call the bank #admin !1',
      'Buy bread',
      'Read',
      'Ship it ~2h',
    ])
  })

  it('leaves out what is already ticked, and keeps a line that only looks like a list', () => {
    expect(parseList('- [x] Done\n[X] Done too\n-5 degrees: cover the tap\n2 eggs')).toEqual([
      '-5 degrees: cover the tap',
      '2 eggs',
    ])
  })
})

describe('parseInput', () => {
  it('keeps a plain title untouched', () => {
    expect(parseInput('Call the bank')).toEqual({
      title: 'Call the bank',
      tags: [],
      priority: 0,
      estimateMin: null,
    })
  })

  it('pulls markers out of the title', () => {
    expect(parseInput('Ship the deploy workflow #dev !1 ~45m')).toEqual({
      title: 'Ship the deploy workflow',
      tags: ['dev'],
      priority: 1,
      estimateMin: 45,
    })
  })

  it('collects several tags and lowercases them', () => {
    const parsed = parseInput('Review PR #Dev #Urgent')
    expect(parsed.tags).toEqual(['dev', 'urgent'])
    expect(parsed.title).toBe('Review PR')
  })

  it('does not repeat a tag written twice', () => {
    expect(parseInput('Thing #work #work').tags).toEqual(['work'])
  })

  it('reads hours as minutes', () => {
    expect(parseInput('Deep work ~2h').estimateMin).toBe(120)
    expect(parseInput('Deep work ~1.5h').estimateMin).toBe(90)
    expect(parseInput('Deep work ~1,5h').estimateMin).toBe(90)
  })

  it('treats a bare number as minutes', () => {
    expect(parseInput('Standup ~15').estimateMin).toBe(15)
    expect(parseInput('Long thing ~130').estimateMin).toBe(130)
  })

  it('reads back the form it prints', () => {
    // The UI renders 90 minutes as "1h30", so that is what people type.
    expect(parseInput('Deep work ~1h30').estimateMin).toBe(90)
    expect(parseInput('Deep work ~1h30').title).toBe('Deep work')
    expect(parseInput('Deep work ~2h05').estimateMin).toBe(125)
  })

  it('reads minutes written with their unit after the hours', () => {
    expect(parseInput('Deep work ~1h30m').estimateMin).toBe(90)
    expect(parseInput('Deep work ~1h30m').title).toBe('Deep work')
    expect(parseInput('Deep work ~2h05min').estimateMin).toBe(125)
  })

  it('leaves a mid-word hash alone', () => {
    // "issue#42" is a reference, not a tag.
    expect(parseInput('Fix issue#42').tags).toEqual([])
    expect(parseInput('Fix issue#42').title).toBe('Fix issue#42')
  })

  it('ignores a priority marker that is not 1-3', () => {
    expect(parseInput('Thing !9').priority).toBe(0)
    expect(parseInput('Thing !9').title).toBe('Thing !9')
  })

  it('accepts unicode tags', () => {
    expect(parseInput('Réunion #équipe').tags).toEqual(['équipe'])
  })

  it('returns an empty title when there is nothing but markers', () => {
    expect(parseInput('  #tag !2  ').title).toBe('')
  })

  it('collapses the whitespace left behind by stripping markers', () => {
    expect(parseInput('Buy #shopping milk').title).toBe('Buy milk')
  })
})

describe('formatInput', () => {
  it('round-trips through parseInput', () => {
    const original = 'Ship the deploy workflow #dev !1 ~45m'
    expect(formatInput(parseInput(original))).toBe(original)
  })

  it('omits markers that are unset', () => {
    expect(formatInput({ title: 'Plain', tags: [], priority: 0, estimateMin: null })).toBe('Plain')
  })
})
