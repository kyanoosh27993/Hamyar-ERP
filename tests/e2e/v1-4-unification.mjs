/**
 * سناریوهای نسخه‌ی ۱.۴.۰ — یکپارچگیِ سازمانی:
 *  ۱) صدور حکم برای پرسنل؛ تعیینِ گروهِ دسترسیِ کاربری فقط از طریقِ حکم
 *  ۲) ساختِ حسابِ کاربری از مسیرِ حکم + پرچمِ تغییرِ اجباریِ گذرواژه در نخستین ورود
 *  ۳) بسته‌بودنِ مسیرهای مستقلِ ساختِ کاربر و تغییرِ نقش در هویت و دسترسی
 *  ۴) تغییرِ گروهِ دسترسی از طریقِ ویرایشِ حکم
 *  ۵) خالی‌شدنِ گروهِ دسترسی در حکم = لغوِ دسترسی؛ پرسنل در منابع انسانی می‌ماند
 *  ۶) صدورِ دوبارهِ دسترسیِ متفاوت در همان حکم
 *  ۷) حذفِ کاربر از سمتِ هویت = پرسنل می‌ماند و حکمش خالی می‌شود
 *  ۸) پیوندِ تکراریِ کاربرِ دارایِ حکم رد می‌شود؛ لغوِ دسترسی از سمتِ حکم
 *  ۹) حذفِ حکم؛ پرسنل می‌ماند
 * (کاربرانِ پایه‌ی seed مثل hesabdari عمداً دست‌نخورده می‌مانند؛ تستِ session به آن‌ها وابسته است)
 */
import { createChecker } from './harness.mjs';

const { check, state } = createChecker();
const stamp = String(Date.now()).slice(-6);
const API = 'http://localhost:8080';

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
const bodyOf = async (response) => response.json().catch(() => ({}));

const admin = await apiLogin('admin', 'admin123');
const call = authed(admin.body?.token);

// ------------------------------------------------------- ۱) پرسنل + حکمِ بدونِ اکانت
const employeeCode = `14${stamp}`;
const employee = await call('/api/hr/employees', { method: 'POST', body: JSON.stringify({ personnelCode: employeeCode, fullName: `پرسنل یکپارچگی ${stamp}`, department: 'آزمونِ یکپارچگی', jobTitle: 'کارشناس', baseSalary: 90000000, isActive: true }) });
const employeeBody = await bodyOf(employee);
check('تعریفِ پرسنل برای سناریوی حکم انجام می‌شود', employee.status === 201 && Boolean(employeeBody?.id), `status=${employee.status}`);
const employeeId = employeeBody?.id;

const decreeNoAccess = await call('/api/hr/decree', { method: 'POST', body: JSON.stringify({ employeeId, decreeNumber: `HR14-${stamp}-A`, contractType: 'دائمی', issuedAt: '۱۴۰۵/۰۱/۱۰', startsOn: '۱۴۰۵/۰۱/۱۵', jobTitle: 'کارشناس', department: 'آزمونِ یکپارچگی', baseSalary: 90000000, role: '' }) });
const decreeABody = await bodyOf(decreeNoAccess);
check('صدورِ حکمِ بدونِ گروهِ دسترسی انجام می‌شود و حسابِ کاربری نمی‌سازد', decreeNoAccess.status === 201 && Boolean(decreeABody?.id) && !decreeABody?.userId && !decreeABody?.username && !decreeABody?.role, `status=${decreeNoAccess.status}`);
const decreeAId = decreeABody?.id;

const duplicate = await call('/api/hr/decree', { method: 'POST', body: JSON.stringify({ employeeId, decreeNumber: `HR14-${stamp}-A`, role: '' }) });
check('شماره‌ی حکمِ تکراری پذیرفته نمی‌شود', duplicate.status === 400, `status=${duplicate.status}`);

// ------------------------------------------------------- ۲) تعیینِ گروهِ دسترسی در همان حکم → ساختِ حساب
const grant = await call(`/api/hr/decree/${decreeAId}`, { method: 'PATCH', body: JSON.stringify({ role: 'accountant', username: `decree${stamp}`, password: 'decree12345' }) });
const grantBody = await bodyOf(grant);
check('تعیینِ گروهِ دسترسی در حکم حسابِ کاربری می‌سازد', grant.status === 200 && Boolean(grantBody?.userId) && grantBody?.username === `decree${stamp}` && grantBody?.role === 'accountant', `status=${grant.status}, username=${grantBody?.username ?? ''}, role=${grantBody?.role ?? ''}`);
const decreeUserId = grantBody?.userId;

const usersAfterGrant = await bodyOf(await call('/api/identity/users'));
check('کاربرِ ساخته‌شده از حکم در فهرستِ کاربران با نقشِ درست هست', (usersAfterGrant?.data ?? []).some((row) => row.username === `decree${stamp}` && row.role === 'accountant'), 'found in users');

