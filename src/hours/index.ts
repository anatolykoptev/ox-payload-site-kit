/**
 * Parse the free-text opening hours sites actually publish ("8 am – 8 pm",
 * "Mon–Fri", ...) into values structured data can use.
 *
 * The parser is deliberately strict about meridiems: a range such as "9–5" could
 * mean 09:00–17:00, 21:00–05:00 or something else entirely, so it returns null
 * instead of guessing. See docs/t2-prior-art.md for why this is written here
 * rather than built on the `opening_hours` package.
 */

export interface HoursRange {
  opens: string
  closes: string
}

export type DayOfWeekName = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday'

const DAY_NAMES: readonly DayOfWeekName[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const DAY_INDEX: Readonly<Record<string, number>> = {
  mon: 0,
  monday: 0,
  tue: 1,
  tues: 1,
  tuesday: 1,
  wed: 2,
  wednesday: 2,
  thu: 3,
  thur: 3,
  thurs: 3,
  thursday: 3,
  fri: 4,
  friday: 4,
  sat: 5,
  saturday: 5,
  sun: 6,
  sunday: 6,
}

const pad2 = (value: number): string => String(value).padStart(2, '0')

const formatTime = (hour: number, minute: number): string => `${pad2(hour)}:${pad2(minute)}:00`

const TIME_TOKEN = String.raw`(?:noon|midnight|(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?)`
const SINGLE_TIME_PATTERN = new RegExp(`^${TIME_TOKEN}$`, 'i')
const RANGE_PATTERN = new RegExp(String.raw`^(?<opens>${TIME_TOKEN})\s*(?:-|–|—|\bto\b)\s*(?<closes>${TIME_TOKEN})$`, 'i')

/** Parse one side of a range ("8 am", "9:30pm", "noon", "midnight"); null when unclear. */
const parseTimeSide = (side: string): string | null => {
  const text = side.trim().toLowerCase()
  if (text === 'noon') return formatTime(12, 0)
  if (text === 'midnight') return formatTime(0, 0)

  const match = SINGLE_TIME_PATTERN.exec(text)
  if (!match) return null

  const hour = Number(match[1])
  const minute = match[2] === undefined ? 0 : Number(match[2])
  if (hour < 1 || hour > 12 || minute > 59) return null

  const hour24 = match[3] === 'a' ? hour % 12 : (hour % 12) + 12
  return formatTime(hour24, minute)
}

/**
 * Parse a range such as "8 am – 8 pm" or "9:30am-5:30pm" into schema.org
 * `opens`/`closes` times. Returns null for text with no unambiguous range,
 * including ranges without am/pm ("9–5"), which are never guessed.
 */
export function parseHoursRange(text: string | null | undefined): HoursRange | null {
  if (!text) return null

  const match = RANGE_PATTERN.exec(text.trim())
  if (!match) return null

  const opens = parseTimeSide(match.groups?.opens ?? '')
  const closes = parseTimeSide(match.groups?.closes ?? '')
  if (opens === null || closes === null) return null

  return { opens, closes }
}

const DAY_TOKEN_ALIASES = Object.keys(DAY_INDEX)
  .sort((a, b) => b.length - a.length || a.localeCompare(b))
  .map((alias) => alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
const DAY_TOKEN = `(?:${DAY_TOKEN_ALIASES.join('|')})`
const DAY_RANGE_PATTERN = new RegExp(String.raw`\b(${DAY_TOKEN})\.?(?!\w)\s*(?:-|–|—)\s*\b(${DAY_TOKEN})\.?(?!\w)`, 'gi')
const DAY_SINGLE_PATTERN = new RegExp(String.raw`\b(${DAY_TOKEN})\.?(?!\w)`, 'gi')

const dayIndexOf = (token: string): number | undefined => DAY_INDEX[token.toLowerCase()]

const daysInRange = (start: number, end: number, into: DayOfWeekName[], seen: Set<DayOfWeekName>): void => {
  const count = ((end - start + 7) % 7) + 1
  for (let offset = 0; offset < count; offset += 1) {
    const name = DAY_NAMES[(start + offset) % 7] as DayOfWeekName
    if (!seen.has(name)) {
      seen.add(name)
      into.push(name)
    }
  }
}

const daysInText = (text: string, into: DayOfWeekName[], seen: Set<DayOfWeekName>): void => {
  for (const match of text.matchAll(DAY_SINGLE_PATTERN)) {
    const index = dayIndexOf(match[1] ?? '')
    if (index === undefined) continue
    const name = DAY_NAMES[index] as DayOfWeekName
    if (!seen.has(name)) {
      seen.add(name)
      into.push(name)
    }
  }
}

/**
 * Map day text such as "Mon–Fri", "Mon-Sat", "Daily" or "Sat, Sun" to schema.org
 * `DayOfWeek` names, in the order they appear. Unknown text yields an empty list.
 */
export function parseDays(text: string | null | undefined): DayOfWeekName[] {
  if (!text?.trim()) return []

  const days: DayOfWeekName[] = []
  const seen = new Set<DayOfWeekName>()

  let cursor = 0
  for (const match of text.matchAll(DAY_RANGE_PATTERN)) {
    const start = dayIndexOf(match[1] ?? '')
    const end = dayIndexOf(match[2] ?? '')
    if (start === undefined || end === undefined) continue
    daysInText(text.slice(cursor, match.index), days, seen)
    daysInRange(start, end, days, seen)
    cursor = match.index + match[0].length
  }
  daysInText(text.slice(cursor), days, seen)

  if (days.length > 0) return days

  const lowered = text.toLowerCase()
  if (/\b(?:daily|every\s+day|all\s+days)\b/.test(lowered)) return [...DAY_NAMES]
  if (/\bweekdays?\b/.test(lowered)) return ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']
  if (/\bweekends?\b/.test(lowered)) return ['Saturday', 'Sunday']
  return []
}

/** Normalise whitespace and every dash kind in displayed hours to " – " (en dash). */
export function displayHours(text: string | null | undefined): string {
  if (!text) return ''
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/(\S)\s*[-–—]\s*(\S)/g, '$1 – $2')
}
