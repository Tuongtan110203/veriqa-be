import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import {
  type AuthUser,
  CurrentUser,
  Public,
} from '../../../common/auth.decorators';
import { WithMeta } from '../../../common/http/api-response';
import {
  ActivityQueryDto,
  AdminActionsQueryDto,
  AiJobsQueryDto,
  DaysQueryDto,
  OrdersQueryDto,
  PageQueryDto,
  KnowledgeDto,
  MemberRoleDto,
  RefundDto,
  ReasonDto,
  SupportQueryDto,
  SupportReplyDto,
  SetAdminDto,
  SetPlanDto,
  UsersQueryDto,
  WorkspacesQueryDto,
} from '../dto/admin.dto';
import { AssistantSupportService } from '../../failure-analysis/services/assistant-support.service';
import { PlatformAdminGuard } from '../guards/platform-admin.guard';
import { AdminRepository } from '../repositories/admin.repository';
import { AdminInsightsService } from '../services/admin-insights.service';
import { AdminUsersService } from '../services/admin-users.service';
import { AdminWorkspacesService } from '../services/admin-workspaces.service';

const uuid = new ParseUUIDPipe();
const paged = <T>(r: { items: T[]; total: number }, q: PageQueryDto) =>
  new WithMeta(r.items, { page: q.page, pageSize: q.pageSize, total: r.total });

/** The admin site's API: every route needs an admin session (own cookie) of a platform admin. */
@ApiTags('Admin')
@Public()
@UseGuards(PlatformAdminGuard)
@ApiResponse({ status: 401, description: 'ADMIN_UNAUTHENTICATED' })
@Controller('admin')
export class AdminController {
  constructor(
    private readonly insights: AdminInsightsService,
    private readonly users: AdminUsersService,
    private readonly workspaces: AdminWorkspacesService,
    private readonly support: AssistantSupportService,
    private readonly admins: AdminRepository,
  ) {}

  // ── overview & health ──

  @Get('overview')
  @ApiOperation({ summary: 'Platform totals and a day-by-day series' })
  overview(@Query() q: DaysQueryDto) {
    return this.insights.overview(q.days);
  }

  @Get('health')
  @ApiOperation({
    summary: 'Database, email, storage: the same checks as /health',
  })
  health() {
    return this.insights.systemHealth();
  }

  // ── users ──

  @Get('users')
  @ApiOperation({ summary: 'Every account (search, filter, paginated)' })
  async listUsers(@Query() q: UsersQueryDto) {
    return paged(await this.users.list(q.q, q.status, q), q);
  }

  @Get('users/:id')
  @ApiOperation({ summary: 'One account with its workspaces' })
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  user(@Param('id', uuid) id: string) {
    return this.users.get(id);
  }

