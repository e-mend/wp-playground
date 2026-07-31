import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, timingSafeEqual } from 'crypto';
import type { Request } from 'express';

/** Below this, a token is short enough to be worth complaining about. */
const MIN_TOKEN_LENGTH = 32;

/**
 * Bearer-token gate on the MCP endpoint.
 *
 * The transport carries tools that can send WhatsApp messages as us, so it is
 * meant to be bound to localhost or a private network *and* authenticated.
 *
 * When `MCP_AUTH_TOKEN` is unset the endpoint refuses every request instead of
 * refusing to boot: the WhatsApp bridge has jobs of its own that should keep
 * running while the MCP side is still being configured.
 */
@Injectable()
export class McpAuthGuard implements CanActivate {
  private readonly logger = new Logger(McpAuthGuard.name);
  private readonly expected: Buffer | undefined;

  constructor() {
    const token = process.env.MCP_AUTH_TOKEN?.trim();

    if (!token) {
      this.logger.error(
        'MCP_AUTH_TOKEN is not set — /mcp will reject every request. ' +
          'Generate one with: openssl rand -hex 32',
      );
      return;
    }
    if (token.length < MIN_TOKEN_LENGTH) {
      this.logger.warn(
        `MCP_AUTH_TOKEN is only ${token.length} chars; use at least ${MIN_TOKEN_LENGTH}.`,
      );
    }
    this.expected = this.digest(token);
  }

  canActivate(context: ExecutionContext): boolean {
    if (!this.expected) {
      throw new UnauthorizedException('MCP server is not configured for auth');
    }

    const request = context.switchToHttp().getRequest<Request>();
    const [scheme, presented] = (request.headers.authorization ?? '').split(
      ' ',
    );

    if (scheme?.toLowerCase() !== 'bearer' || !presented) {
      throw new UnauthorizedException(
        'Expected an Authorization: Bearer token',
      );
    }
    // Compare digests so the buffers are always the same length and the
    // comparison cannot leak the token length.
    if (!timingSafeEqual(this.digest(presented), this.expected)) {
      this.logger.warn(`Rejected MCP request with a bad bearer token`);
      throw new UnauthorizedException('Invalid MCP bearer token');
    }

    return true;
  }

  private digest(token: string): Buffer {
    return createHash('sha256').update(token, 'utf8').digest();
  }
}
