/**
 * تست‌های واحدِ مالیات بر ارزش افزوده: اصلاحِ کدِ حسابِ فاکتور فروش (۲۳۰۰ ← ۲۲۰۰).
 * پیش از این اصلاح، فاکتورِ فروش مالیات را به حسابِ «۲۳۰۰» می‌زد ولی
 * گزارشِ ارزش‌افزوده فقط حسابِ «۲۲۰۰» را می‌خواند و خروجیِ فروشِ آن صفر می‌ماند.
 * اجرا: npm run test:unit
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

// پایگاهِ داده‌ی فایلِ ایزوله برای این تست (پیش از import؛ DATA_DIR در سطحِ ماژول خوانده می‌شود)
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'hamyar-vat-test-'));

type StoreModule = typeof import('../../server/store.js');

describe('مالیات بر ارزش افزوده در فاکتور فروش', () => {
  let store: StoreModule;

  beforeAll(async () => {
    store = await import('../../server/store.js');
  });

  it('سطرِ مالیاتِ فاکتور فروش به حسابِ ۲۲۰۰ (نه ۲۳۰۰) زده می‌شود', async () => {
    const invoice = await store.createSalesInvoiceRecord({
      organizationId: 'org-default',
      customerName: 'مشتری آزمون ارزش افزوده',
      discount: 0,
      tax: 90_000,
      lines: [{ itemTitle: 'کالای آزمون', quantity: 2, unitPrice: 500_000 }],
    });
    expect(invoice.tax).toBe(90_000);
    const journals = await store.listJournalEntries({ organizationId: 'org-default' });
    const journal = journals.find((row) => row.id === invoice.journalId);
    expect(journal).toBeDefined();
    const taxLine = journal?.lines.find((line) => line.accountTitle === 'مالیات بر ارزش افزوده');
    expect(taxLine).toBeDefined();
    expect(taxLine?.accountCode).toBe('2200');
    expect(taxLine?.credit).toBe(90_000);
    // سند تراز است
    const debit = journal?.lines.reduce((sum, line) => sum + line.debit, 0) ?? 0;
    const credit = journal?.lines.reduce((sum, line) => sum + line.credit, 0) ?? 0;
    expect(Math.abs(debit - credit)).toBeLessThan(0.02);
  });

  it('گزارش ارزش‌افزوده مالیاتِ فروش را نشان می‌دهد و قابل‌پرداخت را می‌بندد', async () => {
    const report = await store.vatReport({});
    expect(report.outputVat).toBe(90_000);
    expect(report.inputVat).toBe(0);
    expect(report.payableVat).toBe(90_000);
    expect(report.entries).toBeGreaterThanOrEqual(1);
  });

  it('نرخِ محاسبه‌ی ارزش‌افزوده در موتور حسابداری سازگار است', async () => {
    const { vatOf } = await import('../../server/accounting-engine.js');
    // ۱٬۰۹۰٬۰۰۰ ریال شاملِ مالیات → مبلغِ مالیات ۹۰٬۰۰۰
    expect(vatOf(1_090_000)).toBe(90_000);
  });
});
