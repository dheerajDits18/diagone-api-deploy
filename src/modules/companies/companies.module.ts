import { Module } from '@nestjs/common';
import { CompaniesController } from './companies.controller';
import { CompaniesService } from './companies.service';
import { CompanyProfileController } from './company-profile.controller';
import { DeadlineSettingsController } from './deadline-settings.controller';
import { DeadlineSettingsService } from './deadline-settings.service';
import { PerformanceController } from './performance.controller';
import { PerformanceService } from './performance.service';

@Module({
  controllers: [
    CompaniesController,
    CompanyProfileController,
    DeadlineSettingsController,
    PerformanceController,
  ],
  providers: [CompaniesService, DeadlineSettingsService, PerformanceService],
})
export class CompaniesModule {}
