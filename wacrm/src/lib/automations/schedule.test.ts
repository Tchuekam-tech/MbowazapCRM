import { describe, expect, it } from 'vitest'
import { isTimeZone, latestDueSlot, parseSchedule, wallClock } from './schedule'

const at = (iso: string) => new Date(iso)
const due = (schedule: string, now: string, zone?: string) =>
  latestDueSlot(schedule, zone, at(now))?.toISOString() ?? null

describe('parseSchedule', () => {
  it.each(['09:00', '9:05', '* * * * *', '0 9 * * 1-5', '*/15 8-18 * * *', '0 0 1,15 * *', '5/20 * * * 7'])(
    'accepts %s',
    (s) => expect(parseSchedule(s)).not.toBeNull(),
  )
  it.each(['', '24:00', '9:60', 'daily', '0 9 * *', '60 * * * *', '0 9 * * 8', '*/0 * * * *', '5-1 * * * *', '0 9 * * MON', null, 9])(
    'rejects %s',
    (s) => expect(parseSchedule(s)).toBeNull(),
  )
})

describe('latestDueSlot', () => {
  it('finds the slot within its minute and just after, not before', () => {
    expect(due('09:00', '2026-03-02T09:00:30Z')).toBe('2026-03-02T09:00:00.000Z')
    expect(due('09:00', '2026-03-02T09:07:00Z')).toBe('2026-03-02T09:00:00.000Z')
    expect(due('09:00', '2026-03-02T08:59:59Z')).toBeNull()
    expect(due('09:00', '2026-03-02T09:30:00Z')).toBeNull()
  })

  it('reads the time in the automation time zone, across daylight saving', () => {
    expect(due('09:00', '2026-01-15T08:00:00Z', 'Africa/Douala')).toBe('2026-01-15T08:00:00.000Z')
    expect(due('09:00', '2026-01-15T08:00:00Z', 'Europe/Paris')).toBe('2026-01-15T08:00:00.000Z')
    expect(due('09:00', '2026-07-15T07:00:00Z', 'Europe/Paris')).toBe('2026-07-15T07:00:00.000Z')
    expect(due('09:00', '2026-07-15T08:00:00Z', 'Europe/Paris')).toBeNull()
  })

  it('applies weekdays, and either day field when both are set', () => {
    expect(due('0 9 * * 1-5', '2026-03-02T09:00:00Z')).not.toBeNull() // Monday
    expect(due('0 9 * * 1-5', '2026-03-01T09:00:00Z')).toBeNull() // Sunday
    expect(due('0 9 * * 7', '2026-03-01T09:00:00Z')).not.toBeNull()
    expect(due('0 9 15 * 0', '2026-03-01T09:00:00Z')).not.toBeNull()
    expect(due('0 9 15 * 0', '2026-04-15T09:00:00Z')).not.toBeNull()
    expect(due('0 9 15 * 0', '2026-04-14T09:00:00Z')).toBeNull()
  })

  it('treats an unknown zone as UTC', () => {
    expect(isTimeZone('Mars/Base')).toBe(false)
    expect(due('09:00', '2026-03-02T09:00:00Z', 'Mars/Base')).not.toBeNull()
    expect(wallClock(at('2026-03-02T00:00:00Z'))).toEqual({ minute: 0, hour: 0, day: 2, month: 3, weekday: 1 })
  })
})
