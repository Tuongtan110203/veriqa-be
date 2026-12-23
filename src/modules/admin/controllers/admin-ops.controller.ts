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
import { CreateAnnouncementDto } from '../../announcements/dto/announcement.dto';
import {
  CouponActiveDto,
  CreateCouponDto,
  DigestSendDto,
  LimitsDto,
  OpsSettingsDto,
  SystemEventsQueryDto,
} from '../dto/admin-ops.dto';
import { PageQueryDto } from '../dto/admin.dto';
import { PlatformAdminGuard } from '../guards/platform-admin.guard';
import { AdminOpsService } from '../services/admin-ops.service';
import { AdminWorkspacesService } from '../services/admin-workspaces.service';

const paged = <T>(
  r: { items: T[]; total: number; more?: boolean },
  q: PageQueryDto,
) =>
  new WithMeta(r.items, {
    page: q.page,
    pageSize: q.pageSize,
    total: r.total,
    ...(r.more !== undefined ? { more: r.more } : {}),
  });

/** Running Veriqa: alerts & digest, system errors, discount codes, announcements, a workspace's own limits. */
@ApiTags('Admin')
@Public()
@UseGuards(PlatformAdminGuard)
@ApiResponse({ status: 401, description: 'ADMIN_UNAUTHENTICATED' })
@Controller('admin')
export class AdminOpsController {
  constructor(
    private readonly ops: AdminOpsService,
    private readonly workspaces: AdminWorkspacesService,
  ) {}

  // ── alerts & digest ──

  @Get('ops')
  @ApiOperation({
    summary: 'Alert and digest settings, and the alerts sent lately',
  })
  opsOverview() {
    return this.ops.opsOverview();
  }

  @Put('ops/settings')
  @ApiOperation({ summary: 'Change the digest hour and which alerts are sent' })
  saveSettings(@CurrentUser() admin: AuthUser, @Body() dto: OpsSettingsDto) {
    return this.ops.saveSettings(admin, dto);
  }

  @Get('ops/digest')
  @ApiOperation({ summary: 'What the daily digest would say now' })
  previewDigest() {
    return this.ops.previewDigest();
  }

  @Post('ops/digest/send')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Email the digest now, to you (default) or to every admin',
  })
  sendDigest(@CurrentUser() admin: AuthUser, @Body() dto: DigestSendDto) {
    return this.ops.sendDigest(admin, dto.everyone ?? false);
  }

  @Post('ops/checks')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Run the alert checks now (errors, sign-ins, AI cost); returns the latest alerts',
  })
  runChecks() {
    return this.ops.runChecks();
  }

  // ── system errors ──

  @Get('errors')
  @ApiOperation({
    summary:
      'What went wrong on the server: errors, mail, webhooks, AI jobs (kept 30 days)',
  })
  async errors(@Query() q: SystemEventsQueryDto) {
    return paged(
      await this.ops.eventList({ kind: q.kind, q: q.q, days: q.days }, q),
      q,
    );
  }

  @Get('errors/summary')
  @ApiOperation({
    summary:
      'Counts per kind (24 h, 7 days), per day (14 days) and the most repeated failures',
  })
  errorSummary() {
    return this.ops.eventSummary();
  }

  // ── discount codes ──

  @Get('coupons')
  @ApiOperation({
    summary: 'Discount codes, with what was paid and taken off through each',
  })
  async coupons(@Query() q: PageQueryDto) {
    return paged(await this.ops.couponList(q.q, q), q);
  }

  @Post('coupons')
  @ApiOperation({
    summary: 'Create a discount code (a percentage or an amount off)',
  })
  @ApiResponse({ status: 409, description: 'COUPON_EXISTS' })
  createCoupon(@CurrentUser() admin: AuthUser, @Body() dto: CreateCouponDto) {
    return this.ops.createCoupon(admin, dto);
  }

  @Patch('coupons/:id')
  @ApiOperation({ summary: 'Turn a discount code off or on' })
  @ApiResponse({ status: 404, description: 'COUPON_NOT_FOUND' })
  setCoupon(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CouponActiveDto,
  ) {
    return this.ops.setCouponActive(admin, id, dto.active);
  }

  // ── announcements ──

  @Get('announcements')
  @ApiOperation({
    summary: 'Messages shown to customers in the product, showing ones first',
  })
  async announcements(@Query() q: PageQueryDto) {
    return paged(await this.ops.announcementList(q), q);
  }

  @Post('announcements')
  @ApiOperation({ summary: 'Show a message to everyone or to one workspace' })
  createAnnouncement(
    @CurrentUser() admin: AuthUser,
    @Body() dto: CreateAnnouncementDto,
  ) {
    return this.ops.createAnnouncement(admin, dto);
  }

  @Post('announcements/:id/end')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Stop showing a message now' })
  @ApiResponse({ status: 404, description: 'ANNOUNCEMENT_NOT_FOUND' })
  endAnnouncement(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.ops.endAnnouncement(admin, id);
  }

  @Delete('announcements/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a message' })
  @ApiResponse({ status: 404, description: 'ANNOUNCEMENT_NOT_FOUND' })
  async removeAnnouncement(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.ops.removeAnnouncement(admin, id);
  }

  // ── a workspace's own limits ──

  @Put('workspaces/:id/limits')
  @ApiOperation({
    summary:
      "Give a workspace its own limits (null = unlimited, left out = the plan's)",
  })
  setLimits(
    @CurrentUser() admin: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: LimitsDto,
  ) {
    return this.workspaces.setLimits(admin, id, { ...dto });
  }
}
