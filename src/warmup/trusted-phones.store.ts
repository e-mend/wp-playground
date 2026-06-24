import { Injectable, Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import type { TrustedPhonesFile } from './warmup.types';

const DATA_DIR = path.join(process.cwd(), 'data');
const FILE_PATH = path.join(DATA_DIR, 'trusted-phones.json');

function emptyFile(): TrustedPhonesFile {
  return {
    enabled: false,
    phones: [],
    lastRunAt: null,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Reads and writes the `data/trusted-phones.json` file that backs the warmup
 * job. Kept tiny and synchronous: the file is small and only touched on
 * config changes and once per daily run.
 */
@Injectable()
export class TrustedPhonesStore {
  private readonly logger = new Logger(TrustedPhonesStore.name);

  read(): TrustedPhonesFile {
    try {
      const raw = fs.readFileSync(FILE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<TrustedPhonesFile>;
      return {
        enabled: Boolean(parsed.enabled),
        phones: Array.isArray(parsed.phones) ? parsed.phones : [],
        lastRunAt: parsed.lastRunAt ?? null,
        updatedAt: parsed.updatedAt ?? new Date().toISOString(),
      };
    } catch (error) {
      const err = error as NodeJS.ErrnoException;
      if (err.code !== 'ENOENT') {
        this.logger.warn(
          `Could not read ${FILE_PATH}; falling back to empty config: ${err.message}`,
        );
      }
      return emptyFile();
    }
  }

  write(data: TrustedPhonesFile): TrustedPhonesFile {
    const next: TrustedPhonesFile = {
      ...data,
      updatedAt: new Date().toISOString(),
    };
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(FILE_PATH, `${JSON.stringify(next, null, 2)}\n`, 'utf-8');
    return next;
  }
}
