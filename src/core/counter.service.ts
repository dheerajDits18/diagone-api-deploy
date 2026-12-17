import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/** Atomic counters for human-readable numbers (order numbers, MRNs). */
@Injectable()
export class CounterService {
  async next(m: EntityManager, key: string, start: number): Promise<number> {
    const rows: { value: number }[] = await m.query(
      `INSERT INTO counter(key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = counter.value + 1
       RETURNING value`,
      [key, start],
    );
    return rows[0].value;
  }

  async nextOrderId(m: EntityManager): Promise<string> {
    return `DG-${await this.next(m, 'order', 24200)}`;
  }
}
