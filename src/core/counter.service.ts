import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/** Atomic counters for human-readable numbers (order numbers, MRNs), one sequence per company. */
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

  /** The next order number in a company, e.g. DG-24201. Each company has its own sequence (D10). */
  async nextOrderNumber(m: EntityManager, companyId: string): Promise<string> {
    return `DG-${await this.next(m, `order:${companyId}`, 24200)}`;
  }
}
