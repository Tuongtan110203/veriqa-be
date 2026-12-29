import { Injectable, Logger } from '@nestjs/common';

type Listener = (projectId: string) => Promise<unknown>;

/** Lets other modules react to imported test cases without test management depending on them. */
@Injectable()
export class ImportEvents {
  private readonly log = new Logger(ImportEvents.name);
  private readonly listeners: Listener[] = [];

  onCasesImported(listener: Listener) {
    this.listeners.push(listener);
  }

  /** The import is saved by now: a listener that fails must not make it look failed. */
  async casesImported(projectId: string) {
    for (const listener of this.listeners)
      await listener(projectId).catch((e: unknown) =>
        this.log.warn(`After an import into ${projectId}: ${String(e)}`),
      );
  }
}
