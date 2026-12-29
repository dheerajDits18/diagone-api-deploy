import { Module } from '@nestjs/common';
import { CompaniesController } from './companies.controller';
import { CompaniesService } from './companies.service';
import { CompanyProfileController } from './company-profile.controller';
import { DeadlineSettingsController } from './deadline-settings.controller';
import { DeadlineSettingsService } from './deadline-settings.service';

@Module({
  controllers: [
    CompaniesController,
    CompanyProfileController,
    DeadlineSettingsController,
  ],
  providers: [CompaniesService, DeadlineSettingsService],
})
export class CompaniesModule {}
