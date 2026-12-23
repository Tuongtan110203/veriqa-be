import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../../common/auth.decorators';
import { ContactDto } from '../dto/contact.dto';
import { ContactService } from '../services/contact.service';

@ApiTags('contact')
@Controller('contact')
export class ContactController {
  constructor(private readonly contact: ContactService) {}

  @Post()
  @Public()
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60 * 60_000 } })
  @ApiOperation({
    summary:
      "Send a message to Veriqa from the website's contact form (5 an hour per address); the sender gets a copy",
  })
  @ApiResponse({
    status: 503,
    description: 'CONTACT_UNAVAILABLE (mail server down)',
  })
  @ApiResponse({ status: 429, description: 'RATE_LIMITED' })
  send(@Body() dto: ContactDto) {
    return this.contact.send(dto);
  }
}
