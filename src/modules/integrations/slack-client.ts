import { Injectable } from '@nestjs/common';

/** Port: post one message to a Slack Incoming Webhook. */
export abstract class SlackClient {
  abstract post(webhookUrl: string, text: string): Promise<void>;
}

@Injectable()
export class FetchSlackClient extends SlackClient {
  async post(webhookUrl: string, text: string): Promise<void> {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    // Slack answers with a short code, e.g. "no_service" or "channel_is_archived".
    if (!res.ok)
      throw new Error(
        `${res.status} ${(await res.text().catch(() => '')).slice(0, 100)}`,
      );
  }
}
