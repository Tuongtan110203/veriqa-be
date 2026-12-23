import { Injectable } from '@nestjs/common';
import {
  DEFAULT_OPS_SETTINGS,
  type OpsSettings,
  withDefaults,
} from '../ops-settings';
import { OpsRepository } from '../repositories/ops.repository';

const KEY = 'ops';

/** The admin site's own settings (digest, alerts), with defaults for what was never saved. */
@Injectable()
export class OpsSettingsService {
  constructor(private readonly repo: OpsRepository) {}

  async get(): Promise<OpsSettings> {
    return withDefaults(await this.repo.setting<Partial<OpsSettings>>(KEY));
  }

  async save(next: OpsSettings, by: string) {
    const clean = withDefaults(next);
    clean.digest.hour = Math.min(
      23,
      Math.max(0, Math.round(clean.digest.hour)),
    );
    await this.repo.saveSetting(KEY, clean, by);
    return clean;
  }

  defaults() {
    return DEFAULT_OPS_SETTINGS;
  }
}
