import { Module } from '@nestjs/common';
import { CompanyFormsService } from './company-forms.service';
import { CompanyTestsService } from './company-tests.service';
import { ReportImagesService } from './report-images.service';
import { ReportPreviewService } from './report-preview.service';
import { TestBuilderController } from './test-builder.controller';

@Module({
  controllers: [TestBuilderController],
  providers: [
    CompanyTestsService,
    CompanyFormsService,
    ReportPreviewService,
    ReportImagesService,
  ],
})
export class TestBuilderModule {}
