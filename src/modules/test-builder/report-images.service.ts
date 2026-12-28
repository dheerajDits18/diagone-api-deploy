import { HttpStatus, Injectable } from '@nestjs/common';
import { companyOf, type AuthUser } from '../../common/auth-user';
import { AppException, badRequest, notFound } from '../../common/errors';
import { sniffContentType } from '../../common/upload';
import { StorageService } from '../../core/storage.service';
import {
  REPORT_IMAGE_NAME,
  imageProblem,
  reportImageFolder,
  reportImageKey,
} from '../orders/services/report-images';

const MAX_IMAGE_BYTES = 1024 * 1024;

/**
 * Images a company puts in its report templates. A published version never changes, so an image is never
 * replaced or deleted.
 */
@Injectable()
export class ReportImagesService {
  constructor(private readonly storage: StorageService) {}

  /** The controller's pipe has already checked that the content is PNG or JPEG. */
  async add(
    user: AuthUser,
    file: Express.Multer.File,
  ): Promise<{ id: string }> {
    if (file.size > MAX_IMAGE_BYTES)
      throw new AppException(
        'FILE_TOO_LARGE',
        'An image can be up to 1 MB.',
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    const problem = imageProblem(file.buffer);
    if (problem) throw badRequest('VALIDATION_FAILED', problem);
    const { storageKey } = await this.storage.put(
      reportImageFolder(companyOf(user)),
      REPORT_IMAGE_NAME,
      file.buffer,
    );
    const name = storageKey.slice(storageKey.lastIndexOf('/') + 1);
    return { id: name.slice(0, name.indexOf('_')) };
  }

  async get(
    user: AuthUser,
    id: string,
  ): Promise<{ data: Buffer; contentType: string }> {
    const key = reportImageKey(companyOf(user), id);
    const data = await this.storage.get(key).catch(() => {
      throw notFound('Image');
    });
    return { data, contentType: sniffContentType(data) };
  }
}
