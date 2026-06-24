import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { WPClient } from '../client/wp.client';
import { GeminiService } from '../gemini/gemini.service';
import { TrustedPhonesStore } from './trusted-phones.store';
import type {
  TrustedPhone,
  WarmupRunResult,
  WarmupState,
} from './warmup.types';

const WARMUP_PROMPT =
  'Write a short, friendly, casual one-line WhatsApp message a person would send to a friend to keep in touch. No emojis required. Keep it under 120 characters.';

const FALLBACK_MESSAGES = [
  'Hey! Just checking in, how have you been?',
  'Good morning! Hope you have a great day.',
  'Hi there, thinking of you. All good on your end?',
  'Hey, long time no chat! How are things?',
  'Hope everything is going well with you!',
];

/** Delay between sends so the batch looks human and respects anti-ban pacing. */
const SEND_GAP_MS = 8000;

@Injectable()
export class WarmupService {
  private readonly logger = new Logger(WarmupService.name);
  private lastRunResult: WarmupRunResult | null = null;
  private running = false;

  constructor(
    private readonly wpClient: WPClient,
    private readonly gemini: GeminiService,
    private readonly store: TrustedPhonesStore,
  ) {}

  getState(): WarmupState {
    const file = this.store.read();
    return {
      enabled: file.enabled,
      phones: file.phones,
      lastRunAt: file.lastRunAt,
      lastRunResult: this.lastRunResult,
    };
  }

  setEnabled(enabled: boolean): WarmupState {
    const file = this.store.read();
    this.store.write({ ...file, enabled });
    this.logger.log(`Warmup job ${enabled ? 'activated' : 'deactivated'}.`);
    return this.getState();
  }

  async addPhone(input: string): Promise<WarmupState> {
    const trimmed = input?.trim();
    if (!trimmed) {
      throw new Error('A phone number is required');
    }

    const jid = await this.wpClient.resolveJid(trimmed);
    const file = this.store.read();

    if (file.phones.some((p) => p.jid === jid)) {
      this.logger.log(`Trusted phone ${jid} already present; skipping add.`);
      return this.getState();
    }

    const phone: TrustedPhone = {
      jid,
      input: trimmed,
      addedAt: new Date().toISOString(),
    };
    this.store.write({ ...file, phones: [...file.phones, phone] });
    this.logger.log(`Added trusted phone "${trimmed}" -> ${jid}.`);
    return this.getState();
  }

  removePhone(input: string): WarmupState {
    const trimmed = input?.trim();
    if (!trimmed) {
      throw new Error('A phone number is required');
    }

    const file = this.store.read();
    const phones = file.phones.filter(
      (p) => p.jid !== trimmed && p.input !== trimmed,
    );

    if (phones.length === file.phones.length) {
      this.logger.warn(`No trusted phone matched "${trimmed}" for removal.`);
    } else {
      this.logger.log(`Removed trusted phone matching "${trimmed}".`);
    }

    this.store.write({ ...file, phones });
    return this.getState();
  }

  /** Daily warmup pass over every trusted number. */
  @Cron(CronExpression.EVERY_DAY_AT_9AM)
  async handleDailyWarmup(): Promise<void> {
    await this.run();
  }

  /** Runs the warmup batch once. Exposed for manual triggering too. */
  async run(): Promise<WarmupRunResult> {
    if (this.running) {
      this.logger.warn('Warmup run already in progress; skipping.');
      return (
        this.lastRunResult ?? {
          ranAt: new Date().toISOString(),
          attempted: 0,
          sent: 0,
          failed: 0,
          skippedDisabled: false,
        }
      );
    }

    const file = this.store.read();
    const ranAt = new Date().toISOString();

    if (!file.enabled) {
      const result: WarmupRunResult = {
        ranAt,
        attempted: 0,
        sent: 0,
        failed: 0,
        skippedDisabled: true,
      };
      this.lastRunResult = result;
      return result;
    }

    if (file.phones.length === 0) {
      this.logger.log('Warmup enabled but no trusted phones configured.');
    }

    this.running = true;
    let sent = 0;
    let failed = 0;

    try {
      for (let i = 0; i < file.phones.length; i++) {
        const phone = file.phones[i];
        const message = await this.buildMessage();

        try {
          await this.wpClient.sendTextMessage({ to: phone.jid, message });
          sent++;
          this.logger.log(`Warmup message sent to ${phone.jid}.`);
        } catch (error) {
          failed++;
          this.logger.error(
            `Warmup send failed for ${phone.jid}`,
            error instanceof Error ? error.stack : String(error),
          );
        }

        if (i < file.phones.length - 1) {
          await this.delay(SEND_GAP_MS);
        }
      }

      const latest = this.store.read();
      this.store.write({ ...latest, lastRunAt: ranAt });
    } finally {
      this.running = false;
    }

    const result: WarmupRunResult = {
      ranAt,
      attempted: file.phones.length,
      sent,
      failed,
      skippedDisabled: false,
    };
    this.lastRunResult = result;
    this.logger.log(
      `Warmup run complete: ${sent} sent, ${failed} failed of ${file.phones.length}.`,
    );
    return result;
  }

  private async buildMessage(): Promise<string> {
    const generated = await this.gemini.generateMessage(WARMUP_PROMPT);
    if (generated) {
      return generated;
    }
    const idx = Math.floor(Math.random() * FALLBACK_MESSAGES.length);
    return FALLBACK_MESSAGES[idx];
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
