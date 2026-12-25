import type { CastSource } from './live-screens';

/** Port: a browser the explorer drives step by step. Tests swap it for a fake. */

export type ExplorerElement = {
  id: number;
  /** link, button, textbox, password, checkbox, select… */
  role: string;
  name: string;
  value?: string;
  /** link target */
  href?: string;
  options?: string[];
  disabled?: boolean;
};

export type BrowserSignal = {
  kind: 'bug' | 'console_error';
  severity: 'high' | 'medium';
  title: string;
  page: string;
  evidence: string;
};

export type Observation = {
  url: string;
  title: string;
  /** visible text, cut short */
  text: string;
  elements: ExplorerElement[];
  /** errors the browser saw since the last observation */
  signals: BrowserSignal[];
};

export type BrowserAction =
  | { type: 'click'; element: number }
  | { type: 'fill'; element: number; value: string }
  | { type: 'select'; element: number; value: string }
  | { type: 'goto'; url: string }
  | { type: 'back' };

export type ActionResult = {
  /** why it failed or was stopped; null when it went through */
  problem: string | null;
};

export type Shot = {
  png: Buffer;
  /** where the element is on the screenshot, 0–1 */
  point: { x: number; y: number } | null;
};

export type ExplorerOpen = {
  url: string;
  login: { url: string; username: string; password: string } | null;
};

export interface ExplorerPage {
  observe(): Promise<Observation>;
  /** The screen as it is now; `element` marks what is about to be used. */
  shot(element?: number): Promise<Shot>;
  act(action: BrowserAction): Promise<ActionResult>;
  /** Pictures of the screen for people who watch, only when it changes. */
  cast: CastSource;
  close(): Promise<void>;
}

export abstract class ExplorerBrowser {
  /** Signs in (if asked) and opens the start page. Throws CaptureError with a user-facing message. */
  abstract open(input: ExplorerOpen): Promise<ExplorerPage>;
}
