import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { AuthUser } from '../common/decorators';
import { Setting } from '../entities/setting.entity';
import { SETTING_DEFS, SettingKey } from './settings.defs';

@Injectable()
export class SettingsService {
  constructor(private ds: DataSource, private audit: AuditService) {}

  async all() {
    const rows = await this.ds.manager.find(Setting);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return (Object.keys(SETTING_DEFS) as SettingKey[]).map((key) => {
      const row = byKey.get(key);
      return {
        key, label: SETTING_DEFS[key].label,
        value: row ? Number(row.value) : SETTING_DEFS[key].def, default: SETTING_DEFS[key].def,
        updatedAt: row?.updatedAt ?? null, updatedBy: row?.updatedBy ?? null,
      };
    });
  }

  async getNumber(key: SettingKey): Promise<number> {
    const row = await this.ds.manager.findOneBy(Setting, { key });
    return row ? Number(row.value) : SETTING_DEFS[key].def;
  }

  async update(key: string, value: number, me: AuthUser) {
    if (!(key in SETTING_DEFS)) throw new NotFoundException('Không có tham số này');
    const k = key as SettingKey;
    const def = SETTING_DEFS[k];
    if (!Number.isFinite(value) || value < def.min || value > def.max || (def.int && !Number.isInteger(value))) {
      throw new BadRequestException(`Giá trị phải trong khoảng ${def.min}..${def.max}${def.int ? ' và là số nguyên' : ''}`);
    }
    // BR16: mốc nhắc N giờ phải nằm trước hạn hủy (BR4) để hội viên còn kịp hủy
    if (k === 'cancel_cutoff_minutes' || k === 'reminder_hours_before') {
      const cutoff = k === 'cancel_cutoff_minutes' ? value : await this.getNumber('cancel_cutoff_minutes');
      const hours = k === 'reminder_hours_before' ? value : await this.getNumber('reminder_hours_before');
      if (hours * 60 <= cutoff) throw new BadRequestException('Mốc nhắc (N giờ) phải trước hạn hủy (BR16)');
    }
    return this.ds.transaction(async (m) => {
      const old = await m.findOneBy(Setting, { key: k });
      await m.save(Setting, { key: k, value: String(value), updatedBy: me.id });
      await this.audit.log(m, me.id, 'setting.update', { type: 'setting' },
        { key: k, from: old ? Number(old.value) : def.def, to: value });
      return { key: k, value };
    });
  }
}