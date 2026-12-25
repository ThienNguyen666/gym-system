import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { Public } from '../common/decorators';
import { Package } from '../entities/package.entity';

// Thông tin tĩnh của cơ sở (dữ liệu mẫu, sửa tại đây)
const GYM_INFO = {
  name: 'PaceWell Gym',
  description: 'Phòng tập với lớp nhóm Yoga, HIIT, Strength và huấn luyện viên đồng hành.',
  address: '268 Lý Thường Kiệt, Quận 10, TP. Hồ Chí Minh',
  openingHours: '06:00 - 22:00 hằng ngày',
  promotions: [] as string[],
};

/** FR-36 (UC-28): Khách xem không cần tài khoản */
@ApiTags('Public') @Public()
@Controller('public')
export class PublicController {
  constructor(private ds: DataSource) {}

  @Get('info') info() { return GYM_INFO; }

  @Get('packages') packages() {
    return this.ds.manager.find(Package, { where: { isActive: true }, order: { price: 'ASC' } });
  }
}
