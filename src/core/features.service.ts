import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import type { AuthUser } from '../common/auth-user';
import {
  PLATFORM_FEATURES,
  type PlatformFeature,
  type PlatformFeatures,
} from '../contracts/domain';
import { AppSettingEntity } from '../database/entities';
import { AuditService } from './audit.service';

const KEY = 'features';
const LABELS: Record<PlatformFeature, string> = {
  fax: 'Fax',
  invoice: 'Invoice',
};

/**
 * Unfinished screens a Super Admin shows or hides for every company at once (SA14). One `app_setting`
 * row holds them; a feature that was never saved is off. This only shows or hides screens: the closed
 * modules behind them stay closed (D4).
 */
@Injectable()
export class FeaturesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
  ) {}

  async get(m: EntityManager = this.ds.manager): Promise<PlatformFeatures> {
    const row = await m.getRepository(AppSettingEntity).findOneBy({ key: KEY });
    const saved = (row?.value ?? {}) as Partial<PlatformFeatures>;
    return { fax: saved.fax === true, invoice: saved.invoice === true };
  }

  /** Changes only the features named. The row is locked, so two changes at once both hold. */
  async update(
    actor: AuthUser,
    patch: Partial<PlatformFeatures>,
  ): Promise<PlatformFeatures> {
    return this.ds.transaction(async (m) => {
      await m.query(
        `INSERT INTO "app_setting" ("key", "value") VALUES ($1, '{}') ON CONFLICT ("key") DO NOTHING`,
        [KEY],
      );
      await m.query(`SELECT 1 FROM "app_setting" WHERE "key" = $1 FOR UPDATE`, [
        KEY,
      ]);
      const before = await this.get(m);
      const next = { ...before };
      for (const f of PLATFORM_FEATURES) next[f] = patch[f] ?? before[f];
      const changed = PLATFORM_FEATURES.filter((f) => next[f] !== before[f]);
      if (!changed.length) return before;
      await m.getRepository(AppSettingEntity).save({ key: KEY, value: next });
      for (const f of changed)
        await this.audit.log(
          actor,
          {
            category: 'admin',
            action: `${LABELS[f]} screens turned ${next[f] ? 'on' : 'off'}`,
            detail: 'Applies to every company.',
          },
          m,
        );
      return next;
    });
  }
}
