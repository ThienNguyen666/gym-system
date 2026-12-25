import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { Booking } from '../entities/booking.entity';
import { NoShowApproach } from '../entities/enums';
import { NoShowPrediction } from '../entities/no-show-prediction.entity';
import { SettingsService } from '../settings/settings.service';

export interface BookingRisk {
  approach: NoShowApproach;
  riskScore: number;
  isColdStart: boolean;
  modelVersion: string;
  scoredAt: Date;
  flagged: boolean;
}

@Injectable()
export class NoshowService {
  private readonly log = new Logger(NoshowService.name);
  readonly activeApproach: NoShowApproach;

  constructor(
    private ds: DataSource,
    private config: ConfigService,
    private settings: SettingsService,
  ) {
    const approach = this.config.get<string>('NOSHOW_APPROACH') ?? NoShowApproach.RULE_BASED;
    if (approach !== NoShowApproach.RULE_BASED && approach !== NoShowApproach.LEARNED_MODEL) {
      throw new Error('NOSHOW_APPROACH phải là rule_based hoặc learned_model');
    }
    this.activeApproach = approach;
  }

  onBookingCreated(bookingId: string) {
    this.runInBackground(`/score/booking/${bookingId}`, 'chấm điểm lượt đặt mới');
  }

  onBookingCancelled(bookingId: string) {
    void this.ds.getRepository(Booking).findOne({
      select: { memberId: true },
      where: { id: bookingId },
    }).then((booking) => {
      if (booking) this.rescoreMember(booking.memberId);
    }).catch((error: unknown) => {
      this.log.warn(`Không thể lấy hội viên sau khi hủy lượt đặt: ${this.errorMessage(error)}`);
    });
  }

  rescoreMember(memberId: string) {
    this.runInBackground(`/score/member/${memberId}`, 'chấm lại điểm hội viên');
  }

  async latestScores(bookingIds: string[]): Promise<Map<string, BookingRisk>> {
    const result = new Map<string, BookingRisk>();
    if (bookingIds.length === 0) return result;

    const threshold = await this.settings.getNumber('risk_threshold');
    const rows = await this.ds.getRepository(NoShowPrediction).createQueryBuilder('p')
      .where('p.bookingId IN (:...bookingIds)', { bookingIds })
      .andWhere('p.approach = :approach', { approach: this.activeApproach })
      .orderBy('p.scoredAt', 'DESC')
      .getMany();

    for (const row of rows) {
      if (!result.has(row.bookingId)) {
        result.set(row.bookingId, {
          approach: row.approach,
          riskScore: Number(row.riskScore),
          isColdStart: row.isColdStart,
          modelVersion: row.modelVersion,
          scoredAt: row.scoredAt,
          flagged: Number(row.riskScore) >= threshold,
        });
      }
    }
    return result;
  }

  async scoresForBooking(bookingId: string) {
    if (!(await this.ds.manager.existsBy(Booking, { id: bookingId }))) {
      throw new NotFoundException('Không tìm thấy lượt đặt');
    }

    const threshold = await this.settings.getNumber('risk_threshold');
    const rows = await this.ds.getRepository(NoShowPrediction).find({
      where: { bookingId },
      order: { scoredAt: 'DESC' },
    });
    const latest = new Map<NoShowApproach, NoShowPrediction>();
    for (const row of rows) {
      if (!latest.has(row.approach)) latest.set(row.approach, row);
    }

    return {
      bookingId,
      threshold,
      scores: [...latest.values()].map((row) => ({
        approach: row.approach,
        riskScore: Number(row.riskScore),
        isColdStart: row.isColdStart,
        modelVersion: row.modelVersion,
        scoredAt: row.scoredAt,
        flagged: Number(row.riskScore) >= threshold,
      })),
    };
  }

  async batchScore() {
    return this.requestAi('/score/batch');
  }

  private runInBackground(path: string, action: string) {
    if (this.config.get('NOSHOW_AUTOSCORE') === '0') return; // tắt khi đo thực nghiệm (TC1)
    void this.requestAi(path).catch((error: unknown) => {
      this.log.warn(`Không thể ${action}: ${this.errorMessage(error)}`);
    });
  }

  private async requestAi(path: string): Promise<unknown> {
    const baseUrl = (this.config.get<string>('AI_SERVICE_URL') ?? 'http://localhost:8000').replace(/\/+$/, '');
    const serviceKey = this.config.get<string>('AI_SERVICE_KEY') ?? '';
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers: { 'X-Service-Key': serviceKey },
        signal: AbortSignal.timeout(5000),
      });
    } catch (error) {
      this.log.warn(`AI service request failed: ${this.errorMessage(error)}`);
      throw new ServiceUnavailableException('Dịch vụ AI hiện không khả dụng');
    }

    if (!response.ok) {
      this.log.warn(`AI service returned HTTP ${response.status}`);
      throw new ServiceUnavailableException('Dịch vụ AI hiện không khả dụng');
    }

    try {
      return await response.json();
    } catch (error) {
      this.log.error(`AI service returned invalid JSON: ${this.errorMessage(error)}`);
      throw new ServiceUnavailableException('Dịch vụ AI trả về kết quả không hợp lệ');
    }
  }

  private errorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
}