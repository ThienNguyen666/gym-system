import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { DataSource, FindOptionsWhere, IsNull } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import { Role, UserStatus } from '../entities/enums';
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

  private safe({ passwordHash, ...rest }: User) { return rest; }
}