/**
 * تست‌های واحدِ داشبوردِ مدیریتیِ شخصی‌سازی‌شونده.
 * چیدمانِ شاخص‌ها به‌ازای هر کاربر در هر شرکت ذخیره، ویرایش و بازنشانی می‌شود.
 * اجرا: npm run test:unit
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

// پایگاهِ داده‌ی فایلِ ایزوله برای این تست (DATA_DIR در سطحِ ماژول خوانده می‌شود)
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'hamyar-dashboard-test-'));

type StoreModule = typeof import('../../server/store.js');

describe('چیدمانِ شخصیِ داشبورد', () => {
  let store: StoreModule;

  beforeAll(async () => {
    store = await import('../../server/store.js');
  });

  it('کاربرِ بدونِ چیدمانِ ذخیره‌شده پیش‌فرض دارد (undefined)', async () => {
    const saved = await store.getDashboardLayout('org-default', 'user-a');
    expect(saved).toBeUndefined();
  });

  it('چیدمان برای هر کاربر جداگانه ذخیره می‌شود', async () => {
    const record = await store.saveDashboardLayout('org-default', 'user-a', ['cash', 'revenue', 'profit'], 'admin');
    expect(record.widgets).toEqual(['cash', 'revenue', 'profit']);
    expect(record.organizationId).toBe('org-default');
    expect(record.userId).toBe('user-a');

    const second = await store.saveDashboardLayout('org-default', 'user-b', ['payables'], 'admin');
    expect(second.widgets).toEqual(['payables']);

    const first = await store.getDashboardLayout('org-default', 'user-a');
    expect(first?.widgets).toEqual(['cash', 'revenue', 'profit']);
  });

  it('ذخیره‌ی دوباره، چیدمان قبلی همان کاربر را به‌روز می‌کند (نه افزودن رکورد تازه)', async () => {
    await store.saveDashboardLayout('org-default', 'user-a', ['profit', 'cash'], 'admin');
    const updated = await store.getDashboardLayout('org-default', 'user-a');
    expect(updated?.widgets).toEqual(['profit', 'cash']);
    // هر دو کاربر همچنان چیدمانِ مستقل دارند
    expect((await store.getDashboardLayout('org-default', 'user-b'))?.widgets).toEqual(['payables']);
  });

  it('چیدمانِ شرکت‌ها از هم تفکیک می‌شود', async () => {
    await store.saveDashboardLayout('org-second', 'user-a', ['receivables'], 'admin');
    expect((await store.getDashboardLayout('org-default', 'user-a'))?.widgets).toEqual(['profit', 'cash']);
    expect((await store.getDashboardLayout('org-second', 'user-a'))?.widgets).toEqual(['receivables']);
  });

  it('بازنشانی، رکورد کاربر را حذف می‌کند', async () => {
    const removed = await store.resetDashboardLayout('org-second', 'user-a');
    expect(removed).toBe(true);
    expect(await store.getDashboardLayout('org-second', 'user-a')).toBeUndefined();
    // بازنشانیِ دوباره چیزی حذف نمی‌کند ولی خطا هم نمی‌دهد
    expect(await store.resetDashboardLayout('org-second', 'user-a')).toBe(false);
  });

  it('ورودی‌های ناخالص در ذخیره‌سازی پاک‌سازی می‌شوند', async () => {
    const record = await store.saveDashboardLayout('org-default', 'user-c', ['  cash ', '', 'revenue'], 'admin');
    expect(record.widgets).toEqual(['cash', 'revenue']);
  });
});
