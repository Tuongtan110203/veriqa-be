import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../../common/auth.decorators';
import {
  CouponPreviewDto,
  CreateCheckoutDto,
  SyncOrderDto,
} from '../dto/billing.dto';
import { WorkspaceRoleGuard } from '../guards/workspace-role.guard';
import { CurrentMembership, RequireRole, type Membership } from '../roles';
import type { SepayWebhookPayload } from '../sepay-client';
import { BillingService } from '../services/billing.service';

@ApiTags('workspaces')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@ApiResponse({
  status: 404,
  description: 'WORKSPACE_NOT_FOUND (also when not a member)',
})
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get()
  @ApiOperation({
    summary:
      'Current plan, tier catalog, live workspace usage, and recent SePay orders (any member)',
  })
  overview(@CurrentMembership() membership: Membership) {
    return this.billing.overview(membership);
  }

  @Post('trial')
  @RequireRole('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Start a 14-day free Business trial for this workspace (admin+)',
  })
  startTrial(@CurrentMembership() membership: Membership) {
    return this.billing.startTrial(membership);
  }

  @Post('checkout')
  @RequireRole('admin')
  @ApiOperation({
    summary:
      'Create a SePay VietQR payment order to upgrade plan, optionally with a discount code; nothing to pay starts the plan at once (admin+)',
  })
  @ApiResponse({ status: 422, description: 'COUPON_INVALID' })
  checkout(
    @CurrentMembership() membership: Membership,
    @Body() dto: CreateCheckoutDto,
  ) {
    return this.billing.checkout(membership, dto);
  }

  @Post('coupon')
  @RequireRole('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'What a discount code takes off a plan, before checkout; the code is not used (admin+)',
  })
  @ApiResponse({
    status: 422,
    description: 'COUPON_INVALID (unknown, expired, used up, other plan)',
  })
  previewCoupon(@Body() dto: CouponPreviewDto) {
    return this.billing.previewCoupon(dto.code, dto.plan, dto.cycle);
  }

  @Post('orders/:orderCode/sync')
  @RequireRole('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Check SePay transaction status (or simulate in local sandbox) and activate plan (admin+)',
  })
  syncOrder(
    @CurrentMembership() membership: Membership,
    @Param('orderCode', ParseIntPipe) orderCode: number,
    @Body() dto: SyncOrderDto,
  ) {
    return this.billing.syncOrder(membership, orderCode, dto.simulate ?? false);
  }

  @Post('orders/:orderCode/cancel')
  @RequireRole('admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Cancel a pending billing order (admin+)',
  })
  cancelOrder(
    @CurrentMembership() membership: Membership,
    @Param('orderCode', ParseIntPipe) orderCode: number,
  ) {
    return this.billing.cancelOrder(membership, orderCode);
  }
}

@ApiTags('webhooks')
@Controller('webhooks/sepay')
export class SepayWebhookController {
  constructor(private readonly billing: BillingService) {}

  @Public()
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'SePay bank transfer webhook (verified by Apikey header)',
  })
  handle(
    @Headers('authorization') auth: string | undefined,
    @Body() payload: SepayWebhookPayload,
  ) {
    return this.billing.handleSepayWebhook(auth, payload);
  }
}
