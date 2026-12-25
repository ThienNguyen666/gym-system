import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { DataSource, FindOptionsWhere, IsNull } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { Role, UserStatus } from '../entities/enums';
import { todayVN } from '../common/date';
import { MemberProfile } from '../entities/member-profile.entity';
import { TrainerProfile } from '../entities/trainer-profile.entity';
import { RefreshToken } from '../entities/refresh-token.entity';
import { User } from '../entities/user.entity';

@Injectable()
export class UsersService {
  constructor(private ds: DataSource, private audit: AuditService) {}

  async createManager(email: string, fullName: string, password: string, actorId: string) {
    email = email.toLowerCase();
    const passwordHash = await bcrypt.hash(password, 10);
    try {
      return await this.ds.transaction(async (m) => {
        if (await m.existsBy(User, { email })) throw new ConflictException('Email đã được sử dụng');
        const u = await m.save(User, m.create(User, { email, fullName, role: Role.MANAGER, passwordHash }));
        await this.audit.log(m, actorId, 'user.create_manager', { type: 'user', id: u.id }, { email });
        return this.safe(u);
      });
    } catch (e: any) {
      if ((e?.code ?? e?.driverError?.code) === '23505') throw new ConflictException('Email đã được sử dụng');
      throw e;
    }
  }

  async list(role?: Role, status?: UserStatus) {
    const where: FindOptionsWhere<User> = {};
    if (role) where.role = role;
    if (status) where.status = status;
    const rows = await this.ds.manager.find(User, { where, order: { createdAt: 'DESC' } });
    return rows.map((u) => this.safe(u));
  }

  async setStatus(id: string, status: UserStatus, actorId: string) {
    if (id === actorId) throw new BadRequestException('Không thể tự khóa tài khoản của mình');
    return this.ds.transaction(async (m) => {
      const u = await m.findOneBy(User, { id });
      if (!u) throw new NotFoundException();
      u.status = status;
      await m.save(User, u);
      // UC-24 (Alt 1): khóa tài khoản thì chấm dứt luôn các phiên làm việc
      if (status === UserStatus.DISABLED) {
        await m.update(RefreshToken, { userId: id, revokedAt: IsNull() }, { revokedAt: new Date() });
      }
      await this.audit.log(m, actorId, 'user.set_status', { type: 'user', id }, { status });
      return this.safe(u);
    });
  }

  /** FR-01: gán vai trò. Chặn khi tài khoản còn lượt đặt hoặc lớp phụ trách chưa diễn ra */
  setRole(id: string, role: Role, actorId: string) {
    if (id === actorId) throw new BadRequestException('Không thể tự đổi vai trò của mình');
    return this.ds.transaction(async (m) => {
      const u = await m.findOne(User, { where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!u) throw new NotFoundException('Không tìm thấy tài khoản');
      const from = u.role;
      if (from === role) return this.safe(u);
      const [{ busy }] = await m.query(
        `SELECT EXISTS (SELECT 1 FROM "Bookings" WHERE member_id = $1 AND status = 'confirmed')
             OR EXISTS (SELECT 1 FROM "GymClasses" WHERE trainer_id = $1 AND status = 'scheduled') AS busy`, [id]);
      if (busy) throw new ConflictException('Tài khoản còn lượt đặt hoặc lớp phụ trách chưa xong');

      if (role === Role.MEMBER && !(await m.existsBy(MemberProfile, { userId: id }))) {
        await m.insert(MemberProfile, { userId: id, joinDate: todayVN() });
      }
      if (role === Role.TRAINER && !(await m.existsBy(TrainerProfile, { userId: id }))) {
        await m.insert(TrainerProfile, { userId: id });
      }
      u.role = role;
      await m.save(User, u);
      await this.audit.log(m, actorId, 'user.set_role', { type: 'user', id }, { from, to: role });
      return this.safe(u);
    });
  }

  private safe({ passwordHash, ...rest }: User) { return rest; }
}