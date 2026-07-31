import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { randomUUID } from 'crypto';
import type { Request, Response } from 'express';
import { MessagingTools } from './tools/messaging.tools';

const SERVER_NAME = 'luna-whatsapp';
const SERVER_VERSION = '0.1.0';

const INSTRUCTIONS =
  'Tools for operating a WhatsApp account. Addresses are either an E.164 phone ' +
  'number or a full JID; groups end in @g.us. Replying to a message requires the ' +
  'id of a message this server has seen, which it keeps for a limited time.';

/**
 * Hosts the MCP server over Streamable HTTP.
 *
 * One `McpServer` is built per client session and handed its own transport —
 * the SDK owns the transport once connected, so sessions cannot share one. The
 * handshake, capability negotiation, `tools/list` and `tools/call` are all
 * implemented by the SDK; this class only manages session lifetime and routes
 * requests to the right transport.
 */
@Injectable()
export class McpService implements OnModuleDestroy {
  private readonly logger = new Logger(McpService.name);
  private readonly transports = new Map<
    string,
    StreamableHTTPServerTransport
  >();

  constructor(private readonly messagingTools: MessagingTools) {}

  /**
   * POST /mcp — the channel every client request arrives on. An `initialize`
   * call opens a session; everything else must name an open one.
   */
  async handlePost(request: Request, response: Response): Promise<void> {
    const sessionId = this.sessionIdOf(request);

    if (sessionId) {
      const transport = this.transports.get(sessionId);
      if (!transport) {
        this.rejectRequest(response, 404, `Unknown session "${sessionId}"`);
        return;
      }
      await transport.handleRequest(request, response, request.body);
      return;
    }

    if (!isInitializeRequest(request.body)) {
      this.rejectRequest(
        response,
        400,
        'Missing mcp-session-id header; only initialize may omit it',
      );
      return;
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        this.transports.set(id, transport);
        this.logger.log(
          `MCP session opened: ${id} (${this.transports.size} active)`,
        );
      },
      onsessionclosed: (id) => this.forget(id),
    });
    // Covers transport-level teardown (dropped connection), which does not go
    // through onsessionclosed.
    transport.onclose = () => {
      if (transport.sessionId) this.forget(transport.sessionId);
    };

    await this.createServer().connect(transport);
    await transport.handleRequest(request, response, request.body);
  }

  /**
   * GET /mcp opens the server-to-client notification stream; DELETE /mcp ends
   * the session. Both act on an existing session, so they share a path.
   */
  async handleSessionRequest(
    request: Request,
    response: Response,
  ): Promise<void> {
    const sessionId = this.sessionIdOf(request);
    const transport = sessionId ? this.transports.get(sessionId) : undefined;

    if (!transport) {
      this.rejectRequest(
        response,
        404,
        sessionId
          ? `Unknown session "${sessionId}"`
          : 'Missing mcp-session-id header',
      );
      return;
    }

    await transport.handleRequest(request, response);
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all(
      [...this.transports.values()].map((transport) =>
        transport.close().catch((error) => {
          this.logger.warn(`Error closing MCP transport: ${String(error)}`);
        }),
      ),
    );
    this.transports.clear();
  }

  private createServer(): McpServer {
    const server = new McpServer(
      { name: SERVER_NAME, version: SERVER_VERSION },
      { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
    );
    this.messagingTools.register(server);
    return server;
  }

  private sessionIdOf(request: Request): string | undefined {
    const header = request.headers['mcp-session-id'];
    return Array.isArray(header) ? header[0] : header;
  }

  private forget(sessionId: string): void {
    if (this.transports.delete(sessionId)) {
      this.logger.log(
        `MCP session closed: ${sessionId} (${this.transports.size} active)`,
      );
    }
  }

  /** JSON-RPC shaped rejection, for errors raised before a transport exists. */
  private rejectRequest(
    response: Response,
    status: number,
    message: string,
  ): void {
    this.logger.warn(`MCP request rejected (${status}): ${message}`);
    response.status(status).json({
      jsonrpc: '2.0',
      error: { code: -32000, message },
      id: null,
    });
  }
}
