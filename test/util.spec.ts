import { describe, expect, it } from 'vitest'
import { nonBlank, orNull } from '../src/util/index.js'

describe('orNull', () => {
  it('trims non-blank strings and turns blank or missing values into null', () => {
    expect(orNull('  value  ')).toBe('value')
    expect(orNull('   ')).toBeNull()
    expect(orNull('')).toBeNull()
    expect(orNull(null)).toBeNull()
    expect(orNull(undefined)).toBeNull()
  })
})

describe('nonBlank', () => {
  it('keeps only rows whose selected text fields are all non-blank', () => {
    const rows = [
      { label: 'First', summary: 'Complete' },
      { label: ' ', summary: 'Blank label' },
      { label: 'Missing summary', summary: undefined },
      { label: 'Null summary', summary: null },
    ]

    expect(nonBlank(rows, (row) => [row.label, row.summary])).toEqual([{ label: 'First', summary: 'Complete' }])
    expect(nonBlank(undefined, (row: { label?: string }) => [row.label])).toEqual([])
    expect(nonBlank(null, (row: { label?: string }) => [row.label])).toEqual([])
  })
})
