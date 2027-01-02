// When a `time_based` automation is due. Schedules are "HH:mm" (daily) or a
// five-field cron expression, read in the automation's own time zone.

const FIELDS = [
  { min: 0, max: 59 }, // minute
  { min: 0, max: 23 }, // hour
  { min: 1, max: 31 }, // day of month
  { min: 1, max: 12 }, // month
  { min: 0, max: 7 }, // day of week, Sunday = 0 or 7
] as const

interface Schedule {
  /** Allowed values per field, in FIELDS order. */
  allowed: Set<number>[]
  /** Cron ORs the two day fields when both are restricted. */
  eitherDay: boolean
}

function parseField(text: string, { min, max }: { min: number; max: number }): Set<number> | null {
  const values = new Set<number>()
  for (const part of text.split(',')) {
    const m = part.match(/^(?:\*|(\d{1,2})(?:-(\d{1,2}))?)(?:\/(\d{1,2}))?$/)
    if (!m) return null
    const step = m[3] ? Number(m[3]) : 1
    const from = m[1] === undefined ? min : Number(m[1])
    const to = m[2] !== undefined ? Number(m[2]) : m[1] === undefined || m[3] ? max : from
    if (step < 1 || from < min || to > max || from > to) return null
    for (let v = from; v <= to; v += step) values.add(v)
  }
  return values
}

/** The parsed schedule, or null when the text isn't one. */
export function parseSchedule(text: unknown): Schedule | null {
  if (typeof text !== 'string') return null
  const daily = text.trim().match(/^(\d{1,2}):(\d{2})$/)
  const fields = (daily ? `${Number(daily[2])} ${Number(daily[1])} * * *` : text.trim()).split(/\s+/)
  if (fields.length !== FIELDS.length) return null
  const allowed: Set<number>[] = []
  for (const [i, field] of fields.entries()) {
    const values = parseField(field, FIELDS[i])
    if (!values) return null
    allowed.push(values)
  }
  if (allowed[4].has(7)) allowed[4].add(0)
  return { allowed, eitherDay: !fields[2].startsWith('*') && !fields[4].startsWith('*') }
}

export function isTimeZone(value: unknown): value is string {
  if (typeof value !== 'string' || !value) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

interface WallClock {
  minute: number
  hour: number
  day: number
  month: number
  weekday: number
}

/** What a clock on the wall in `timeZone` shows (UTC when it isn't a zone). */
export function wallClock(at: Date, timeZone?: string): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: isTimeZone(timeZone) ? timeZone : 'UTC',
    hourCycle: 'h23',
    minute: 'numeric',
    hour: 'numeric',
    day: 'numeric',
    month: 'numeric',
    weekday: 'short',
  }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return {
    minute: Number(get('minute')),
    hour: Number(get('hour')),
    day: Number(get('day')),
    month: Number(get('month')),
    weekday: WEEKDAYS.indexOf(get('weekday')),
  }
}

const MINUTE_MS = 60_000
/** A tick later than this has missed the slot; it isn't made up for. */
const CATCH_UP_MINUTES = 15

/** Start of the latest minute the schedule names, up to `now`; null when none is recent. */
export function latestDueSlot(schedule: unknown, timeZone: string | undefined, now: Date): Date | null {
  const parsed = parseSchedule(schedule)
  if (!parsed) return null
  const [minutes, hours, days, months, weekdays] = parsed.allowed
  const current = Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS
  for (let back = 0; back <= CATCH_UP_MINUTES; back += 1) {
    const slot = new Date(current - back * MINUTE_MS)
    const at = wallClock(slot, timeZone)
    const dayOk = parsed.eitherDay
      ? days.has(at.day) || weekdays.has(at.weekday)
      : days.has(at.day) && weekdays.has(at.weekday)
    if (minutes.has(at.minute) && hours.has(at.hour) && months.has(at.month) && dayOk) return slot
  }
  return null
}
