import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import {
  type AuthUser,
  CurrentUser,
  Public,
} from '../../../common/auth.decorators';
import { SessionCookie } from '../../auth/session-cookie';
import { AdminLoginDto, ImpersonationCodeDto } from '../dto/admin.dto';
import { PlatformAdminGuard } from '../guards/platform-admin.guard';
import { AdminAuthService } from '../services/admin-auth.service';
import { AdminUsersService } from '../services/admin-users.service';
import { SessionService } from '../../auth/services/session.service';

@ApiTags('Admin')
@Public()
@Controller('admin/auth')
export class AdminAuthController {
  constructor(
    private readonly auth: AdminAuthService,
    private readonly cookie: SessionCookie,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Sign in to the admin site (platform admins only)' })
  @ApiResponse({ status: 401, description: 'INVALID_CREDENTIALS' })
  async login(
    @Body() dto: AdminLoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { user, session } = await this.auth.login(dto.email, dto.password);
    this.cookie.writeAdmin(res, session);
    return { user };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Sign out of the admin site' })
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(this.cookie.readAdmin(req));
    this.cookie.clearAdmin(res);
  }

  @Get('me')
  @UseGuards(PlatformAdminGuard)
  @ApiOperation({ summary: 'The signed-in admin' })
  @ApiResponse({ status: 401, description: 'ADMIN_UNAUTHENTICATED' })
  me(@CurrentUser() user: AuthUser) {
    return { user };
  }
}

/** The product's side of "view as this user": trade the one-time code for a session cookie, or end it. */
@ApiTags('Auth')
@Public()
@Controller('auth/impersonation')
export class ImpersonationController {
  constructor(
    private readonly users: AdminUsersService,
    private readonly cookie: SessionCookie,
    private readonly sessions: SessionService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Start viewing the product as a user (code from the admin site)',
  })
  @ApiResponse({ status: 400, description: 'IMPERSONATION_EXPIRED' })
  start(
    @Body() dto: ImpersonationCodeDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.cookie.write(res, this.users.redeem(dto.code));
  }

  @Post('end')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Stop viewing as the user (ends that session only)',
  })
  async end(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = this.cookie.read(req);
    const user = token
      ? await this.sessions.resolve(token, ['impersonation'])
      : null;
    if (token && user) {
      await this.sessions.revoke(token);
      this.cookie.clear(res);
    }
  }
}
