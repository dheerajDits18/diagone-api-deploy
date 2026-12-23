import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { DataSource } from 'typeorm';
import { newId } from '../common/utils/ids';
import type { Env } from '../config/env';
import { StoredFileEntity } from '../database/entities';

export interface StoredFile {
  storageKey: string;
  sha256: string;
  sizeKb: number;
}

/**
 * File storage port. With the S3 settings present, files go to the object-store bucket; without them
 * they are kept in Postgres (table `stored_file`). Either way they survive restarts and redeploys.
 * Everything goes through this class, and a file is only ever served by the API after its access check:
 * no bucket address is stored or returned, so the bucket's own visibility setting does not expose files.
 */
@Injectable()
export class StorageService {
  private readonly s3?: { client: S3Client; bucket: string };

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    config: ConfigService<Env, true>,
  ) {
    const cfg = config.get('S3', { infer: true }) as Env['S3'];
    if (cfg) {
      this.s3 = {
        bucket: cfg.bucket,
        client: new S3Client({
          endpoint: cfg.endpoint,
          region: cfg.region,
          forcePathStyle: true,
          requestChecksumCalculation: 'WHEN_REQUIRED',
          responseChecksumValidation: 'WHEN_REQUIRED',
          credentials: {
            accessKeyId: cfg.accessKeyId,
            secretAccessKey: cfg.secretAccessKey,
          },
        }),
      };
    }
  }

  async put(
    folder: string,
    fileName: string,
    data: Buffer,
  ): Promise<StoredFile> {
    const safeName = fileName.replace(/[^\w.\-]+/g, '_').slice(-120);
    const storageKey = `${folder}/${newId()}_${safeName}`;
    if (this.s3)
      await this.s3.client.send(
        new PutObjectCommand({
          Bucket: this.s3.bucket,
          Key: storageKey,
          Body: data,
          ContentLength: data.length,
        }),
      );
    else
      await this.ds
        .getRepository(StoredFileEntity)
        .insert({ key: storageKey, data, sizeBytes: data.length });
    return {
      storageKey,
      sha256: createHash('sha256').update(data).digest('hex'),
      sizeKb: Math.max(1, Math.round(data.length / 1024)),
    };
  }

  /** Throws when the key is unknown; callers turn that into "not found". */
  async get(storageKey: string): Promise<Buffer> {
    if (this.s3) {
      const out = await this.s3.client.send(
        new GetObjectCommand({ Bucket: this.s3.bucket, Key: storageKey }),
      );
      if (!out.Body) throw new Error('Stored file not found.');
      return Buffer.from(await out.Body.transformToByteArray());
    }
    const row = await this.ds
      .getRepository(StoredFileEntity)
      .findOne({
        where: { key: storageKey },
        select: { key: true, data: true },
      });
    if (!row) throw new Error('Stored file not found.');
    return row.data;
  }
}
