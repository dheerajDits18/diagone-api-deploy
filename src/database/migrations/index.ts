import { InitialSchema1797413832424 } from './1797413832424-InitialSchema';
import { StoredFile1798000000000 } from './1798000000000-StoredFile';
import { NoDefaultAhr1798100000000 } from './1798100000000-NoDefaultAhr';
import { AddCompanies1798200000000 } from './1798200000000-AddCompanies';
import { SharedRoles1798300000000 } from './1798300000000-SharedRoles';

/** Applied in order by `npm run migration:run` (or automatically when MIGRATIONS_RUN=true). */
export const MIGRATIONS: Function[] = [
  InitialSchema1797413832424,
  StoredFile1798000000000,
  NoDefaultAhr1798100000000,
  AddCompanies1798200000000,
  SharedRoles1798300000000,
];
