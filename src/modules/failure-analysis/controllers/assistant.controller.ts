import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { WorkspaceRoleGuard } from '../../workspaces/guards/workspace-role.guard';
import {
  CurrentMembership,
  type Membership,
  RequireRole,
} from '../../workspaces/roles';
import {
  AssistantChatDto,
  ListFeedbackQuery,
  MessageFeedbackDto,
} from '../dto/failure-analysis.dto';
import { FailureAnalysisErrors } from '../failure-analysis.errors';
import { AssistantService } from '../services/assistant.service';

const conversationIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => FailureAnalysisErrors.conversationNotFound(),
});

@ApiTags('assistant')
@ApiCookieAuth()
@ApiParam({ name: 'workspaceId', format: 'uuid' })
@ApiResponse({
  status: 404,
  description: 'WORKSPACE_NOT_FOUND (also when not a member)',
})
@UseGuards(WorkspaceRoleGuard)
@Controller('workspaces/:workspaceId/assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Get('conversations')
  @RequireRole('viewer')
  @ApiOperation({ summary: 'List AI assistant conversations (viewer+)' })
  listConversations(@CurrentMembership() m: Membership) {
    return this.assistant.listConversations(m);
  }

  @Get('conversations/:conversationId')
  @RequireRole('viewer')
  @ApiParam({ name: 'conversationId', format: 'uuid' })
  @ApiOperation({ summary: 'Get an AI assistant conversation (viewer+)' })
  @ApiResponse({ status: 404, description: 'CONVERSATION_NOT_FOUND' })
  getConversation(
    @CurrentMembership() m: Membership,
    @Param('conversationId', conversationIdPipe) conversationId: string,
  ) {
    return this.assistant.getConversation(m, conversationId);
  }

  @Delete('conversations/:conversationId')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiParam({ name: 'conversationId', format: 'uuid' })
  @ApiOperation({
    summary:
      'Delete one of your own assistant conversations, with its messages (member+)',
  })
  @ApiResponse({ status: 404, description: 'CONVERSATION_NOT_FOUND' })
  deleteConversation(
    @CurrentMembership() m: Membership,
    @Param('conversationId', conversationIdPipe) conversationId: string,
  ) {
    return this.assistant.deleteConversation(m, conversationId);
  }

  @Get('feedback')
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Rated answers of the whole workspace, with totals (admin+)',
  })
  @ApiResponse({ status: 403, description: 'INSUFFICIENT_ROLE' })
  listFeedback(
    @CurrentMembership() m: Membership,
    @Query() q: ListFeedbackQuery,
  ) {
    return this.assistant.listFeedback(m, q);
  }

  @Post('reindex')
  @HttpCode(HttpStatus.OK)
  @RequireRole('admin')
  @ApiOperation({
    summary: 'Incrementally re-index assistant RAG doc chunks (admin+)',
  })
  reindex() {
    return this.assistant.reindexDocs();
  }

  @Post('chat')
  @HttpCode(HttpStatus.OK)
  @RequireRole('member')
  @ApiOperation({
    summary:
      'Send a message to the workspace AI assistant (member+: it spends AI budget)',
  })
  @ApiResponse({ status: 502, description: 'AI_FAILED' })
  chat(@CurrentMembership() m: Membership, @Body() dto: AssistantChatDto) {
    return this.assistant.chat(m, dto);
  }

  @Put('messages/:messageId/feedback')
  @RequireRole('member')
  @ApiParam({ name: 'messageId', format: 'uuid' })
  @ApiOperation({ summary: 'Was this answer helpful (member+, own only)' })
  @ApiResponse({ status: 404, description: 'ASSISTANT_MESSAGE_NOT_FOUND' })
  feedback(
    @CurrentMembership() m: Membership,
    @Param(
      'messageId',
      new ParseUUIDPipe({
        exceptionFactory: () => FailureAnalysisErrors.messageNotFound(),
      }),
    )
    messageId: string,
    @Body() dto: MessageFeedbackDto,
  ) {
    return this.assistant.feedback(m, messageId, dto.rating);
  }
}
