import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { type AuthUser, CurrentUser } from '../../../common/auth.decorators';
import { SessionCookie } from '../../auth/session-cookie';
import { ChangePasswordDto, UpdateProfileDto } from '../dto/profile.dto';
import { ProfileService } from '../services/profile.service';

@ApiTags('profile')
@ApiCookieAuth()
@Controller('me')
export class ProfileController {
  constructor(
    private readonly profile: ProfileService,
    private readonly cookie: SessionCookie,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'The signed-in user and the workspaces they belong to',
  })
  @ApiResponse({ status: 401, description: 'UNAUTHENTICATED' })
  me(@CurrentUser() user: AuthUser) {
    return this.profile.me(user.id);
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
}
