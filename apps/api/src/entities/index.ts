import { AuditLog } from './audit-log.entity';
import { BodyMetric } from './body-metric.entity';
import { TrainerAssignment } from './trainer-assignment.entity';
import { NutritionNote, TrainingPlan } from './training-content.entity';
import { Booking } from './booking.entity';
import { ChatMessage } from './chat-message.entity';
import { CheckIn } from './check-in.entity';
import { GymClass } from './gym-class.entity';
import { MemberPackage } from './member-package.entity';
import { MemberFeature } from './member-feature.entity';
import { MemberProfile } from './member-profile.entity';
import { NoShowPrediction } from './no-show-prediction.entity';
import { Notification } from './notification.entity';
import { Package } from './package.entity';
import { Payment } from './payment.entity';
import { RefreshToken } from './refresh-token.entity';
import { Setting } from './setting.entity';
import { TrainerAvailability } from './trainer-availability.entity';
import { TrainerProfile } from './trainer-profile.entity';
import { User } from './user.entity';
import { WaitlistEntry } from './waitlist-entry.entity';

// Thêm entity mới thì nhớ thêm vào đây
export const ALL_ENTITIES = [
  User, RefreshToken, MemberProfile, TrainerProfile, Package, MemberPackage,
  GymClass, Booking, ChatMessage, WaitlistEntry, CheckIn, Payment, TrainerAvailability,
  Setting, AuditLog, Notification, NoShowPrediction, MemberFeature,
  TrainerAssignment, TrainingPlan, NutritionNote, BodyMetric,
];