import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { TestModeService } from './test-mode.service';
import type { TestModeState } from './test-mode.service';
import { GeminiService } from '../gemini/gemini.service';
import type { GeminiGenerationResult } from '../gemini/gemini.service';

interface ToggleTestModePayload {
  enabled: boolean;
  to?: string;
  message?: string;
}

interface GeminiTestPayload {
  prompt?: string;
  model?: string;
}

interface GeminiTestResponse extends GeminiGenerationResult {
  prompt: string;
}

@Controller('test-mode')
export class TestModeController {
  constructor(
    private readonly testMode: TestModeService,
    private readonly gemini: GeminiService,
  ) {}

  @Get()
  getState(): TestModeState {
    return this.testMode.getState();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async setState(
    @Body() body: ToggleTestModePayload,
  ): Promise<TestModeState> {
    if (typeof body?.enabled !== 'boolean') {
      throw new BadRequestException('`enabled` (boolean) is required');
    }

    if (!body.enabled) {
      return this.testMode.disable();
    }

    if (!body.to) {
      throw new BadRequestException(
        '`to` is required when enabling test mode',
      );
    }

    try {
      return await this.testMode.enable({
        to: body.to,
        message: body.message,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('not registered on WhatsApp')) {
        throw new BadRequestException(message);
      }
      throw error;
    }
  }

  @Post('gemini')
  @HttpCode(HttpStatus.OK)
  async testGemini(
    @Body() body?: GeminiTestPayload,
  ): Promise<GeminiTestResponse> {
    const prompt =
      body?.prompt?.trim() || 'return a random carl jung quote';
    const model = body?.model?.trim() || 'gemini-2.5-flash-lite';

    const result = await this.gemini.generateMessageDetailed(prompt, model);
    return { prompt, ...result };
  }
}
