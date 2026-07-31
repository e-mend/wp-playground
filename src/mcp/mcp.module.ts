import { Module } from '@nestjs/common';
import { WPModule } from '../client/wp.module';
import { McpAuthGuard } from './mcp-auth.guard';
import { McpController } from './mcp.controller';
import { McpService } from './mcp.service';
import { MessagingTools } from './tools/messaging.tools';

/**
 * Exposes the WhatsApp client as MCP tools on `/mcp`.
 *
 * This is the command channel: an orchestrator calls in to make Luna send
 * something. Inbound WhatsApp events travel the other way, over a queue, and do
 * not belong here.
 */
@Module({
  imports: [WPModule],
  controllers: [McpController],
  providers: [McpService, MessagingTools, McpAuthGuard],
})
export class McpModule {}
