import { Injectable, Logger } from '@nestjs/common';
import { GoogleGenAI } from '@google/genai';

const DEFAULT_MODEL = 'gemini-2.5-flash-lite';

export interface GeminiGenerationResult {
  ok: boolean;
  available: boolean;
  model: string;
  text: string | null;
  error: string | null;
}

@Injectable()
export class GeminiService {
  private readonly logger = new Logger(GeminiService.name);
  private readonly client: GoogleGenAI | null;

  constructor() {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      this.logger.warn(
        'GEMINI_API_KEY is not set; GeminiService will return null for all calls.',
      );
      this.client = null;
      return;
    }
    this.client = new GoogleGenAI({ apiKey });
  }

  isAvailable(): boolean {
    return this.client !== null;
  }

  async generateMessage(
    prompt: string,
    model: string = DEFAULT_MODEL,
  ): Promise<string | null> {
    const result = await this.generateMessageDetailed(prompt, model);
    return result.text;
  }

  async generateMessageDetailed(
    prompt: string,
    model: string = DEFAULT_MODEL,
  ): Promise<GeminiGenerationResult> {
    if (!this.client) {
      return {
        ok: false,
        available: false,
        model,
        text: null,
        error: 'GEMINI_API_KEY is not set',
      };
    }

    try {
      const response = await this.client.models.generateContent({
        model,
        contents: prompt,
      });
      const trimmed = response.text?.trim();
      const text = trimmed && trimmed.length > 0 ? trimmed : null;
      return {
        ok: text !== null,
        available: true,
        model,
        text,
        error: text === null ? 'Empty response from Gemini' : null,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        'Gemini generation failed',
        error instanceof Error ? error.stack : message,
      );
      return {
        ok: false,
        available: true,
        model,
        text: null,
        error: message,
      };
    }
  }
}
