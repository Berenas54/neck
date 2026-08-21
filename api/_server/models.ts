/**
 * Prisma 7 генерирует типы моделей с суффиксом Model (UserModel, MasterModel...).
 * Здесь собраны короткие алиасы, чтобы серверный код читался проще.
 */
export type {
  AppointmentModel as Appointment,
  AppointmentServiceModel as AppointmentService,
  BreakModel as Break,
  CategoryModel as Category,
  MasterModel as Master,
  MasterServiceModel as MasterService,
  NotificationLogModel as NotificationLog,
  SalonSettingsModel as SalonSettings,
  ServiceModel as Service,
  UserModel as User,
  WorkDayModel as WorkDay,
  WorkTemplateModel as WorkTemplate,
} from '../../src/generated/prisma/models'
