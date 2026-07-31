import { Module } from '@nestjs/common';
import { WPClient } from './wp.client';

/**
 * Owns the WhatsApp client so more than one feature module can inject the same
 * live socket. `AppModule` used to provide `WPClient` directly, which left no
 * way for a sibling module (the MCP server) to depend on it without a circular
 * import.
 *
 * There is deliberately one instance per process today. The second Baileys
 * instance for impersonation arrives with the tools that need it.
 */
@Module({
  providers: [WPClient],
  exports: [WPClient],
})
export class WPModule {}
