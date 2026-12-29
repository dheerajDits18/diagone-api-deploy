import { Client } from 'pg';
import type { DataSource } from 'typeorm';
import { todayIn } from '../src/common/utils/time-zones';
import { AppointmentEntity, OrderEntity } from '../src/database/entities';

/** Creates the local test database when it does not exist yet. */
export async function ensureDatabase(url: string): Promise<void> {
  const u = new URL(url);
  const name = u.pathname.slice(1).replace(/"/g, '');
  u.pathname = '/postgres';
  const c = new Client({ connectionString: u.toString() });
  await c.connect();
  try {
    const r = await c.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      name,
    ]);
    if (!r.rowCount) await c.query(`CREATE DATABASE "${name}"`);
  } finally {
    await c.end();
  }
}

/**
 * A visit starts only on its own day (NS11), and tests book later days. This puts the visit on today, in a
 * window nobody uses, while `work` starts it, then gives it back its booked time.
 */
export async function onItsDay<T>(
  ds: DataSource,
  orderId: string,
  work: () => PromiseLike<T>,
): Promise<T> {
  const appointments = ds.getRepository(AppointmentEntity);
  const { date, windowId } = await appointments.findOneByOrFail({ orderId });
  const { diagoneLocation } = await ds
    .getRepository(OrderEntity)
    .findOneOrFail({
      where: { id: orderId },
      relations: { diagoneLocation: true },
    });
  const today = todayIn(diagoneLocation.timeZone);
  await appointments.update({ orderId }, { date: today, windowId: 'test' });
  try {
    return await work();
  } finally {
    await appointments.update({ orderId }, { date, windowId });
  }
}
