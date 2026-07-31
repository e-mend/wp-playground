import {
  Controller,
  Delete,
  Get,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { McpAuthGuard } from './mcp-auth.guard';
import { McpService } from './mcp.service';

/**
 * The Streamable HTTP endpoint clients connect to.
 *
 * Every handler takes the raw response: the transport writes the reply itself,
 * either as JSON or as an SSE stream it keeps open.
 */
@Controller('mcp')
@UseGuards(McpAuthGuard)
export class McpController {
  constructor(private readonly mcp: McpService) {}

  @Post()
  async handleClientRequest(
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.mcp.handlePost(request, response);
  }

  @Get()
  async openNotificationStream(
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.mcp.handleSessionRequest(request, response);
  }

  @Delete()
  async endSession(
    @Req() request: Request,
    @Res() response: Response,
  ): Promise<void> {
    await this.mcp.handleSessionRequest(request, response);
  }
}
