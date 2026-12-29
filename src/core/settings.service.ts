import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AppSettingEntity } from '../database/entities';

/** Key/value platform settings (holidays, decline reasons, CST options). */
@Injectable()
export class SettingsService {
  constructor(
    @InjectRepository(AppSettingEntity)
    private readonly repo: Repository<AppSettingEntity>,
  ) {}

  async get<T>(key: string): Promise<T | undefined> {
    const row = await this.repo.findOne({ where: { key } });
    return row?.value as T | undefined;
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.repo.save({ key, value });
  }
}
