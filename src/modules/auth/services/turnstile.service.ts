import { Injectable } from '@nestjs/common';
import { AuthErrors } from '../auth.errors';

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const VERIFY_TIMEOUT_MS = 8_000;

@Injectable()
export class TurnstileService {
  private get secretKey(): string {
    return (process.env.TURNSTILE_SECRET_KEY ?? '').trim();
  }

  get enabled(): boolean {
    return this.secretKey.length > 0;
  }

  /** Verifies a Cloudflare Turnstile token when TURNSTILE_SECRET_KEY is configured. */
  async verify(token?: string, remoteIp?: string): Promise<void> {
    if (!this.enabled) return;

    const trimmed = token?.trim();
    if (!trimmed) {
      throw AuthErrors.captchaRequired();
    }

    const body = new URLSearchParams({
      secret: this.secretKey,
      response: trimmed,
    });
    if (remoteIp) body.set('remoteip', remoteIp);

    let ok = false;
    try {
      const res = await fetch(VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
      });
      if (res.ok) {
        const data = (await res.json()) as { success?: boolean };
        ok = data.success === true;
      }
    } catch {
      ok = false;
    }

    if (!ok) {
      throw AuthErrors.captchaFailed();
    }
  }
}
