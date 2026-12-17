import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { setHolidays } from '../common/utils/dates';
import { AppSettingEntity } from '../database/entities';

/** Key/value platform settings (holidays, decline reasons, CST options). */
@Injectable()
export class SettingsService implements OnModuleInit {
  constructor(@InjectRepository(AppSettingEntity) private readonly repo: Repository<AppSettingEntity>) {}

  async onModuleInit(): Promise<void> {
    try {
      const h = await this.get<string[]>('holidays');
      if (h) setHolidays(h);
    } catch {
      /* table not migrated yet: keep defaults */
    }
  }

  async get<T>(key: string): Promise<T | undefined> {
    const row = await this.repo.findOne({ where: { key } });
    return row?.value as T | undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.repo.save({ key, value });
    if (key === 'holidays') setHolidays(value as string[]);
  }
}
