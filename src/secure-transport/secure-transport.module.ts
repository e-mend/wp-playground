import { Module } from '@nestjs/common';
import { SecureTransportService } from './secure-transport.service';

/**
 * Provides the encrypt/decrypt primitive for sensitive cross-service
 * payloads. Consumers should import this module and register the inbound
 * controller (`SecureTransportController`) where they have access to the
 * channels they want to dispatch to.
 */
@Module({
  providers: [SecureTransportService],
  exports: [SecureTransportService],
})
export class SecureTransportModule {}