  @Post('users/:id/lock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lock an account: no sign-in, every session ends' })
  @ApiResponse({ status: 409, description: 'NOT_ON_YOURSELF / LAST_ADMIN' })
  lock(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.users.lock(admin, id, dto.reason);
  }

  @Post('users/:id/unlock')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unlock an account' })
  unlock(@CurrentUser() admin: AuthUser, @Param('id', uuid) id: string) {
    return this.users.unlock(admin, id);
  }

  @Post('users/:id/sign-out')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Sign the account out of the product everywhere' })
  signOut(@CurrentUser() admin: AuthUser, @Param('id', uuid) id: string) {
    return this.users.signOut(admin, id);
  }

  @Put('users/:id/admin')
  @ApiOperation({
    summary: 'Make the account a platform admin, or stop it being one',
  })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  @ApiResponse({ status: 409, description: 'NOT_ON_YOURSELF / LAST_ADMIN' })
  setAdmin(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: SetAdminDto,
  ) {
    return this.users.setAdmin(admin, id, dto.isAdmin);
  }

  @Post('users/:id/reset-mfa')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Remove the two-step sign-in: set up again at the next admin sign-in',
  })
  resetMfa(@CurrentUser() admin: AuthUser, @Param('id', uuid) id: string) {
    return this.users.resetMfa(admin, id);
  }

  @Delete('users/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete the account and the workspaces only it is in',
  })
  @ApiResponse({
    status: 409,
    description: 'OWNS_SHARED_WORKSPACE / LAST_ADMIN',
  })
  async removeUser(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    await this.users.remove(admin, id);
  }

  @Post('users/:id/impersonate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'View the product as this user for one hour (returns a link to open)',
  })
  impersonate(@CurrentUser() admin: AuthUser, @Param('id', uuid) id: string) {
    return this.users.impersonate(admin, id);
  }

  // ── workspaces & projects ──

  @Get('workspaces')
  @ApiOperation({ summary: 'Every workspace with plan, size and AI cost' })
  async listWorkspaces(@Query() q: WorkspacesQueryDto) {
    return paged(await this.workspaces.list(q.q, q.plan, q.status, q), q);
  }

  @Get('workspaces/:id')
  @ApiOperation({ summary: 'One workspace: members, projects, orders' })
  @ApiResponse({ status: 404, description: 'NOT_FOUND' })
  workspace(@Param('id', uuid) id: string) {
    return this.workspaces.get(id);
  }

  @Patch('workspaces/:id/plan')
  @ApiOperation({ summary: 'Set the plan by hand' })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  setPlan(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: SetPlanDto,
  ) {
    return this.workspaces.setPlan(admin, id, dto);
  }

  @Post('workspaces/:id/suspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Suspend: members get 423 WORKSPACE_SUSPENDED' })
  suspend(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: ReasonDto,
  ) {
    return this.workspaces.suspend(admin, id, dto.reason);
  }

  @Post('workspaces/:id/restore')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lift a suspension' })
  restore(@CurrentUser() admin: AuthUser, @Param('id', uuid) id: string) {
    return this.workspaces.restore(admin, id);
  }

  @Delete('workspaces/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete the workspace with everything in it' })
  async removeWorkspace(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    await this.workspaces.remove(admin, id);
  }

  @Patch('workspaces/:id/members/:userId')
  @ApiOperation({
    summary: 'Change the role of a member (never the last owner away)',
  })
  @ApiResponse({ status: 409, description: 'LAST_OWNER' })
  memberRole(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
    @Body() dto: MemberRoleDto,
  ) {
    return this.workspaces.setMemberRole(admin, id, userId, dto.role);
  }

  @Delete('workspaces/:id/members/:userId')
  @ApiOperation({
    summary: 'Remove a member from the workspace and its projects',
  })
  @ApiResponse({ status: 409, description: 'LAST_OWNER' })
  removeMember(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
  ) {
    return this.workspaces.removeMember(admin, id, userId);
  }

  @Post('billing/orders/:id/mark-paid')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark a pending order paid (paid outside SePay): the plan starts',
  })
  @ApiResponse({ status: 409, description: 'ORDER_STATE' })
  markPaid(@CurrentUser() admin: AuthUser, @Param('id', uuid) id: string) {
    return this.workspaces.markOrderPaid(admin, id);
  }

  @Post('billing/orders/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a pending order' })
  @ApiResponse({ status: 409, description: 'ORDER_STATE' })
  cancelOrder(@CurrentUser() admin: AuthUser, @Param('id', uuid) id: string) {
    return this.workspaces.cancelOrder(admin, id);
  }

  @Post('billing/orders/:id/refund')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark a paid order refunded; optionally back to the Free plan',
  })
  @ApiResponse({ status: 409, description: 'ORDER_STATE' })
  refundOrder(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: RefundDto,
  ) {
    return this.workspaces.refundOrder(admin, id, !!dto.downgrade);
  }

  @Post('health/prune')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Remove old activity log lines and expired sessions now',
  })
  prune() {
    return this.insights.pruneNow();
  }

  @Get('projects')
  @ApiOperation({ summary: 'Every project across workspaces' })
  async listProjects(@Query() q: PageQueryDto) {
    return paged(await this.workspaces.listProjects(q.q, q), q);
  }

  @Delete('projects/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a project with everything in it' })
  async removeProject(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    await this.workspaces.removeProject(admin, id);
  }

  // ── support: assistant conversations that need a person ──

  @Get('support/counts')
  @ApiOperation({
    summary:
      'How many conversations wait for an admin, how many an admin is in, and in how many of those the customer wrote last',
  })
  supportCounts() {
    return this.support.counts();
  }

  @Get('support')
  @ApiOperation({
    summary: 'Assistant conversations that asked for a person (waiting first)',
  })
  async supportList(@Query() q: SupportQueryDto) {
    return paged(await this.support.list(q.status, q.q, q), q);
  }

  @Get('support/:id')
  @ApiOperation({ summary: 'One conversation with every message' })
  @ApiResponse({ status: 404, description: 'CONVERSATION_NOT_FOUND' })
  supportDetail(@Param('id', uuid) id: string) {
    return this.support.detail(id);
  }

  @Post('support/:id/reply')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Answer in the conversation (joins it: the AI stops answering); optionally teach the assistant',
  })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  async supportReply(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
    @Body() dto: SupportReplyDto,
  ) {
    const done = await this.support.reply(
      admin,
      id,
      dto.message,
      dto.teach ? { question: dto.question } : null,
    );
    await this.admins.logAction({
      adminId: admin.id,
      action: dto.teach ? 'support.reply_and_teach' : 'support.reply',
      targetType: 'conversation',
      targetId: id,
      targetLabel:
        String((done as { question?: string }).question ?? '').slice(0, 120) ||
        null,
    });
    return done;
  }

  @Post('support/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Leave the conversation: the assistant answers again',
  })
  async supportResolve(
    @CurrentUser() admin: AuthUser,
    @Param('id', uuid) id: string,
  ) {
    const done = await this.support.resolve(id);
    await this.admins.logAction({
      adminId: admin.id,
      action: 'support.resolve',
      targetType: 'conversation',
      targetId: id,
      targetLabel: null,
    });
    return done;
  }

  @Get('knowledge')
  @ApiOperation({ summary: 'What admins taught the assistant' })
  async knowledge(@Query() q: PageQueryDto) {
    return paged(await this.support.learned(q.q, q), q);
  }

  @Post('knowledge')
  @ApiOperation({ summary: 'Teach the assistant a question and its answer' })
  @ApiResponse({ status: 400, description: 'VALIDATION_FAILED' })
  async teach(@CurrentUser() admin: AuthUser, @Body() dto: KnowledgeDto) {
    const row = await this.support.learn(
      admin.id,
      dto.question,
      dto.answer,
      null,
    );
    await this.admins.logAction({
      adminId: admin.id,
      action: 'knowledge.add',
      targetType: 'knowledge',
      targetId: row.id,
      targetLabel: dto.question.slice(0, 120),
    });
    return row;
  }

  @Delete('knowledge/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Forget a taught answer' })
  async forget(@CurrentUser() admin: AuthUser, @Param('id', uuid) id: string) {
    await this.support.forget(id);
    await this.admins.logAction({
      adminId: admin.id,
      action: 'knowledge.delete',
      targetType: 'knowledge',
      targetId: id,
      targetLabel: null,
    });
  }

  // ── AI, billing, activity ──

  @Get('ai/jobs')
  @ApiOperation({ summary: 'Every AI call: model, tokens, cost, time, error' })
  async aiJobs(@Query() q: AiJobsQueryDto) {
    return paged(
      await this.insights.aiJobs(
        {
          status: q.status,
          kind: q.kind,
          workspaceId: q.workspaceId ?? '',
          model: q.model,
        },
        q,
      ),
      q,
    );
  }

  @Get('ai/stats')
  @ApiOperation({
    summary: 'AI by model, by kind and by workspace over a window',
  })
  aiStats(@Query() q: DaysQueryDto) {
    return this.insights.aiStats(q.days);
  }

  @Get('billing/orders')
  @ApiOperation({ summary: 'Every payment order' })
  async orders(@Query() q: OrdersQueryDto) {
    return paged(await this.insights.orders(q.status, q), q);
  }

  @Get('activity')
  @ApiOperation({ summary: 'The audit log of every workspace' })
  async activity(@Query() q: ActivityQueryDto) {
    const r = await this.insights.activity(
      {
        q: q.q,
        workspaceId: q.workspaceId ?? '',
        actorUserId: q.actorUserId ?? '',
        types: q.types
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean)
          .slice(0, 40),
        failed: q.failed,
        days: q.days,
      },
      q,
    );
    // `more`: there are more lines than `total` (the count stops at 10,000)
    return new WithMeta(r.items, {
      page: q.page,
      pageSize: q.pageSize,
      total: r.total,
      more: r.more,
    });
  }

  @Get('actions')
  @ApiOperation({ summary: 'What admins did on this site' })
  async actions(@Query() q: AdminActionsQueryDto) {
    return paged(await this.insights.adminActions(q), q);
  }
}
