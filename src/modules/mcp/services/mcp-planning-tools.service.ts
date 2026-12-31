import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { environment } from '../../../db/schema';
import { LOOSE_KINDS } from '../../analytics/dto/analytics.dto';
import { AnalyticsService } from '../../analytics/services/analytics.service';
import { ProjectAttentionService } from '../../analytics/services/project-attention.service';
import { ProjectQualityService } from '../../analytics/services/project-quality.service';
import {
  MarkReadDto,
  SavePreferencesDto,
} from '../../notifications/dto/notifications.dto';
import {
  EVENTS,
  NotificationsService,
} from '../../notifications/services/notifications.service';
import {
  AttachPlanRunsDto,
  CreateEnvironmentDto,
  CreateSharedStepDto,
  CreateTestPlanDto,
  PLAN_STATUSES,
  READINESS_VALUES,
  UpdateEnvironmentDto,
  UpdateSharedStepDto,
  UpdateTestPlanDto,
} from '../../projects/dto/project-qa.dto';
import { ProjectQaService } from '../../projects/services/project-qa.service';
import {
  CreateTestScheduleDto,
  SaveTestReportDto,
  UpdateTestScheduleDto,
} from '../../test-schedules/dto/test-schedules.dto';
import { TestReportService } from '../../test-schedules/services/test-report.service';
import { TestSchedulesService } from '../../test-schedules/services/test-schedules.service';
import {
  d,
  defined,
  defineTool,
  idArg,
  invalid,
  type McpContext,
  need,
  pageArgs,
  projectArg,
  type ToolDef,
  uuidOf,
} from '../mcp.tool-kit';
import { McpLookupService } from './mcp-lookup.service';

const changed = <T extends object>(patch: T): T => {
  if (!Object.keys(patch).length)
    throw invalid('Nothing to change: give at least one field.');
  return patch;
};
const flag = (commands: string, what = '') =>
  z.boolean().optional().describe(d(commands, what));
const text = (max: number, commands: string, what = '') =>
  z.string().max(max).optional().describe(d(commands, what));
/** "" in an argument that may be emptied. */
const orNull = (v: string | undefined) => (v?.trim() === '' ? null : v);

const when = (commands: string) => ({
  at_time: text(5, commands, 'Local time, e.g. "01:00"'),
  timezone: text(64, commands, 'IANA time zone, e.g. "Asia/Ho_Chi_Minh"'),
  days: z
    .array(z.number().int().min(1).max(7))
    .min(1)
    .max(7)
    .optional()
    .describe(d(commands, 'Days of the week, 1 = Monday … 7 = Sunday')),
});

/** `test_plans`, `shared_steps`, `environments`, `schedules`, `test_report`, `analytics` and `notifications`. */
@Injectable()
export class McpPlanningTools {
  constructor(
    private readonly qa: ProjectQaService,
    private readonly schedules: TestSchedulesService,
    private readonly report: TestReportService,
    private readonly analytics: AnalyticsService,
    private readonly attention: ProjectAttentionService,
    private readonly quality: ProjectQualityService,
    private readonly notifications: NotificationsService,
    private readonly find: McpLookupService,
  ) {}

  tools(ctx: McpContext): ToolDef[] {
    return [
      this.plansTool(ctx),
      this.sharedStepsTool(ctx),
      this.environmentsTool(ctx),
      this.schedulesTool(ctx),
      this.reportTool(ctx),
      this.analyticsTool(ctx),
      this.notificationsTool(ctx),
    ];
  }

