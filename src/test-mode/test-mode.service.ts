import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { WPClient } from '../client/wp.client';
import { GeminiService } from '../gemini/gemini.service';

export interface TestModeState {
  enabled: boolean;
  to: string | null;
  message: string;
  lastSentAt: string | null;
  sendCount: number;
}

export interface EnableTestModeOptions {
  to: string;
  message?: string;
}

const FALLBACK_MESSAGE = 'Testing ping every 10 minutes';
const QUOTE_PROMPT = 'return a random carl jung quote';

@Injectable()
export class TestModeService {
  private readonly logger = new Logger(TestModeService.name);

  private enabled = false;
  private to: string | null = null;
  private message: string = FALLBACK_MESSAGE;
  private lastSentAt: Date | null = null;
  private sendCount = 0;

  constructor(
    private readonly wpClient: WPClient,
    private readonly gemini: GeminiService,
  ) {}

  getState(): TestModeState {
    return {
      enabled: this.enabled,
      to: this.to,
      message: this.message,
      lastSentAt: this.lastSentAt?.toISOString() ?? null,
      sendCount: this.sendCount,
    };
  }

  async enable(opts: EnableTestModeOptions): Promise<TestModeState> {
    const resolvedJid = await this.wpClient.resolveJid(opts.to);
    this.to = resolvedJid;
    this.message = await this.resolveMessage(opts.message);
    this.enabled = true;

    await this.wpClient.sendTextMessage({
      to: this.to,
      message: this.message,
    });
    this.logger.log(
      `Test mode enabled. Input "${opts.to}" -> resolved jid "${this.to}". Will send every 10 minutes.`,
    );
    return this.getState();
  }

  private async resolveMessage(provided?: string): Promise<string> {
    const trimmed = provided?.trim();
    if (trimmed) {
      return trimmed;
    }

    const generated = await this.gemini.generateMessage(QUOTE_PROMPT);
    if (generated) {
      this.logger.log('Using Gemini-generated Carl Jung quote as test message.');
      return generated;
    }

    this.logger.log(
      'Gemini unavailable; falling back to default test message.',
    );
    return FALLBACK_MESSAGE;
  }

  disable(): TestModeState {
    this.enabled = false;
    this.logger.log('Test mode disabled.');
    return this.getState();
  }

  @Cron(CronExpression.EVERY_10_MINUTES)
  async handleTick(): Promise<void> {
    if (!this.enabled || !this.to) {
      return;
    }

    const nextCount = this.sendCount + 1;
    const text = `[Test mode] ${this.message} (#${nextCount} at ${new Date().toISOString()})`;

    try {
      await this.wpClient.sendTextMessage({ to: this.to, message: text });
      this.sendCount = nextCount;
      this.lastSentAt = new Date();
      this.logger.log(`Test mode tick #${this.sendCount} sent to ${this.to}`);
    } catch (error) {
      this.logger.error(
        `Test mode tick failed for ${this.to}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
