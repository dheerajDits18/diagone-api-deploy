import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import { newId } from '../common/utils/ids';

export interface StoredFile {
  storageKey: string;
  sha256: string;
  sizeKb: number;
}

/**
 * File storage port. This adapter writes to a local directory (STORAGE_DIR).
 * In production bind an S3 (SSE-KMS) adapter with the same interface.
 */
@Injectable()
export class StorageService {
  private readonly root: string;

  constructor(config: ConfigService) {
    this.root = config.get<string>('STORAGE_DIR') ?? './storage';
  }

  async put(folder: string, fileName: string, data: Buffer): Promise<StoredFile> {
    const safeName = fileName.replace(/[^\w.\-]+/g, '_').slice(-120);
    const storageKey = `${folder}/${newId('f')}_${safeName}`;
    const path = this.resolve(storageKey);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, data);
    return { storageKey, sha256: createHash('sha256').update(data).digest('hex'), sizeKb: Math.max(1, Math.round(data.length / 1024)) };
  }

  async get(storageKey: string): Promise<Buffer> {
    return readFile(this.resolve(storageKey));
  }

  private resolve(key: string): string {
    const clean = normalize(key).replace(/^(\.\.(\/|\\|$))+/, '');
    return join(this.root, clean);
  }
}