  private plansTool(ctx: McpContext) {
    const member = { role: 'member' } as const;
    const input = (a: {
      name?: string;
      description?: string;
      target_version?: string;
      due_date?: string;
      status?: (typeof PLAN_STATUSES)[number];
    }) =>
      defined({
        name: a.name,
        description: a.description,
        targetVersion: a.target_version,
        dueDate: a.due_date,
        status: a.status,
      });
    return defineTool(
      'test_plans',
      {
        project: projectArg,
        plan: idArg('update|delete|add_runs|remove_run', 'Test plan id'),
        name: text(160, 'create|update'),
        description: text(2000, 'create|update'),
        target_version: text(60, 'create|update'),
        due_date: text(20, 'create|update', 'e.g. "2027-01-31"'),
        status: z
          .enum(PLAN_STATUSES)
          .optional()
          .describe(d('list|create|update')),
        readiness: z.enum(READINESS_VALUES).optional().describe(d('list')),
        query: text(120, 'list'),
        runs: z
          .array(z.string().max(64))
          .min(1)
          .max(100)
          .optional()
          .describe(d('add_runs', 'Run numbers or ids')),
        run: text(64, 'remove_run', 'Run number or id'),
        ...pageArgs,
      },
      {
        list: async (a) => {
          const { p } = await this.find.scope(ctx, a.project);
          return {
            data: await this.qa.listPlans(p.id, {
              q: a.query?.trim() || undefined,
              status: a.status,
              readiness: a.readiness,
              page: a.page,
              pageSize: a.per_page ?? 20,
            }),
            detail: `${p.key}: test plans`,
          };
        },
        create: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, member);
          need(a.name, 'name', 'create');
          return {
            data: await this.qa.createPlan(
              p.id,
              m.userId,
              await this.find.dto(CreateTestPlanDto, input(a)),
            ),
            detail: `${p.key}: test plan ${a.name} created`,
          };
        },
        update: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, member);
          const id = uuidOf(a.plan, 'plan', 'update');
          return {
            data: await this.qa.updatePlan(
              p.id,
              id,
              await this.find.dto(UpdateTestPlanDto, changed(input(a))),
            ),
            detail: `${p.key}: test plan updated`,
          };
        },
        delete: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, member);
          const id = uuidOf(a.plan, 'plan', 'delete');
          await this.qa.deletePlan(p.id, id);
          return { data: { deleted: id }, detail: `${p.key}: plan deleted` };
        },
        add_runs: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, member);
          const id = uuidOf(a.plan, 'plan', 'add_runs');
          const runIds: string[] = [];
          for (const ref of need(a.runs, 'runs', 'add_runs'))
            runIds.push((await this.find.run(p.id, ref)).id);
          return {
            data: await this.qa.attachRunsToPlan(
              p.id,
              id,
              await this.find.dto(AttachPlanRunsDto, { runIds }),
            ),
            detail: `${p.key}: ${runIds.length} runs added to a plan`,
          };
        },
        remove_run: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, member);
          const id = uuidOf(a.plan, 'plan', 'remove_run');
          const run = await this.find.run(
            p.id,
            need(a.run, 'run', 'remove_run'),
          );
          return {
            data: await this.qa.detachRunFromPlan(p.id, id, run.id),
            detail: `${p.key}: run #${run.number} removed from a plan`,
          };
        },
      },
    );
  }

  private sharedStepsTool(ctx: McpContext) {
    const member = { role: 'member' } as const;
    return defineTool(
      'shared_steps',
      {
        project: projectArg,
        shared_step: idArg('update|delete', 'Id of the block'),
        title: text(160, 'create|update'),
        description: text(1000, 'create|update'),
        steps: z
          .array(
            z.object({
              action: z.string().max(1000),
              data: z.string().max(1000).optional(),
              expected: z.string().max(1000).optional(),
            }),
          )
          .min(1)
          .max(50)
          .optional()
          .describe(d('create|update', 'Replaces all steps on update')),
        query: text(120, 'list'),
        ...pageArgs,
      },
      {
        list: async (a) => {
          const { p } = await this.find.scope(ctx, a.project);
          return {
            data: await this.qa.listSharedSteps(p.id, {
              q: a.query?.trim() || undefined,
              page: a.page,
              pageSize: a.per_page ?? 20,
            }),
            detail: `${p.key}: shared steps`,
          };
        },
        create: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, member);
          return {
            data: await this.qa.createSharedStep(
              p.id,
              m.userId,
              await this.find.dto(
                CreateSharedStepDto,
                defined({
                  title: need(a.title, 'title', 'create'),
                  description: a.description,
                  steps: need(a.steps, 'steps', 'create'),
                }),
              ),
            ),
            detail: `${p.key}: shared step ${a.title} created`,
          };
        },
        update: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, member);
          return {
            data: await this.qa.updateSharedStep(
              p.id,
              uuidOf(a.shared_step, 'shared_step', 'update'),
              await this.find.dto(
                UpdateSharedStepDto,
                changed(
                  defined({
                    title: a.title,
                    description: a.description,
                    steps: a.steps,
                  }),
                ),
              ),
            ),
            detail: `${p.key}: shared step updated`,
          };
        },
        delete: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, member);
          const id = uuidOf(a.shared_step, 'shared_step', 'delete');
          await this.qa.deleteSharedStep(p.id, id);
          return {
            data: { deleted: id },
            detail: `${p.key}: shared step deleted`,
          };
        },
      },
    );
  }

  private environmentsTool(ctx: McpContext) {
    const member = { role: 'member' } as const;
    const input = (a: {
      name?: string;
      environment?: (typeof environment.enumValues)[number];
      browser?: string;
      os?: string;
      base_url?: string;
      variables?: Record<string, string>;
    }) =>
      defined({
        name: a.name,
        environment: a.environment,
        browser: a.browser,
        os: a.os,
        baseUrl: a.base_url,
        variables: a.variables,
      });
    return defineTool(
      'environments',
      {
        project: projectArg,
        preset: idArg('update|delete', 'Id of the preset'),
        name: text(120, 'create|update'),
        environment: z
          .enum(environment.enumValues)
          .optional()
          .describe(d('create|update')),
        browser: text(40, 'create|update'),
        os: text(40, 'create|update'),
        base_url: text(300, 'create|update'),
        variables: z
          .record(z.string(), z.string())
          .optional()
          .describe(
            d(
              'create|update',
              'Replaces all variables on update. Every member can read them: no passwords',
            ),
          ),
      },
      {
        list: async (a) => {
          const { p } = await this.find.scope(ctx, a.project);
          return {
            data: await this.qa.listEnvironments(p.id),
            detail: `${p.key}: environments`,
          };
        },
        create: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, member);
          need(a.name, 'name', 'create');
          return {
            data: await this.qa.createEnvironment(
              p.id,
              await this.find.dto(CreateEnvironmentDto, input(a)),
            ),
            detail: `${p.key}: environment ${a.name} created`,
          };
        },
        update: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, member);
          return {
            data: await this.qa.updateEnvironment(
              p.id,
              uuidOf(a.preset, 'preset', 'update'),
              await this.find.dto(UpdateEnvironmentDto, changed(input(a))),
            ),
            detail: `${p.key}: environment updated`,
          };
        },
        delete: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, member);
          const id = uuidOf(a.preset, 'preset', 'delete');
          await this.qa.deleteEnvironment(p.id, id);
          return {
            data: { deleted: id },
            detail: `${p.key}: environment deleted`,
          };
        },
      },
    );
  }

  private schedulesTool(ctx: McpContext) {
    const needs = { role: 'member', feature: 'integrations' } as const;
    return defineTool(
      'schedules',
      {
        project: projectArg,
        schedule: idArg('update|delete|run', 'Schedule id'),
        name: text(80, 'create|update'),
        enabled: flag('create|update'),
        ...when('create|update'),
        branch: text(200, 'create|update', '"" = the default branch'),
        grep: text(
          200,
          'create|update',
          'One tag ("@smoke") or a title pattern; "" = not limited. Not together with suites',
        ),
        suites: z
          .array(z.string().max(500))
          .max(200)
          .optional()
          .describe(
            d(
              'create|update',
              'Suites and folders (name, path or id) to run, with everything below them; [] = not limited',
            ),
          ),
      },
      {
        list: async (a) => {
          const { p } = await this.find.scope(ctx, a.project);
          return {
            data: await this.schedules.list(p.id),
            detail: `${p.key}: schedules`,
          };
        },
        create: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, needs);
          return {
            data: await this.schedules.create(
              m,
              p.id,
              await this.find.dto(
                CreateTestScheduleDto,
                defined({
                  name: need(a.name, 'name', 'create'),
                  atTime: need(a.at_time, 'at_time', 'create'),
                  timezone: need(a.timezone, 'timezone', 'create'),
                  days: need(a.days, 'days', 'create'),
                  enabled: a.enabled,
                  branch: orNull(a.branch),
                  grep: orNull(a.grep),
                  suiteIds:
                    a.suites && (await this.find.suiteIds(p.id, a.suites)),
                }),
              ),
            ),
            detail: `${p.key}: schedule ${a.name} created`,
          };
        },
        update: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, needs);
          return {
            data: await this.schedules.update(
              m,
              p.id,
              uuidOf(a.schedule, 'schedule', 'update'),
              await this.find.dto(
                UpdateTestScheduleDto,
                changed(
                  defined({
                    name: a.name,
                    atTime: a.at_time,
                    timezone: a.timezone,
                    days: a.days,
                    enabled: a.enabled,
                    branch: orNull(a.branch),
                    grep: orNull(a.grep),
                    suiteIds:
                      a.suites && (await this.find.suiteIds(p.id, a.suites)),
                  }),
                ),
              ),
            ),
            detail: `${p.key}: schedule updated`,
          };
        },
        delete: async (a) => {
          const { p } = await this.find.scope(ctx, a.project, {
            role: 'member',
          });
          const id = uuidOf(a.schedule, 'schedule', 'delete');
          await this.schedules.remove(p.id, id);
          return {
            data: { deleted: id },
            detail: `${p.key}: schedule deleted`,
          };
        },
        run: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, needs);
          return {
            data: await this.schedules.runNow(
              m,
              p.id,
              uuidOf(a.schedule, 'schedule', 'run'),
            ),
            detail: `${p.key}: schedule started`,
          };
        },
      },
    );
  }

  private reportTool(ctx: McpContext) {
    const needs = { role: 'member', feature: 'integrations' } as const;
    return defineTool(
      'test_report',
      {
        project: projectArg,
        enabled: flag('update'),
        ...when('update'),
        branch: text(200, 'update', 'Only runs of this branch; "" = all'),
        recipients: z
          .array(z.string().max(254))
          .max(20)
          .optional()
          .describe(d('update', 'Members by email or "me"; [] = nobody')),
        slack: flag('update', 'Also post it to Slack'),
        only_failures: flag('update', 'Send it only when something failed'),
      },
      {
        get: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project);
          return {
            data: await this.report.get(m, p.id),
            detail: `${p.key}: test report settings`,
          };
        },
        preview: async (a) => {
          const { p } = await this.find.scope(ctx, a.project);
          return {
            data: await this.report.preview(p.id),
            detail: `${p.key}: test report preview`,
          };
        },
        update: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, needs);
          const recipients: string[] = [];
          for (const who of need(a.recipients, 'recipients', 'update')) {
            const id = await this.find.member(ctx, who);
            if (id) recipients.push(id);
          }
          return {
            data: await this.report.save(
              m,
              p.id,
              await this.find.dto(
                SaveTestReportDto,
                defined({
                  enabled: need(a.enabled, 'enabled', 'update'),
                  atTime: need(a.at_time, 'at_time', 'update'),
                  timezone: need(a.timezone, 'timezone', 'update'),
                  days: need(a.days, 'days', 'update'),
                  recipients: [...new Set(recipients)],
                  slack: need(a.slack, 'slack', 'update'),
                  branch: orNull(a.branch),
                  onlyFailures: a.only_failures,
                }),
              ),
            ),
            detail: `${p.key}: test report saved`,
          };
        },
        send_test: async (a) => {
          const { p, m } = await this.find.scope(ctx, a.project, needs);
          return {
            data: await this.report.sendTest(m, p.id),
            detail: `${p.key}: test report sent to the connection owner`,
          };
        },
      },
    );
  }

  private analyticsTool(ctx: McpContext) {
    return defineTool(
      'analytics',
      {
        project: projectArg
          .optional()
          .describe(
            'Project key or id. Required, except for overview, where leaving it out means the whole workspace',
          ),
        days: z
          .number()
          .int()
          .min(1)
          .max(90)
          .optional()
          .describe(
            d('overview|quality|loose_tests', 'How far back, 1-90 days'),
          ),
        kind: z
          .enum(LOOSE_KINDS)
          .optional()
          .describe(
            d(
              'loose_tests',
              'Tests without a test case (default), or setup steps',
            ),
          ),
      },
      {
        overview: async (a) => {
          const ref = a.project ?? ctx.token.projectId ?? undefined;
          const p = ref ? await this.find.project(ctx, ref) : undefined;
          return {
            data: await this.analytics.overview(ctx.membership, {
              days: a.days,
              projectId: p?.id,
            }),
            detail: `${p?.key ?? 'workspace'}: analytics`,
          };
        },
        quality: async (a) => {
          const { p } = await this.find.scope(
            ctx,
            need(a.project, 'project', 'quality'),
          );
          return {
            data: await this.quality.quality(p.id, a.days),
            detail: `${p.key}: quality per suite`,
          };
        },
        loose_tests: async (a) => {
          const { p } = await this.find.scope(
            ctx,
            need(a.project, 'project', 'loose_tests'),
          );
          return {
            data: await this.quality.loose(p.id, a.kind, a.days),
            detail: `${p.key}: results without a test case`,
          };
        },
        attention: async (a) => {
          const { p, m } = await this.find.scope(
            ctx,
            need(a.project, 'project', 'attention'),
          );
          return {
            data: await this.attention.attention(p.id, m.userId),
            detail: `${p.key}: what needs attention`,
          };
        },
      },
    );
  }

  private notificationsTool(ctx: McpContext) {
    const only = async (ref?: string) => {
      const wanted = ref ?? ctx.token.projectId ?? undefined;
      return wanted ? (await this.find.project(ctx, wanted)).id : undefined;
    };
    return defineTool(
      'notifications',
      {
        project: projectArg
          .optional()
          .describe(d('list|read', 'Only those of this project')),
        ids: z
          .array(z.string().max(64))
          .min(1)
          .max(100)
          .optional()
          .describe(d('read', 'Leave out to mark all as read')),
        events: z
          .array(
            z.object({
              event: z.enum(EVENTS),
              app: z.boolean(),
              email: z.boolean(),
            }),
          )
          .min(1)
          .max(EVENTS.length)
          .optional()
          .describe(d('update_preferences', 'Where each event is told')),
      },
      {
        list: async (a) => ({
          data: await this.notifications.inbox(
            ctx.membership,
            await only(a.project),
          ),
          detail: 'notifications',
        }),
        read: async (a) => {
          const { ids } = await this.find.dto(
            MarkReadDto,
            defined({ ids: a.ids }),
          );
          return {
            data: await this.notifications.markRead(
              ctx.membership,
              ids,
              await only(a.project),
            ),
            detail: 'notifications marked as read',
          };
        },
        preferences: async () => ({
          data: await this.notifications.preferences(ctx.membership),
          detail: 'notification preferences',
        }),
        update_preferences: async (a) => {
          const { events } = await this.find.dto(SavePreferencesDto, {
            events: need(a.events, 'events', 'update_preferences'),
          });
          return {
            data: await this.notifications.setPreferences(
              ctx.membership,
              events,
            ),
            detail: 'notification preferences saved',
          };
        },
      },
    );
  }
}
