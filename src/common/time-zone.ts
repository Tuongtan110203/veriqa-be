import { ValidateBy } from 'class-validator';

/** A time zone the runtime knows (IANA name, e.g. Asia/Ho_Chi_Minh). */
export function isTimeZone(v: unknown): boolean {
  if (typeof v !== 'string' || v.length < 1 || v.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

export const IsTimeZone = () =>
  ValidateBy({
    name: 'isTimeZone',
    validator: {
      validate: isTimeZone,
      defaultMessage: () =>
        'timezone must be an IANA time zone such as Asia/Ho_Chi_Minh',
    },
  });
