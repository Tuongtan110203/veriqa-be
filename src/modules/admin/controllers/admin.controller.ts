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
  AiJobsQueryDto,
  DaysQueryDto,
  OrdersQueryDto,
  PageQueryDto,
  ReasonDto,
  SetAdminDto,
  SetPlanDto,
  UsersQueryDto,
  WorkspacesQueryDto,
} from '../dto/admin.dto';
import { PlatformAdminGuard } from '../guards/platform-admin.guard';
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
    return paged(
      await this.insights.activity(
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
      ),
      q,
    );
  }

  @Get('actions')
  @ApiOperation({ summary: 'What admins did on this site' })
  async actions(@Query() q: PageQueryDto) {
    return paged(await this.insights.adminActions(q), q);
  }
}
