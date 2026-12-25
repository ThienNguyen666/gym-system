import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../common/decorators';
import { BodyMetric } from '../entities/body-metric.entity';
import { Role, UserStatus } from '../entities/enums';
import { MemberProfile } from '../entities/member-profile.entity';
import { TrainerAssignment } from '../entities/trainer-assignment.entity';
import { TrainerProfile } from '../entities/trainer-profile.entity';
import { NutritionNote, TrainingPlan } from '../entities/training-content.entity';
import { BodyMetricDto, SavePlanDto } from './training.dto';

@Injectable()
export class TrainingService {
  constructor(private ds: DataSource) {}

  /** UC-34: khóa dòng hội viên để mỗi lúc chỉ có một HLV phụ trách (BR13) */
  assign(memberId: string, trainerId: string) {
    return this.ds.transaction(async (m) => {
      const member = await m.findOne(MemberProfile, { where: { userId: memberId }, lock: { mode: 'pessimistic_write' } });
      if (!member) throw new NotFoundException('Không tìm thấy hội viên');
      const trainer = await m.findOne(TrainerProfile, { where: { userId: trainerId }, relations: { user: true } });
      if (!trainer) throw new NotFoundException('Không tìm thấy Huấn luyện viên');
      if (trainer.user.status !== UserStatus.ACTIVE) throw new BadRequestException('Huấn luyện viên đang bị khóa');
      await m.update(TrainerAssignment, { memberId, isActive: true }, { isActive: false });
      await m.insert(TrainerAssignment, { memberId, trainerId });
      return { memberId, trainerId };
    });
  }

  /** UC-35 */
  async savePlan(memberId: string, d: SavePlanDto, me: AuthUser) {
    await this.assertAccess(memberId, me);
    if (!d.planContent && !d.nutritionNote) throw new BadRequestException('Cần planContent hoặc nutritionNote');
    await this.ds.transaction(async (m) => {
      const base = { memberId, trainerId: me.id };
      if (d.planContent) await m.insert(TrainingPlan, { ...base, content: d.planContent });
      if (d.nutritionNote) await m.insert(NutritionNote, { ...base, content: d.nutritionNote });
    });
    return this.getPlan(memberId, me);
  }

  /** UC-36 */
  async getPlan(memberId: string, me: AuthUser) {
    await this.assertAccess(memberId, me);
    const latest = { where: { memberId }, order: { createdAt: 'DESC' as const } };
    const [plan, note, assignment] = await Promise.all([
      this.ds.manager.findOne(TrainingPlan, latest),
      this.ds.manager.findOne(NutritionNote, latest),
      this.ds.manager.findOneBy(TrainerAssignment, { memberId, isActive: true }),
    ]);
    return {
      memberId,
      trainerId: assignment?.trainerId ?? null,
      planContent: plan?.content ?? null,
      planUpdatedAt: plan?.createdAt ?? null,
      nutritionNote: note?.content ?? null,
      noteUpdatedAt: note?.createdAt ?? null,
    };
  }

  async addMetric(memberId: string, d: BodyMetricDto, me: AuthUser) {
    await this.assertAccess(memberId, me);
    if (d.weightKg == null && d.heightCm == null && d.bodyFatPercent == null) {
      throw new BadRequestException('Cần ít nhất một chỉ số');
    }
    return this.ds.manager.save(BodyMetric, this.ds.manager.create(BodyMetric, { memberId, ...d }));
  }

  async listMetrics(memberId: string, me: AuthUser) {
    await this.assertAccess(memberId, me);
    return this.ds.manager.find(BodyMetric, { where: { memberId }, order: { recordedAt: 'DESC' }, take: 100 });
  }

  /** NFR-04, BR13: Quản lý; chính Hội viên; hoặc HLV đang phụ trách. Vai trò được phép ghi do @Roles quyết định */
  private async assertAccess(memberId: string, me: AuthUser) {
    const allowed = me.role === Role.MANAGER
      || (me.role === Role.MEMBER && me.id === memberId)
      || (me.role === Role.TRAINER
        && await this.ds.manager.existsBy(TrainerAssignment, { memberId, trainerId: me.id, isActive: true }));
    if (!allowed) throw new ForbiddenException('Không đủ quyền truy cập');
    if (!(await this.ds.manager.existsBy(MemberProfile, { userId: memberId }))) {
      throw new NotFoundException('Không tìm thấy hội viên');
    }
  }
}
