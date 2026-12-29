import { Module } from '@nestjs/common';
import { CompaniesController } from './companies.controller';
import { CompaniesService } from './companies.service';
import { CompanyProfileController } from './company-profile.controller';
import { DeadlineSettingsController } from './deadline-settings.controller';
import { DeadlineSettingsService } from './deadline-settings.service';
import { FeaturesController } from './features.controller';
import { PerformanceController } from './performance.controller';
import { PerformanceService } from './performance.service';

@Module({
  controllers: [
    CompaniesController,
    CompanyProfileController,
    DeadlineSettingsController,
    FeaturesController,
    PerformanceController,
  ],
  providers: [CompaniesService, DeadlineSettingsService, PerformanceService],
})
export class CompaniesModule {}
