/**
 * سناریوهای نسخه‌ی ۱.۳.۰ — قابلیت‌هایی که در نسخه‌های قبل وجود نداشتند:
 *  ۱) تعریف پرسنل جدید و ویرایش آن (POST/PATCH /api/hr/employees)
 *  ۲) ویرایش سرفصل حسابداری (PATCH /api/accounting/accounts/:code)
 *  ۳) ویرایش کاربر (نام نمایشی/نقش) و بازنشانی گذرواژه توسط مدیر (PATCH /api/identity/users/:id)
 *  ۴) سیاستِ یکپارچگی (v1.4.0): بسته‌شدنِ ساختِ مستقلِ کاربر و تغییرِ نقش از مسیرِ هویت
 *  ۵) پرچمِ تغییرِ اجباری گذرواژه در نخستین ورود (mustChangePassword)
 *  ۶) دکمه‌های تازه‌ی رابط کاربری (پرسنل جدید / کاربر جدید / ثبت کارکرد)
 */
import { boot, wait, goModule, createChecker } from './harness.mjs';
const { check, state } = createChecker();

const stamp = String(Date.now()).slice(-6);
const API = 'http://localhost:8080';

/** ورود مستقیم به API برای گرفتن توکن */
async function apiLogin(username, password) {
  const response = await fetch(`${API}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await response.json().catch(() => ({}));
  return { response, body };
}
const authed = (token) => (input, init = {}) => fetch(`${API}${input}`, {
  ...init,
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
});

// ------------------------------------------------------- ۱) پرچمِ تغییرِ اجباری گذرواژه
{
  const { response, body } = await apiLogin('admin', 'admin123');
  check('ورودِ مدیر با گذرواژه‌ی پیش‌فرض موفق است', response.status === 200);
  check('پرچمِ mustChangePassword برای گذرواژه‌ی پیش‌فرض برقرار است', body?.user?.mustChangePassword === true, `mustChangePassword=${body?.user?.mustChangePassword}`);
}

// ------------------------------------------------------- ۲) تعریف پرسنل جدید
{
  const { body } = await apiLogin('admin', 'admin123');
  const call = authed(body.token);
  const personnelCode = `9${stamp}`;
  const created = await call('/api/hr/employees', { method: 'POST', body: JSON.stringify({ personnelCode, fullName: `کارمند آزمون ${stamp}`, department: 'آزمون', jobTitle: 'کارشناس', baseSalary: 95000000, isActive: true }) });
  const createdBody = await created.json().catch(() => ({}));
  check('تعریف پرسنل جدید با POST /api/hr/employees انجام می‌شود', created.status === 201 && Boolean(createdBody?.id), `status=${created.status}`);
  const edited = await call(`/api/hr/employees/${createdBody?.id}`, { method: 'PATCH', body: JSON.stringify({ fullName: `کارمند ویرایش‌شده ${stamp}`, baseSalary: 98000000 }) });
  const editedBody = await edited.json().catch(() => ({}));
  check('ویرایش پرسنل با PATCH انجام می‌شود', edited.status === 200 && /ویرایش‌شده/.test(editedBody?.fullName ?? '') && editedBody?.baseSalary === 98000000, `status=${edited.status}`);
  const conflict = await call('/api/hr/employees', { method: 'POST', body: JSON.stringify({ personnelCode, fullName: 'تکراری', baseSalary: 1 }) });
  check('کد پرسنلی تکراری پذیرفته نمی‌شود', conflict.status === 400, `status=${conflict.status}`);
  const list = await call('/api/hr/employees');
  const listBody = await list.json().catch(() => ({ data: [] }));
  check('پرسنلِ تازه در فهرست سرور دیده می‌شود', (listBody?.data ?? []).some((row) => row.personnelCode === personnelCode), `count=${listBody?.data?.length}`);
  // پاکسازی
  await call(`/api/hr/employees/${createdBody?.id}`, { method: 'DELETE' });
}

// ------------------------------------------------------- ۳) ویرایش سرفصل حسابداری
{
  const { body } = await apiLogin('admin', 'admin123');
  const call = authed(body.token);
  const made = await call('/api/accounting/accounts', { method: 'POST', body: JSON.stringify({ code: `99${stamp.slice(0, 4)}`, title: 'حساب آزمون v13' }) });
  const madeBody = await made.json().catch(() => ({}));
  check('ساخت حساب جدید انجام می‌شود', made.status === 201 && Boolean(madeBody?.code), `status=${made.status}`);
  const edited = await call(`/api/accounting/accounts/${madeBody?.code}`, { method: 'PATCH', body: JSON.stringify({ title: 'حساب آزمون ویرایش‌شده' }) });
  const editedBody = await edited.json().catch(() => ({}));
  check('ویرایش عنوان حساب با PATCH انجام می‌شود', edited.status === 200 && editedBody?.title === 'حساب آزمون ویرایش‌شده', `status=${edited.status}`);
  const list = await call('/api/accounting/accounts');
  const listBody = await list.json().catch(() => ({ data: [] }));
  check('سرفصل‌های پایه در حالت فایلی آماده هستند', (listBody?.data ?? []).length >= 10, `count=${listBody?.data?.length}`);
  await call(`/api/accounting/accounts/${madeBody?.code}`, { method: 'DELETE' });
}

// ------------------------------------------------------- ۴) کاربران: سیاستِ یکپارچگی — ساختِ مستقل بسته است، تغییرِ نقش فقط از حکم
{
  const { body } = await apiLogin('admin', 'admin123');
  const call = authed(body.token);
  const forbidden = await call('/api/identity/users', { method: 'POST', body: JSON.stringify({ username: `test${stamp}`, displayName: 'کاربر آزمون', role: 'accountant', password: 'test12345' }) });
  const forbiddenBody = await forbidden.json().catch(() => ({}));
  check('ساختِ مستقلِ کاربر از مسیر هویت پذیرفته نمی‌شود (403)', forbidden.status === 403 && /صدورِ حکم/.test(forbiddenBody?.error ?? ''), `status=${forbidden.status}, error=${forbiddenBody?.error ?? ''}`);
  const usersList = await call('/api/identity/users');
  const usersBody = await usersList.json().catch(() => ({ data: [] }));
  const someUser = (usersBody?.data ?? []).find((row) => row.username !== 'admin');
  if (someUser) {
    const roleChange = await call(`/api/identity/users/${someUser.id}`, { method: 'PATCH', body: JSON.stringify({ role: 'sales' }) });
    check('تغییرِ نقش از مسیر هویت پذیرفته نمی‌شود (400)', roleChange.status === 400, `status=${roleChange.status}`);
    const renamed = await call(`/api/identity/users/${someUser.id}`, { method: 'PATCH', body: JSON.stringify({ displayName: 'کاربر آزمونِ نام' }) });
    check('ویرایشِ نامِ نمایشیِ کاربر از مسیر هویت انجام می‌شود', renamed.status === 200, `status=${renamed.status}`);
    const weak = await call(`/api/identity/users/${someUser.id}`, { method: 'PATCH', body: JSON.stringify({ password: 'short' }) });
    check('گذرواژه‌ی ضعیف پذیرفته نمی‌شود', weak.status === 400, `status=${weak.status}`);
  } else {
    check('کاربری غیر از admin برای آزمونِ ویرایش پیدا شد', false, 'no user');
  }
}

// ------------------------------------------------------- ۵) رابط کاربری: سیاستِ یکپارچگی در دکمه‌ها
{
  const { doc, window } = await boot();
  await wait(1500);
  await goModule(doc, window, 'hr');
  await wait(500);
  check('دکمه‌ی «پرسنل جدید» در صفحه‌ی منابع انسانی هست', Boolean(doc.querySelector('#new-employee')));
  check('دکمه‌ی «صدور حکم» در منابع انسانی هست', Boolean(doc.querySelector('#new-decree')));
  check('دکمه‌ی «ثبت کارکرد و حقوق» در منابع انسانی هست', Boolean(doc.querySelector('#new-payroll')));
  doc.querySelector('#new-employee')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(400);
  check('فرمِ تعریف پرسنل جدید باز می‌شود', Boolean(doc.querySelector('#employee-form [name="personnelCode"]')));
  doc.querySelector('[data-close="employee-modal"]')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(300);
  doc.querySelector('#new-decree')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(400);
  check('فرمِ صدور حکم با انتخابِ پرسنل و گروهِ دسترسی باز می‌شود', Boolean(doc.querySelector('#decree-form [name="employeeId"]')) && Boolean(doc.querySelector('#decree-form [name="role"]')), `decree-form=${Boolean(doc.querySelector('#decree-form'))}`);
  doc.querySelector('[data-close="decree-modal"]')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  await wait(300);
  await goModule(doc, window, 'identity');
  await wait(500);
  check('دکمه‌ی «کاربر جدید» از صفحه‌ی هویت حذف شده است', !doc.querySelector('#new-user'));
  const editUserButton = doc.querySelector('[data-edit-user]');
  if (editUserButton) {
    editUserButton.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await wait(400);
    check('فرمِ ویرایشِ کاربر دیگر فیلدِ نقش ندارد (نقش فقط از حکم)', Boolean(doc.querySelector('#user-form [name="displayName"]')) && !doc.querySelector('#user-form [name="role"]'), `role-field=${Boolean(doc.querySelector('#user-form [name="role"]'))}`);
    doc.querySelector('[data-close="user-modal"]')?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    await wait(300);
  } else {
    check('دکمه‌ی ویرایشِ کاربر در فهرست هست', false, 'no edit button');
  }
  check('دکمه‌ی «حذف دسترسی» در فهرستِ کاربران هست', Boolean(doc.querySelector('[data-delete-user]')));
}

// ------------------------------------------------------- ۶) پنجره‌ی اجباری تغییر گذرواژه در UI
{
  const { doc, window } = await boot({ resolveForcedPassword: false });
  await wait(2000);
  check('پنجره‌ی تغییرِ اجباری گذرواژه در نخستین ورود نمایش داده می‌شود', Boolean(doc.querySelector('#forced-password-modal')));
  const form = doc.querySelector('#forced-password-form');
  if (form) {
    for (const [name, value] of [['currentPassword', 'admin123'], ['newPassword', 'newAdmin77'], ['confirmPassword', 'newAdmin77']]) {
      const field = form.querySelector(`[name="${name}"]`);
      if (field) field.value = value;
    }
  }
  // توجه: گذرواژه‌ی مدیر را عوض نمی‌کنیم تا تست‌های دیگر با admin123 کار کنند — فقط اعتبارسنجیِ تکرار را می‌آزماییم
  const confirmField = form?.querySelector('[name="confirmPassword"]');
  if (confirmField) confirmField.value = 'mismatch99';
  form?.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  await wait(600);
  const errorText = doc.querySelector('#forced-password-error')?.textContent ?? '';
  check('خطای تکرارِ ناهمسانِ گذرواژه نمایش داده می‌شود', /یکسان نیست/.test(errorText), errorText.trim());
  // بستنِ پنجره برای ادامه‌ی سناریوها (پاکسازی)
  doc.querySelector('#forced-password-modal')?.remove();
}

console.log(`\nنتایج v1.3.0: ${state.failures} مورد ناموفق`);
process.exit(state.failures ? 1 : 0);
