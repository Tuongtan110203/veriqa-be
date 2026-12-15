import { Injectable, OnModuleInit } from '@nestjs/common';
import { type FinishedRun, RunEvents } from '../../executions/run-events';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { Roles } from '../../workspaces/roles';
import { HealingRepository } from '../repositories/healing.repository';
import { HealingService } from './healing.service';

/**
 * Scans by itself when a CI run fails, if the project asked for it. It acts in the name of whoever last
 * set the policy, and only while that person is still an admin of the workspace.
 */
@Injectable()
export class HealingAutoScanService implements OnModuleInit {
  private readonly scanning = new Set<string>();

  constructor(
    private readonly events: RunEvents,
    private readonly healing: HealingService,
    private readonly repo: HealingRepository,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.events.onCiRunFinished((run) => this.afterRun(run));
  }

  async afterRun({ projectId, failed }: FinishedRun) {
    if (!failed || this.scanning.has(projectId)) return;
    const owner = await this.repo.autoScanOwner(projectId);
    if (!owner || owner.role === 'none' || !Roles.atLeast(owner.role, 'admin'))
      return;
    this.scanning.add(projectId);
    try {
      const result = await this.healing.scan(
        { ...owner, role: owner.role },
        projectId,
      );
      if (result.created)
        await this.notifications.send({
          projectId,
          kind: 'ai',
          event: 'ai_finished',
          title: 'Broken locators found',
          body: `${result.created} to review`,
          href: `/self-healing?project=${projectId}`,
        });
    } finally {
      this.scanning.delete(projectId);
    }
  }
}
