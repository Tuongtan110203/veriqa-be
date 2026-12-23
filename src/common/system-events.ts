/**
 * What went wrong on the server, for the admin site's "System errors" page: a server error (5xx), mail that did
 * not leave, a webhook refused or not understood, an AI job that failed. Code anywhere reports here without
 * depending on a module; the ops module plugs the writer in at boot. Never throws, never waits.
 */
export type SystemEventKind = 'http' | 'mail' | 'webhook' | 'job';

export interface SystemEvent {
  kind: SystemEventKind;
  message: string;
  details?: Record<string, unknown>;
}

let sink: ((e: SystemEvent) => void) | null = null;

export function setSystemEventSink(fn: ((e: SystemEvent) => void) | null) {
  sink = fn;
}

export function reportSystemEvent(e: SystemEvent) {
  try {
    sink?.({ ...e, message: e.message.slice(0, 1000) });
  } catch {
    // reporting must never break what reported
  }
}
