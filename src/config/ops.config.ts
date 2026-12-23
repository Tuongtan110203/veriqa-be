import { registerAs } from '@nestjs/config';

/** Running Veriqa: the time zone of the daily digest and of "today" in alerts; background checks on or off. */
export const opsConfig = registerAs('ops', () => ({
  timeZone: process.env.OPS_TIME_ZONE?.trim() || 'Asia/Ho_Chi_Minh',
  /** The mailbox the public contact form writes to. */
  contactEmail: process.env.CONTACT_EMAIL?.trim() || 'veriqa1102@gmail.com',
  /** Digest and alert checks run on a timer; off under Jest (tests call them). */
  background: process.env.NODE_ENV !== 'test',
}));

export type OpsConfig = ReturnType<typeof opsConfig>;
