import { HttpStatus, type PipeTransform } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { memoryStorage } from 'multer';
import { AppException } from './errors';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // LLD A19

export const uploadOptions: MulterOptions = { storage: memoryStorage(), limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } };

const SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8,
};

/** Validates presence, size and real content type (magic bytes, not the client's claim). */
export class FileTypePipe implements PipeTransform<Express.Multer.File | undefined, Express.Multer.File> {
  constructor(private readonly allowed: string[]) {}

  transform(file: Express.Multer.File | undefined): Express.Multer.File {
    if (!file) throw new AppException('VALIDATION_FAILED', 'Attach a file in the "file" field.', HttpStatus.BAD_REQUEST);
    if (file.size > MAX_UPLOAD_BYTES) throw new AppException('FILE_TOO_LARGE', 'Files can be up to 50 MB.', HttpStatus.PAYLOAD_TOO_LARGE);
    const ok = this.allowed.some((type) => SIGNATURES[type]?.(file.buffer));
    if (!ok) {
      const names = this.allowed.map((t) => t.split('/')[1].toUpperCase()).join(' or ');
      throw new AppException('UNSUPPORTED_MEDIA_TYPE', `Only ${names} files are accepted.`, HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    }
    return file;
  }
}

/** The real content type of a stored file, by its first bytes (never by its name). */
export function sniffContentType(data: Buffer): string {
  for (const [type, matches] of Object.entries(SIGNATURES)) if (matches(data)) return type;
  return 'application/octet-stream';
}

export const PDF_ONLY = new FileTypePipe(['application/pdf']);
export const DOCUMENT_TYPES = new FileTypePipe(['application/pdf', 'image/png', 'image/jpeg']);