const firstLogin = await apiLogin(`decree${stamp}`, 'decree12345');
check('ورودِ نخستِ کاربرِ ساخته‌شده از حکم با گذرواژه‌ی اولیه موفق است', firstLogin.response.status === 200, `status=${firstLogin.response.status}`);
check('کاربرِ ساخته‌شده از حکم در نخستین ورود باید گذرواژه را عوض کند', firstLogin.body?.user?.mustChangePassword === true, `mustChangePassword=${firstLogin.body?.user?.mustChangePassword}`);

// ------------------------------------------------------- ۳) مسیرهای مستقلِ هویت بسته‌اند
const forbiddenCreate = await call('/api/identity/users', { method: 'POST', body: JSON.stringify({ username: 'x', displayName: 'x', role: 'viewer', password: 'viewer123' }) });
check('ساختِ کاربر از مسیرِ مستقل ممنوع است (403)', forbiddenCreate.status === 403, `status=${forbiddenCreate.status}`);
const forbiddenRole = await call(`/api/identity/users/${decreeUserId}`, { method: 'PATCH', body: JSON.stringify({ role: 'sales' }) });
check('تغییرِ نقش از مسیرِ هویت ممنوع است (400)', forbiddenRole.status === 400, `status=${forbiddenRole.status}`);

// ------------------------------------------------------- ۴) تغییرِ گروهِ دسترسی از طریقِ حکم
const roleChange = await call(`/api/hr/decree/${decreeAId}`, { method: 'PATCH', body: JSON.stringify({ role: 'sales' }) });
const roleChangeBody = await bodyOf(roleChange);
check('تغییرِ گروهِ دسترسی از طریقِ حکم انجام می‌شود', roleChange.status === 200 && roleChangeBody?.role === 'sales', `status=${roleChange.status}, role=${roleChangeBody?.role ?? ''}`);
const usersAfterRoleChange = await bodyOf(await call('/api/identity/users'));
check('نقشِ کاربر در فهرستِ کاربران هم عوض شده است', (usersAfterRoleChange?.data ?? []).find((row) => row.username === `decree${stamp}`)?.role === 'sales', 'role updated');

// ------------------------------------------------------- ۵) خالی‌کردنِ گروهِ دسترسی در حکم = لغوِ دسترسی، پرسنل می‌ماند
const clear = await call(`/api/hr/decree/${decreeAId}`, { method: 'PATCH', body: JSON.stringify({ role: '' }) });
const clearBody = await bodyOf(clear);
check('خالی‌کردنِ گروهِ دسترسی در حکم فیلدهای دسترسی را خالی می‌کند', clear.status === 200 && !clearBody?.userId && !clearBody?.username && !clearBody?.role, `status=${clear.status}`);
const usersAfterClear = await bodyOf(await call('/api/identity/users'));
check('حسابِ کاربریِ لغوشده از فهرستِ کاربران حذف شده است', !(usersAfterClear?.data ?? []).some((row) => row.username === `decree${stamp}`), 'user removed');
const employeesAfterClear = await bodyOf(await call('/api/hr/employees'));
check('پرسنل پس از لغوِ دسترسی همچنان در منابع انسانی هست', (employeesAfterClear?.data ?? []).some((row) => row.id === employeeId), 'employee kept');

// ------------------------------------------------------- ۶) صدورِ دوبارهِ دسترسیِ متفاوت در همان حکم
const regrant = await call(`/api/hr/decree/${decreeAId}`, { method: 'PATCH', body: JSON.stringify({ role: 'warehouse', username: `decree${stamp}`, password: 'regrant123' }) });
const regrantBody = await bodyOf(regrant);
check('در همان حکم می‌توان گروهِ دسترسیِ متفاوتِ تازه داد', regrant.status === 200 && regrantBody?.role === 'warehouse' && Boolean(regrantBody?.userId), `status=${regrant.status}, role=${regrantBody?.role ?? ''}`);
const secondUserId = regrantBody?.userId;

