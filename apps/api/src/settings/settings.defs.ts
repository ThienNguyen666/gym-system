export const SETTING_DEFS = {
  cancel_cutoff_minutes:   { def: 120, min: 0, max: 10080, int: true,  label: 'Hạn hủy: số phút trước giờ học (BR4)' },
  checkin_open_before_min: { def: 30,  min: 0, max: 1440,  int: true,  label: 'Mở check-in trước giờ học (phút, BR6)' },
  checkin_close_after_min: { def: 15,  min: 0, max: 1440,  int: true,  label: 'Đóng check-in sau giờ bắt đầu (phút, BR6)' },
  risk_threshold:          { def: 0.6, min: 0, max: 1,     int: false, label: 'Ngưỡng rủi ro no-show τ (BR12, BR16)' },
  reminder_hours_before:   { def: 24,  min: 1, max: 168,   int: true,  label: 'Nhắc lớp trước giờ học N giờ (BR16)' },
} as const;

export type SettingKey = keyof typeof SETTING_DEFS;