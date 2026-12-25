import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Chưa tích hợp SMTP: môi trường dev in liên kết ra log. Muốn gửi mail thật chỉ cần thay thân hàm này. */
@Injectable()
export class MailService {
  private readonly log = new Logger(MailService.name);
  constructor(private cfg: ConfigService) {}

  async sendPasswordReset(email: string, token: string) {
    if (this.cfg.get('NODE_ENV') === 'production') {
      this.log.error('Chưa cấu hình dịch vụ gửi email');
      return;
    }
    const web = this.cfg.get('WEB_URL', 'http://localhost:5173');
    this.log.log(`Đặt lại mật khẩu cho ${email}: ${web}/reset-password?token=${token}`);
  }
}
