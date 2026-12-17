import * as catalog from './catalog.entity';
import * as identity from './identity.entity';
import * as ops from './ops.entity';
import * as order from './order.entity';
import * as practice from './practice.entity';

export * from './catalog.entity';
export * from './identity.entity';
export * from './ops.entity';
export * from './order.entity';
export * from './practice.entity';

const isEntity = (v: unknown): v is Function => typeof v === 'function' && v.name.endsWith('Entity');

/** Every entity class, for the DataSource. */
export const ENTITIES = [catalog, identity, ops, order, practice].flatMap((m) => Object.values(m).filter(isEntity));
