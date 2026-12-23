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
    logging: opts.logging ? ['query', 'error'] : ['error'],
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
