import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Patch,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { type AuthUser, CurrentUser } from '../../../common/auth.decorators';
import { SessionCookie } from '../../auth/session-cookie';
import {
  ChangePasswordDto,
  DeleteAccountDto,
  UpdateProfileDto,
} from '../dto/profile.dto';
import { AccountService } from '../services/account.service';
import { ProfileService } from '../services/profile.service';

@ApiTags('profile')
@ApiCookieAuth()
@Controller('me')
export class ProfileController {
  constructor(
    private readonly profile: ProfileService,
    private readonly cookie: SessionCookie,
    private readonly account: AccountService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The signed-in user and the workspaces they belong to',
  })
  @ApiResponse({ status: 401, description: 'UNAUTHENTICATED' })
  me(@CurrentUser() user: AuthUser) {
    return this.profile.me(user.id, user.impersonatedBy ?? null);
  }

  @Patch()
  @ApiOperation({ summary: 'Update name, avatar, colour, language, theme' })
  update(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.profile.update(user.id, dto);
  }

  @Put('password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Change password — keeps this device signed in, signs out all others',
  })
  @ApiResponse({
    status: 400,
    description: 'CURRENT_PASSWORD_INVALID / SAME_PASSWORD / weak password',
  })
  changePassword(
    @CurrentUser() user: AuthUser,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
  ) {
    return this.profile.changePassword(
      user.id,
      dto.currentPassword,
      dto.newPassword,
      this.cookie.read(req),
    );
  }

  @Get('export')
  @Header('Content-Disposition', 'attachment; filename="veriqa-my-data.json"')
  @ApiOperation({ summary: 'Everything Veriqa holds about me, as JSON' })
  export(@CurrentUser() user: AuthUser) {
    return this.account.export(user.id);
  }

  @Get('deletion')
  @ApiOperation({ summary: 'What deleting my account would remove' })
  deletionPlan(@CurrentUser() user: AuthUser) {
    return this.account.deletionPlan(user.id);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Delete my account for good' })
  @ApiResponse({ status: 400, description: 'CURRENT_PASSWORD_INVALID' })
  @ApiResponse({ status: 409, description: 'ACCOUNT_OWNS_SHARED_WORKSPACE' })
  async remove(
    @CurrentUser() user: AuthUser,
    @Body() dto: DeleteAccountDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.account.delete(user.id, dto.password);
    this.cookie.clear(res);
  }
}
