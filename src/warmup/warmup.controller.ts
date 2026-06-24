import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { WarmupService } from './warmup.service';
import type { WarmupRunResult, WarmupState } from './warmup.types';

interface ToggleWarmupPayload {
  enabled: boolean;
}

interface PhonePayload {
  phone: string;
}

@Controller('warmup')
export class WarmupController {
  constructor(private readonly warmup: WarmupService) {}

  @Get()
  getState(): WarmupState {
    return this.warmup.getState();
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  setEnabled(@Body() body: ToggleWarmupPayload): WarmupState {
    if (typeof body?.enabled !== 'boolean') {
      throw new BadRequestException('`enabled` (boolean) is required');
    }
    return this.warmup.setEnabled(body.enabled);
  }

  @Post('phones')
  @HttpCode(HttpStatus.OK)
  async addPhone(@Body() body: PhonePayload): Promise<WarmupState> {
    if (!body?.phone) {
      throw new BadRequestException('`phone` is required');
    }
    try {
      return await this.warmup.addPhone(body.phone);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (
        message.includes('not registered on WhatsApp') ||
        message.includes('phone number is required')
      ) {
        throw new BadRequestException(message);
      }
      throw error;
    }
  }

  @Delete('phones')
  @HttpCode(HttpStatus.OK)
  removePhone(@Body() body: PhonePayload): WarmupState {
    if (!body?.phone) {
      throw new BadRequestException('`phone` is required');
    }
    return this.warmup.removePhone(body.phone);
  }

  @Post('run')
  @HttpCode(HttpStatus.OK)
  run(): Promise<WarmupRunResult> {
    return this.warmup.run();
  }
}
