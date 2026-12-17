import 'dotenv/config';
import dataSource from './data-source';
import { seed } from './seed';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data in production.');
  process.exit(1);
}
seed({ reset: process.argv.includes('--reset') })
  .then(() => dataSource.destroy())
  .catch(async (e: unknown) => {
    console.error(e);
    await dataSource.destroy().catch(() => undefined);
    process.exit(1);
  });
