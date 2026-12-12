/**
 * هسته‌ی منطقیِ اعلان‌های PWA — کاملاً خالص و بدون وابستگی به DOM.
 *
 * این ماژول عمداً هیچ اشاره‌ای به window، document یا Service Worker ندارد تا
 * هم در مرورگر (داخل main.ts) و هم در تست‌های واحد (vitest) به‌صورت یکسان اجرا شود.
 *
 * لایه‌بندیِ اعلان‌ها:
 *  ۱) این ماژول: منطقِ تنظیمات، فیلترِ دسته‌ها، امضا و حذفِ تکراری (dedupe).
 *  ۲) public/sw.js: نمایشِ اعلانِ سروری (push) و واکنش به کلیک.
 *  ۳) main.ts: درخواستِ مجوز، زمان‌بندِ یادآورها و رابطِ کاربریِ تنظیمات.
 */

/** سطحِ اهمیتِ اعلان (نمایشی و برای مرتب‌سازی) */
export type NotificationLevel = 'critical' | 'warning' | 'info';

/** دسته‌های اعلان؛ هر دسته به‌صورت جداگانه قابل خاموش/روشن شدن است */
export type NotificationCategory = 'checks' | 'budget' | 'inventory' | 'drafts';

/** یک مورد اعلانِ سیستمی — تولیدشده از داده‌های واقعیِ کاربر */
export interface AppNotificationItem {
  title: string;
  detail: string;
  level: NotificationLevel;
  category: NotificationCategory;
}

/** تنظیمات اعلان‌ها؛ به‌ازای هر کاربر در هر شرکت جداگانه ذخیره می‌شود */
export interface NotificationSettings {
  enabled: boolean;
  categories: Record<NotificationCategory, boolean>;
  intervalMinutes: number;
}

/** فهرست دسته‌های اعلان به‌همراه برچسب فارسی برای رابط کاربری */
export const NOTIFICATION_CATEGORIES: ReadonlyArray<{
  id: NotificationCategory;
  label: string;
  icon: string;
}> = [
  { id: 'checks', label: 'سررسید چک‌ها', icon: '✎' },
  { id: 'budget', label: 'هشدارهای بودجه', icon: '◔' },
  { id: 'inventory', label: 'موجودی کم انبار', icon: '▣' },
  { id: 'drafts', label: 'اسناد پیش‌نویس', icon: '❑' },
];

/** گزینه‌های مجازِ فاصله‌ی زمانی بررسی (به دقیقه) */
export const NOTIFICATION_INTERVALS: ReadonlyArray<number> = [15, 30, 60, 180, 360];

/** تنظیمات پیش‌فرض: روشن‌شدن همه‌ی دسته‌ها پس از granting مجوز، بررسی هر ساعت */
export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: false,
  categories: { checks: true, budget: true, inventory: true, drafts: true },
  intervalMinutes: 60,
};

/**
 * مدت‌زمانِ «دیده‌شده» به ساعت: پس از این مدت، همان اعلان در صورت وجود،
 * دوباره ارسال می‌شود (تا یادآورِ مهمِ قدیمی همیشه از یاد نرود).
 */
export const NOTIFICATION_SEEN_TTL_HOURS = 6;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** پاکسازی و اعتبارسنجیِ تنظیماتِ خوانده‌شده از ذخیره‌سازی (هر ورودی خراب → پیش‌فرض) */
export function normalizeNotificationSettings(raw: unknown): NotificationSettings {
  if (!isRecord(raw)) return structuredCloneNotificationSettings(DEFAULT_NOTIFICATION_SETTINGS);
  const source = raw as {
    enabled?: unknown;
    categories?: unknown;
    intervalMinutes?: unknown;
  };
  const categories: Record<NotificationCategory, boolean> = { checks: true, budget: true, inventory: true, drafts: true };
  if (isRecord(source.categories)) {
    for (const category of NOTIFICATION_CATEGORIES) {
      const value = (source.categories as Record<string, unknown>)[category.id];
      if (typeof value === 'boolean') categories[category.id] = value;
    }
  }
  const interval =
    typeof source.intervalMinutes === 'number' && NOTIFICATION_INTERVALS.includes(source.intervalMinutes)
      ? source.intervalMinutes
      : DEFAULT_NOTIFICATION_SETTINGS.intervalMinutes;
  return {
    enabled: typeof source.enabled === 'boolean' ? source.enabled : DEFAULT_NOTIFICATION_SETTINGS.enabled,
    categories,
    intervalMinutes: interval,
  };
}

/** نسخه‌ی مستقلِ عمیق از تنظیمات (برای جلوگیری از اشتراکِ شیء) */
export function structuredCloneNotificationSettings(settings: NotificationSettings): NotificationSettings {
  return {
    enabled: settings.enabled,
    categories: { ...settings.categories },
    intervalMinutes: settings.intervalMinutes,
  };
}

/** فیلترِ اعلان‌ها بر اساس دسته‌های فعالِ تنظیمات */
export function filterNotifications(
  items: ReadonlyArray<AppNotificationItem>,
  settings: NotificationSettings,
): AppNotificationItem[] {
  return items.filter((item) => settings.categories[item.category] === true);
}

/**
 * امضای پایدارِ یک اعلان برای حذفِ تکراری‌ها.
 * فقط دسته و عنوان (نه جزئیاتِ متغیر مثل مبلغ) — تا تغییرِ جزئیِ داده
 * باعثِ سیلِ اعلانِ تکراری نشود.
 */
export function notificationSignature(item: AppNotificationItem): string {
  return `${item.category}|${item.title}`;
}

/** ساختِ mapِ «دیده‌شده‌ها» از یک آرایه‌ی اعلان (زمانِ حال به میلی‌ثانیه) */
export function markNotificationsSeen(
  items: ReadonlyArray<AppNotificationItem>,
  seen: Record<string, number>,
  now: number,
): Record<string, number> {
  const next: Record<string, number> = { ...seen };
  for (const item of items) next[notificationSignature(item)] = now;
  return next;
}

/**
 * انتخابِ اعلان‌های تازه:
 *  - اعلانی که در بازه‌ی TTL دیده شده، دوباره ارسال نمی‌شود.
 *  - ورودی‌های قدیمی‌تر از TTL از mapِ دیده‌شده‌ها هرس می‌شوند (تا ذخیره‌سازی کوچک بماند).
 * خروجی: اعلان‌های تازه + mapِ به‌روزشده برای ذخیره.
 */
export function selectNewNotifications(
  items: ReadonlyArray<AppNotificationItem>,
  seen: Record<string, number>,
  now: number,
  ttlHours: number = NOTIFICATION_SEEN_TTL_HOURS,
): { fresh: AppNotificationItem[]; seen: Record<string, number> } {
  const ttlMs = Math.max(1, ttlHours) * 60 * 60 * 1000;
  const fresh: AppNotificationItem[] = [];
  for (const item of items) {
    const signature = notificationSignature(item);
    const seenAt = seen[signature];
    if (typeof seenAt !== 'number' || now - seenAt >= ttlMs) fresh.push(item);
  }
  const prunedSeen: Record<string, number> = {};
  for (const [signature, seenAt] of Object.entries(seen)) {
    if (now - seenAt < ttlMs) prunedSeen[signature] = seenAt;
  }
  return { fresh, seen: markNotificationsSeen(fresh, prunedSeen, now) };
}
