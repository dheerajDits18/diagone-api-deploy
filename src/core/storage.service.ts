import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { newId } from '../common/utils/ids';
import { StoredFileEntity } from '../database/entities';

export interface StoredFile {
  storageKey: string;
  sha256: string;
  sizeKb: number;
}

/**
 * File storage port. Files are kept in the database (table `stored_file`), so they survive restarts
 * and redeploys. Everything goes through this class; no other code touches the table or the disk.
 * An object-store adapter can replace it later without changing callers.
 */
@Injectable()
export class StorageService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async put(folder: string, fileName: string, data: Buffer): Promise<StoredFile> {
    const safeName = fileName.replace(/[^\w.\-]+/g, '_').slice(-120);
    const storageKey = `${folder}/${newId('f')}_${safeName}`;
    await this.ds.getRepository(StoredFileEntity).insert({ key: storageKey, data, sizeBytes: data.length });
    return { storageKey, sha256: createHash('sha256').update(data).digest('hex'), sizeKb: Math.max(1, Math.round(data.length / 1024)) };
  }

  /** Throws when the key is unknown; callers turn that into "not found". */
  async get(storageKey: string): Promise<Buffer> {
    const row = await this.ds.getRepository(StoredFileEntity).findOne({ where: { key: storageKey }, select: { key: true, data: true } });
    if (!row) throw new Error('Stored file not found.');
    return row.data;
  }
}
