import { Module } from '@nestjs/common';
import { CompanyFormsService } from './company-forms.service';
import { CompanyTestsService } from './company-tests.service';
import { TestBuilderController } from './test-builder.controller';

@Module({
  controllers: [TestBuilderController],
  providers: [CompanyTestsService, CompanyFormsService],
})
export class TestBuilderModule {}
