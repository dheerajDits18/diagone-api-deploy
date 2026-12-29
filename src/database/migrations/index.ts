import { Baseline1799000000000 } from './1799000000000-Baseline';
import { CompanyLetterhead1799100000000 } from './1799100000000-CompanyLetterhead';
import { CompanyProfilePermission1799200000000 } from './1799200000000-CompanyProfilePermission';
import { TestBuilder1799300000000 } from './1799300000000-TestBuilder';
import { AuditAccessRefused1799400000000 } from './1799400000000-AuditAccessRefused';
import { LabSpecialistSigning1799500000000 } from './1799500000000-LabSpecialistSigning';
import { RegrantRolePermissions1799600000000 } from './1799600000000-RegrantRolePermissions';
import { CompanyDeadlines1799700000000 } from './1799700000000-CompanyDeadlines';
import { ReportWarningDate1799800000000 } from './1799800000000-ReportWarningDate';
import { PreparationGiven1799900000000 } from './1799900000000-PreparationGiven';
import { SummaryDraftCount1800000000000 } from './1800000000000-SummaryDraftCount';

/** Registered migrations, in order. Applied on each start of the Docker image. */
export const MIGRATIONS = [
  Baseline1799000000000,
  CompanyLetterhead1799100000000,
  CompanyProfilePermission1799200000000,
  TestBuilder1799300000000,
  AuditAccessRefused1799400000000,
  LabSpecialistSigning1799500000000,
  RegrantRolePermissions1799600000000,
  CompanyDeadlines1799700000000,
  ReportWarningDate1799800000000,
  PreparationGiven1799900000000,
  SummaryDraftCount1800000000000,
];
