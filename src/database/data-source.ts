import 'reflect-metadata';
import 'dotenv/config';
import { DataSource, type DataSourceOptions } from 'typeorm';
import './pg-types';
import { ENTITIES } from './entities';
import { SnakeNamingStrategy } from './naming.strategy';
import { MIGRATIONS } from './migrations';

export function dataSourceOptions(
  url: string,
  opts: { ssl?: boolean; logging?: boolean } = {},
): DataSourceOptions {
  return {
    type: 'postgres',
    url,
    entities: ENTITIES,
    migrations: MIGRATIONS,
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: false,
    migrationsRun: false,
    // TypeORM's error log prints the failed SQL with its parameters, which can hold patient data, so
    // it is off unless DB_LOGGING is set (local debugging only). Errors still reach the exception
    // filter, which maps the database's own checks to API errors and logs the rest without values.
    logging: opts.logging ? ['query', 'error'] : false,
    ssl: opts.ssl ? { rejectUnauthorized: true } : false,
  };
}

/** Used by the TypeORM CLI (migrations) and the seed script. */
export default new DataSource(
  dataSourceOptions(
    process.env.DATABASE_URL ??
      'postgres://diagone:diagone@localhost:5432/diagone',
    {
      ssl: process.env.DB_SSL === 'true',
    },
  ),
);
