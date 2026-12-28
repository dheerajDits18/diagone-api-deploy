import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { TestContent } from '../../contracts/domain';
import { companyOf, type AuthUser } from '../../common/auth-user';
import { StorageService } from '../../core/storage.service';
import { CompanyEntity } from '../../database/entities';
import { loadReportImages } from '../orders/services/report-images';
import { buildReportPdf } from '../orders/services/report-pdf';
import { CompanyFormsService } from './company-forms.service';
import { CompanyTestsService } from './company-tests.service';
import { sampleReport } from './sample-report';

/** Shows an owner the report while they edit a test. Drawn by the same code as a signed report. */
@Injectable()
export class ReportPreviewService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly tests: CompanyTestsService,
    private readonly forms: CompanyFormsService,
    private readonly storage: StorageService,
  ) {}

  async build(user: AuthUser, id: string, t: TestContent): Promise<Buffer> {
    // Answers 404 for another company's test.
    const { code } = await this.tests.get(user, id);
    const [{ questions }, company] = await Promise.all([
      this.forms.history(user),
      this.ds
        .getRepository(CompanyEntity)
        .findOneByOrFail({ id: companyOf(user) }),
    ]);
    const { name, phone, fax, email, website, logoKey, cstSection } = company;
    // Without its logo file the preview shows the mark instead, like the report.
    const logo = logoKey
      ? await this.storage.get(logoKey).catch(() => null)
      : null;
    const images = await loadReportImages(this.storage, company.id, [
      t.profile.report,
    ]);
    return buildReportPdf({
      ...sampleReport(
        code,
        t,
        questions,
        { name, phone, fax, email, website, logo },
        cstSection,
      ),
      images,
    });
  }
}
