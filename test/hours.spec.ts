import { describe, expect, it } from 'vitest'
import { displayHours, parseDays, parseHoursRange } from '../src/hours/index.js'

describe('parseHoursRange', () => {
  it('parses "8 am – 8 pm" into zero-padded 24-hour times', () => {
    expect(parseHoursRange('8 am – 8 pm')).toEqual({ opens: '08:00:00', closes: '20:00:00' })
  })

  it('parses compact ranges with minutes', () => {
    expect(parseHoursRange('9:30am-5:30pm')).toEqual({ opens: '09:30:00', closes: '17:30:00' })
    expect(parseHoursRange('9:30 am – 5:30 pm')).toEqual({ opens: '09:30:00', closes: '17:30:00' })
  })

  it('parses noon and midnight words', () => {
    expect(parseHoursRange('noon - 6pm')).toEqual({ opens: '12:00:00', closes: '18:00:00' })
    expect(parseHoursRange('12 am - 6 am')).toEqual({ opens: '00:00:00', closes: '06:00:00' })
    expect(parseHoursRange('midnight - 6am')).toEqual({ opens: '00:00:00', closes: '06:00:00' })
  })

  it('returns null for an ambiguous range without am/pm, never guessing', () => {
    expect(parseHoursRange('9–5')).toBeNull()
    expect(parseHoursRange('9-5')).toBeNull()
    expect(parseHoursRange('08:00-20:00')).toBeNull()
    expect(parseHoursRange('')).toBeNull()
    expect(parseHoursRange(null)).toBeNull()
    expect(parseHoursRange(undefined)).toBeNull()
    expect(parseHoursRange('13pm - 5pm')).toBeNull()
    expect(parseHoursRange('8:60am - 5pm')).toBeNull()
  })
})

describe('parseDays', () => {
  it('expands day ranges', () => {
    expect(parseDays('Mon–Fri')).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'])
    expect(parseDays('Mon-Sat')).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'])
    expect(parseDays('Monday - Friday')).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'])
  })

  it('maps Daily to the whole week', () => {
    expect(parseDays('Daily')).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])
  })

  it('maps comma-separated days in order', () => {
    expect(parseDays('Sat, Sun')).toEqual(['Saturday', 'Sunday'])
    expect(parseDays('Mon, Wed, Fri')).toEqual(['Monday', 'Wednesday', 'Friday'])
  })

  it('returns an empty list for unknown text', () => {
    expect(parseDays('')).toEqual([])
    expect(parseDays(null)).toEqual([])
    expect(parseDays('whenever')).toEqual([])
  })
})

describe('displayHours', () => {
  it('normalises dashes to a spaced en dash', () => {
    expect(displayHours('8 am - 8 pm')).toBe('8 am – 8 pm')
    expect(displayHours('9:30am-5:30pm')).toBe('9:30am – 5:30pm')
    expect(displayHours('Mon—Fri')).toBe('Mon – Fri')
    expect(displayHours('  8 am   –   8 pm  ')).toBe('8 am – 8 pm')
  })
})
