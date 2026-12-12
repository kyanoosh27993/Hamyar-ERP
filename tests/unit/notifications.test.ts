/**
 * تست‌های واحدِ هسته‌ی اعلان‌های PWA.
 * منطقِ تنظیمات، فیلترِ دسته‌ها، امضا و حذفِ تکراری (dedupe) — بدونِ DOM.
 * اجرا: npm run test:unit
 */
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_NOTIFICATION_SETTINGS,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_INTERVALS,
  NOTIFICATION_SEEN_TTL_HOURS,
  filterNotifications,
  markNotificationsSeen,
  normalizeNotificationSettings,
  notificationSignature,
  selectNewNotifications,
  structuredCloneNotificationSettings,
} from '../../src/notifications-core';
import type { AppNotificationItem, NotificationSettings } from '../../src/notifications-core';

const item = (over: Partial<AppNotificationItem> = {}): AppNotificationItem => ({
  title: 'سررسید چک ۱۰۲',
  detail: 'دریافتی · بانک ملی · ۵۰۰۰۰۰۰ ریال · ۱۴۰۵/۱۰/۰۱',
  level: 'warning',
  category: 'checks',
  ...over,
});

const HOUR_MS = 60 * 60 * 1000;

describe('تنظیماتِ اعلان‌ها', () => {
  it('ورودیِ تهی یا خراب به تنظیماتِ پیش‌فرض برمی‌گردد', () => {
    expect(normalizeNotificationSettings(null)).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(normalizeNotificationSettings(undefined)).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(normalizeNotificationSettings('garbage')).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(normalizeNotificationSettings(42)).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
  });

  it('فیلدهای معتبر حفظ و فیلدهای نامعتبر با پیش‌فرض جایگزین می‌شوند', () => {
    const raw = {
      enabled: true,
      categories: { checks: false, budget: 'بله' },
      intervalMinutes: 9999,
    };
    const settings = normalizeNotificationSettings(raw);
    expect(settings.enabled).toBe(true);
    expect(settings.categories.checks).toBe(false);
    expect(settings.categories.budget).toBe(true); // مقدار نامعتبر → پیش‌فرض
    expect(settings.categories.inventory).toBe(true);
    expect(settings.categories.drafts).toBe(true);
    expect(NOTIFICATION_INTERVALS).toContain(settings.intervalMinutes);
    expect(settings.intervalMinutes).toBe(DEFAULT_NOTIFICATION_SETTINGS.intervalMinutes);
  });

  it('کپیِ مستقل از تنظیمات می‌سازد (تغییرِ کپی، اصل را خراب نمی‌کند)', () => {
    const settings: NotificationSettings = structuredCloneNotificationSettings(DEFAULT_NOTIFICATION_SETTINGS);
    settings.categories.checks = false;
    settings.enabled = true;
    expect(DEFAULT_NOTIFICATION_SETTINGS.categories.checks).toBe(true);
    expect(DEFAULT_NOTIFICATION_SETTINGS.enabled).toBe(false);
  });
});

describe('فیلترِ دسته‌ها', () => {
  const settings: NotificationSettings = {
    enabled: true,
    categories: { checks: true, budget: false, inventory: true, drafts: false },
    intervalMinutes: 60,
  };

  it('فقط دسته‌های فعال باقی می‌مانند', () => {
    const items = [
      item({ category: 'checks', title: 'الف' }),
      item({ category: 'budget', title: 'ب' }),
      item({ category: 'inventory', title: 'ج' }),
      item({ category: 'drafts', title: 'د' }),
    ];
    expect(filterNotifications(items, settings).map((entry) => entry.title)).toEqual(['الف', 'ج']);
  });

  it('دسته‌های فهرست‌شده با برچسب فارسی کامل است', () => {
    expect(NOTIFICATION_CATEGORIES.map((category) => category.id).sort()).toEqual(['budget', 'checks', 'drafts', 'inventory']);
    expect(NOTIFICATION_CATEGORIES.every((category) => category.label.length > 0)).toBe(true);
  });
});

describe('امضا و حذفِ تکراری', () => {
  it('امضای پایدار است و برای عنوانِ متفاوت فرق می‌کند', () => {
    expect(notificationSignature(item())).toBe('checks|سررسید چک ۱۰۲');
    expect(notificationSignature(item({ title: 'موجودی کم: کاغذ A4', category: 'inventory' })))
      .toBe('inventory|موجودی کم: کاغذ A4');
    expect(notificationSignature(item({ detail: 'مبلغ عوض شد' }))).toBe(notificationSignature(item()));
  });

  it('اجرای نخست همه را «تازه» برمی‌گرداند و دیده‌شده ثبت می‌شود', () => {
    const now = Date.now();
    const items = [item({ title: 'الف' }), item({ title: 'ب', category: 'budget' })];
    const result = selectNewNotifications(items, {}, now);
    expect(result.fresh.map((entry) => entry.title)).toEqual(['الف', 'ب']);
    expect(Object.keys(result.seen)).toHaveLength(2);
    expect(result.seen[notificationSignature(items[0])]).toBe(now);
  });

  it('markNotificationsSeen امضاهای اعلان‌ها را با زمانِ جاری ثبت می‌کند', () => {
    const now = Date.now();
    const items = [item({ title: 'الف' })];
    const seen = markNotificationsSeen(items, {}, now);
    expect(seen[notificationSignature(items[0])]).toBe(now);
  });

  it('اجرای دوم (در بازه‌ی TTL) چیزی تازه ندارد', () => {
    const now = Date.now();
    const items = [item()];
    const first = selectNewNotifications(items, {}, now);
    const second = selectNewNotifications(items, first.seen, now + 1000);
    expect(second.fresh).toHaveLength(0);
  });

  it('پس از پایانِ TTL همان اعلان دوباره تازه می‌شود', () => {
    const now = Date.now();
    const items = [item()];
    const first = selectNewNotifications(items, {}, now);
    const afterTtl = selectNewNotifications(items, first.seen, now + (NOTIFICATION_SEEN_TTL_HOURS * HOUR_MS) + 1);
    expect(afterTtl.fresh).toHaveLength(1);
  });

  it('ورودی‌های قدیمی از mapِ دیده‌شده‌ها هرس می‌شوند', () => {
    const now = Date.now();
    const staleSignature = 'checks|قدیمی';
    const seen = { [staleSignature]: now - (NOTIFICATION_SEEN_TTL_HOURS * HOUR_MS) - 5000 };
    const result = selectNewNotifications([item()], seen, now);
    expect(staleSignature in result.seen).toBe(false);
    expect(result.fresh).toHaveLength(1);
  });

  it('زمانِ نامعتبر در map نادیده گرفته نمی‌شود اما امضای تازه بر آن می‌چربد', () => {
    const now = Date.now();
    const seen = { 'checks|سررسید چک ۱۰۲': now }; // دیده‌شده در همین لحظه
    const result = selectNewNotifications([item()], seen, now);
    expect(result.fresh).toHaveLength(0);
    expect(result.seen['checks|سررسید چک ۱۰۲']).toBe(now);
  });
});
