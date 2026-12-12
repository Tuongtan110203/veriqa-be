import { Injectable, Logger } from '@nestjs/common';

export type FinishedRun = { projectId: string; runId: string; failed: number };
type Listener = (run: FinishedRun) => Promise<unknown>;

/** Lets other modules react to a finished CI run without executions depending on them. */
@Injectable()
export class RunEvents {
  private readonly log = new Logger(RunEvents.name);
  private readonly listeners: Listener[] = [];

  onCiRunFinished(listener: Listener) {
    this.listeners.push(listener);
  }

  /** Not awaited by the caller: the CI job must not wait for, or fail because of, what follows. */
  ciRunFinished(run: FinishedRun) {
    for (const listener of this.listeners)
      void listener(run).catch((e: unknown) =>
        this.log.warn(`After run ${run.runId}: ${String(e)}`),
      );
  }
}
