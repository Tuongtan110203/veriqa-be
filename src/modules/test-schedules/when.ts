/** "At 01:00 in Ho Chi Minh City, Monday to Friday" → the next moment that is. Pure, no I/O. */
export type When = {
  /** HH:MM, a local time in the zone */
  atTime: string;
  timezone: string;
  /** 1 = Monday … 7 = Sunday */
  days: number[];
};

type Local = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

function localTime(at: Date, timeZone: string): Local {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at);
  const n = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: n('year'),
    month: n('month'),
    day: n('day'),
    hour: n('hour'),
    minute: n('minute'),
  };
}

const asUtc = (l: Local) =>
  Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute);

/** The moment a clock in the zone shows this time (an hour skipped by daylight saving: the one after it). */
function momentOf(local: Local, timeZone: string): Date {
  const wanted = asUtc(local);
  const offset = (ms: number) => asUtc(localTime(new Date(ms), timeZone)) - ms;
  const first = wanted - offset(wanted);
  return new Date(wanted - offset(first));
}

export function nextAt(when: When, after = new Date()): Date {
  const [hour, minute] = when.atTime.split(':').map(Number);
  const today = localTime(after, when.timezone);
  for (let d = 0; d <= 8; d++) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + d));
    if (!when.days.includes(date.getUTCDay() || 7)) continue;
    const at = momentOf(
      {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
        hour,
        minute,
      },
      when.timezone,
    );
    if (at > after) return at;
  }
  throw new Error('A schedule needs at least one day.');
}
