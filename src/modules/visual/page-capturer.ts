/** Port: opens a website in a browser, signs in, and takes screenshots of pages. Tests swap it for a fake. */

export type CaptureTarget = {
  id: string;
  name: string;
  url: string;
  width: number;
  fullPage: boolean;
  waitMs: number;
  /** false = a page shown before signing in (the login page): captured first, as a visitor sees it */
  signedIn: boolean;
};

export type CaptureLogin = {
  url: string;
  username: string;
  password: string;
  usernameSelector: string | null;
  passwordSelector: string | null;
  submitSelector: string | null;
};

export type CaptureOutcome = {
  target: CaptureTarget;
  /** the PNG; missing when `error` says why */
  png?: Buffer;
  error?: string;
};

export type CaptureJob = {
  login: CaptureLogin | null;
  targets: CaptureTarget[];
};

/** The whole job cannot go on (the site refused the sign-in, the browser is missing). Shown to the user as is. */
export class CaptureError extends Error {}

export abstract class PageCapturer {
  /** Reports each page as soon as it has been captured, so progress can be shown. */
  abstract capture(
    job: CaptureJob,
    onShot: (outcome: CaptureOutcome) => Promise<void>,
  ): Promise<void>;
}
