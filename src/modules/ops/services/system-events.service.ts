import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import {
  setSystemEventSink,
  type SystemEvent,
} from '../../../common/system-events';
import { OpsRepository } from '../repositories/ops.repository';

/** Keeps what went wrong on the server (reported through `reportSystemEvent`) for the admin site. */
@Injectable()
export class SystemEventsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('SystemEvents');

  constructor(private readonly repo: OpsRepository) {}

  onModuleInit() {
    setSystemEventSink((e) => this.record(e));
  }

  onModuleDestroy() {
    setSystemEventSink(null);
  }

  /** Written in the background: a failure here only goes to the log. */
  record(e: SystemEvent) {
    void this.repo
      .insertEvent({
        kind: e.kind,
        message: e.message,
        details: JSON.parse(JSON.stringify(e.details ?? {})) as Record<
          string,
          unknown
        >,
      })
      .catch((err: unknown) =>
        this.log.warn(`System event not saved: ${String(err)}`),
      );
  }

  list(
    f: { kind: string; q: string; days: number },
    p: { page: number; pageSize: number },
  ) {
    return this.repo.events(f, p);
  }

  summary() {
    return this.repo.eventSummary();
  }

  /** Kept 30 days. */
  prune() {
    return this.repo.pruneEvents(30);
  }
}
