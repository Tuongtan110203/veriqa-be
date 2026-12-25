import { Injectable } from '@nestjs/common';

export type LiveActivity = {
  phase: 'opening' | 'thinking' | 'acting';
  /** what is being done, e.g. `Clicked "Save"`; empty unless acting */
  label: string;
  /** where on the screen, 0–1 */
  point: { x: number; y: number } | null;
};
export type LiveView = {
  /** send back as `after` to get only what is newer */
  seq: number;
  /** JPEG, base64; null when the picture is the one sent before */
  frame: string | null;
  /** the page it is on; null until one is open */
  url: string | null;
  activity: LiveActivity;
};
/** Starts sending pictures (JPEG, base64) and returns how to stop. */
export type CastSource = (
  onFrame: (jpeg: string) => void,
) => Promise<() => Promise<void>>;

/** How long a request waits for something new. */
const WAIT_MS = 10_000;
/** Without a viewer for this long the browser stops sending pictures. */
const IDLE_MS = 15_000;

/** What one running exploration shows right now. Only the newest picture is kept, in memory. */
export class LiveScreen {
  private seq = 0;
  private frame: string | null = null;
  private frameSeq = 0;
  private url: string | null = null;
  private activity: LiveActivity = {
    phase: 'opening',
    label: '',
    point: null,
  };
  private readonly waiting = new Set<() => void>();
  private source: CastSource | null = null;
  private casting: Promise<(() => Promise<void>) | null> | null = null;
  private idle: NodeJS.Timeout | null = null;
  private watched = false;
  private closed = false;

  constructor(private readonly idleMs = IDLE_MS) {}

  /** The browser is open: pictures can be asked for from now on. */
  attach(source: CastSource) {
    this.source = source;
    if (this.watched) this.cast();
  }

  /** The page the browser is on, without its secrets (safeUrl). */
  at(url: string) {
    if (url === this.url) return;
    this.url = url;
    this.changed();
  }

  say(
    phase: LiveActivity['phase'],
    label = '',
    point: LiveActivity['point'] = null,
  ) {
    this.activity = { phase, label, point };
    this.changed();
  }

  /** What is newer than `after`; waits a while for it, then answers with what there is. */
  async next(after: number, waitMs = WAIT_MS): Promise<LiveView> {
    this.keepAlive();
    // after a restart of the numbers (another exploration) everything is new
    const from = after > this.seq ? 0 : after;
    if (this.seq <= from && from > 0 && !this.closed)
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.waiting.delete(done);
          resolve();
        };
        const timer = setTimeout(done, waitMs);
        this.waiting.add(done);
      });
    this.keepAlive();
    return {
      seq: this.seq,
      frame: this.frameSeq > from ? this.frame : null,
      url: this.url,
      activity: this.activity,
    };
  }

  async close() {
    this.closed = true;
    this.source = null;
    if (this.idle) clearTimeout(this.idle);
    for (const done of [...this.waiting]) done();
    await this.stop();
  }

  /** Someone is watching: pictures cost the server time, so they are only taken then. */
  private keepAlive() {
    if (this.closed) return;
    this.watched = true;
    this.cast();
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      this.watched = false;
      void this.stop();
    }, this.idleMs);
    this.idle.unref();
  }

  private cast() {
    if (this.casting || !this.source) return;
    // a site that cannot be shown is still explored
    this.casting = this.source((jpeg) => {
      this.frame = jpeg;
      this.frameSeq = this.seq + 1;
      this.changed();
    }).catch(() => null);
  }

  private async stop() {
    const casting = this.casting;
    this.casting = null;
    const end = await casting;
    await end?.().catch(() => undefined);
  }

  private changed() {
    this.seq++;
    for (const done of [...this.waiting]) done();
  }
}

/** The explorations running on this server, for people who watch them. */
@Injectable()
export class LiveScreens {
  private readonly screens = new Map<string, LiveScreen>();

  open(sessionId: string) {
    const screen = new LiveScreen();
    screen.say('opening');
    this.screens.set(sessionId, screen);
    return screen;
  }

  get(sessionId: string) {
    return this.screens.get(sessionId);
  }

  async close(sessionId: string) {
    const screen = this.screens.get(sessionId);
    this.screens.delete(sessionId);
    await screen?.close();
  }
}
