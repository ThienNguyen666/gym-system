import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';

/** Bảo vệ endpoint nội bộ: chỉ dịch vụ AI (giữ AI_SERVICE_KEY) mới gọi được. Dùng cùng @Public() để bỏ qua JWT. */
@Injectable()
export class ServiceKeyGuard implements CanActivate {
  constructor(private cfg: ConfigService) {}
  canActivate(ctx: ExecutionContext): boolean {
    const expected = this.cfg.get<string>('AI_SERVICE_KEY') ?? '';
    const got = ctx.switchToHttp().getRequest().headers['x-service-key'];
    if (!expected || typeof got !== 'string') throw new UnauthorizedException('Sai khóa dịch vụ');
    const a = Buffer.from(got);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException('Sai khóa dịch vụ');
    return true;
  }
}
