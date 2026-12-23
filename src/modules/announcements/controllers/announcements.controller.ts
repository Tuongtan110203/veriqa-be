import { Controller, Get } from '@nestjs/common';
import { ApiCookieAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { type AuthUser, CurrentUser } from '../../../common/auth.decorators';
import { AnnouncementsService } from '../services/announcements.service';

@ApiTags('announcements')
@ApiCookieAuth()
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get()
  @ApiOperation({
    summary:
      'Messages from the Veriqa team showing now for the signed-in person (everyone, or one of their workspaces)',
  })
  live(@CurrentUser() user: AuthUser) {
    return this.announcements.live(user.id);
  }
}