// ------------------------------------------------------- ۷) حذفِ کاربر از سمتِ هویت → پرسنل می‌ماند، حکم خالی می‌شود
const userDelete = await call(`/api/identity/users/${secondUserId}`, { method: 'DELETE' });
const userDeleteBody = await bodyOf(userDelete);
check('حذفِ کاربر از مسیرِ هویت انجام می‌شود و حکمِ متصلش خالی می‌شود', userDelete.status === 200 && (userDeleteBody?.clearedDecrees ?? []).includes(`HR14-${stamp}-A`), `status=${userDelete.status}, cleared=${JSON.stringify(userDeleteBody?.clearedDecrees ?? [])}`);
const employeesAfterDelete = await bodyOf(await call('/api/hr/employees'));
check('پس از حذفِ کاربر، پرسنل همچنان در منابع انسانی هست', (employeesAfterDelete?.data ?? []).some((row) => row.id === employeeId), 'employee kept');
const decreeAfterDelete = (await bodyOf(await call('/api/hr/decree'))).data?.find((row) => row.id === decreeAId);
check('فیلدهای دسترسیِ حکم پس از حذفِ کاربر خالی شده‌اند', Boolean(decreeAfterDelete) && !decreeAfterDelete?.userId && !decreeAfterDelete?.username && !decreeAfterDelete?.role, 'decree cleared');

// ------------------------------------------------------- ۸) پیوندِ تکراری + لغوِ دسترسی از سمتِ حکم
const employeeB = await call('/api/hr/employees', { method: 'POST', body: JSON.stringify({ personnelCode: `15${stamp}`, fullName: `پرسنل دوم ${stamp}`, department: 'آزمونِ یکپارچگی', jobTitle: 'کارشناس', baseSalary: 80000000, isActive: true }) });
const employeeBBody = await bodyOf(employeeB);
const employeeBId = employeeBBody?.id;
const decreeB = await call('/api/hr/decree', { method: 'POST', body: JSON.stringify({ employeeId: employeeBId, decreeNumber: `HR14-${stamp}-B`, role: 'sales', username: `decree2${stamp}`, password: 'decree22345' }) });
const decreeBBody = await bodyOf(decreeB);
check('حکمِ دوم با ساختِ حساب انجام می‌شود', decreeB.status === 201 && Boolean(decreeBBody?.userId), `status=${decreeB.status}`);

const conflictLink = await call(`/api/hr/decree/${decreeAId}`, { method: 'PATCH', body: JSON.stringify({ role: 'viewer', username: `decree2${stamp}` }) });
const conflictLinkBody = await bodyOf(conflictLink);
check('پیوندِ کاربری که از پیش به حکمِ دیگری متصل است رد می‌شود (400)', conflictLink.status === 400 && /پیوند/.test(conflictLinkBody?.error ?? ''), `status=${conflictLink.status}, error=${conflictLinkBody?.error ?? ''}`);

const revokeB = await call(`/api/hr/decree/${decreeBBody?.id}/revoke`, { method: 'POST' });
const revokeBBody = await bodyOf(revokeB);
check('لغوِ دسترسی از سمتِ حکم انجام می‌شود', revokeB.status === 200 && revokeBBody?.username === `decree2${stamp}`, `status=${revokeB.status}, username=${revokeBBody?.username ?? ''}`);
const usersAfterRevokeB = await bodyOf(await call('/api/identity/users'));
check('پس از لغوِ دسترسی از سمتِ حکم، حساب حذف شده است', !(usersAfterRevokeB?.data ?? []).some((row) => row.username === `decree2${stamp}`), 'user removed');
const employeesAfterRevokeB = await bodyOf(await call('/api/hr/employees'));
check('پرسنلِ دوم پس از لغوِ دسترسی همچنان در فهرست هست', (employeesAfterRevokeB?.data ?? []).some((row) => row.id === employeeBId), 'employee B kept');

// ------------------------------------------------------- ۹) حذفِ حکم؛ پرسنل می‌ماند
const decreeDelete = await call(`/api/hr/decree/${decreeAId}`, { method: 'DELETE' });
check('حذفِ حکم انجام می‌شود', decreeDelete.status === 200, `status=${decreeDelete.status}`);
const employeesAfterDecreeDelete = await bodyOf(await call('/api/hr/employees'));
check('پس از حذفِ حکم، پرسنل همچنان در منابع انسانی هست', (employeesAfterDecreeDelete?.data ?? []).some((row) => row.id === employeeId), 'employee kept');
const decreesAfterDelete = (await bodyOf(await call('/api/hr/decree'))).data ?? [];
check('حکمِ حذف‌شده از فهرستِ حکم‌ها رفته است', !decreesAfterDelete.some((row) => row.id === decreeAId), 'decree removed');

// ------------------------------------------------------- پاکسازی
const cleanupA = await call(`/api/hr/employees/${employeeId}`, { method: 'DELETE' });
const cleanupB = await call(`/api/hr/employees/${employeeBId}`, { method: 'DELETE' });
check('پاکسازیِ پرسنل‌های آزمون انجام می‌شود', cleanupA.status === 200 && cleanupB.status === 200, `A=${cleanupA.status}, B=${cleanupB.status}`);

console.log(`\nنتایج v1.4.0 (یکپارچگیِ سازمانی): ${state.failures} مورد ناموفق`);
process.exit(state.failures ? 1 : 0);
