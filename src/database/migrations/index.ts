import { Baseline1799000000000 } from './1799000000000-Baseline';
import { CompanyLetterhead1799100000000 } from './1799100000000-CompanyLetterhead';

/** Registered migrations, in order. Applied on each start of the Docker image. */
export const MIGRATIONS = [
  Baseline1799000000000,
  CompanyLetterhead1799100000000,
];
