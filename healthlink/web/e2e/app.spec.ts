import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page, role: 'patient' | 'doctor' | 'admin') {
  await page.goto(role === 'patient' ? '/login' : `/login/${role}`);
  await page.getByLabel('Email').fill({ patient: 'john', doctor: 'sarah.lim', admin: 'admin' }[role] + '@healthlink.demo');
  await page.getByRole('textbox', { name: 'Password' }).fill('HealthLink#2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: new RegExp(`Account menu.*${role}`) })).toBeVisible();
}
let problems: string[];
test.beforeEach(({ page }) => {
  problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) problems.push(m.text()); });
});
test.afterEach(() => expect(problems).toEqual([])); // also catches CSP violations

test('patient books, changes and cancels a consultation', async ({ page }) => {
  await signIn(page, 'patient');
  // First view matches the mockup: three doctors beside My Consultations.
  const names = page.locator('.doctor h3');
  await expect(names).toHaveText(['Dr. Sarah Lim', 'Dr. Aiman Rashid', 'Dr. Priya Nair']);
  await expect(page.getByRole('heading', { name: 'My Consultations' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link')).toHaveText(['Home', 'My Records']);
  await page.waitForTimeout(900);
  await page.screenshot({ path: 'test-results/shots/home.png' });
  await expect(page.locator('.doctor').first()).toContainText('Petaling Jaya, Selangor');
  await page.getByLabel('State', { exact: true }).selectOption('Perlis');
  await expect(page.getByText('No doctors in Perlis yet.')).toBeVisible();
  await expect(names.first()).toHaveText('Dr. Priya Nair'); // nearby, in Penang
  await page.getByLabel('State', { exact: true }).selectOption('Kuala Lumpur');
  await expect(page).toHaveURL(/state=Kuala%20Lumpur$/);
  await expect(page.getByRole('heading', { name: 'In nearby states' })).toBeVisible();
  await expect(names).toHaveText(['Dr. Aiman Rashid', 'Dr. Rajesh Kumar', 'Dr. Sarah Lim', 'Dr. Nurul Huda']);
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/shots/home-state.png' });
  await page.getByLabel('Area', { exact: true }).selectOption('Cheras');
  await expect(page).toHaveURL(/area=Cheras$/);
  await expect(page.getByRole('heading', { name: 'Elsewhere in Kuala Lumpur' })).toBeVisible();
  await expect(names).toHaveText(['Dr. Rajesh Kumar', 'Dr. Aiman Rashid', 'Dr. Sarah Lim', 'Dr. Nurul Huda']);
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/shots/home-area.png' });
  await page.reload();
  await expect(page.getByLabel('Area', { exact: true })).toHaveValue('Cheras');
  await page.getByLabel('Specialty').selectOption('Family Medicine');
  await expect(page.getByText('No Family Medicine doctors in Cheras, Kuala Lumpur yet.')).toBeVisible();
  await page.getByLabel('Specialty').selectOption('Internal Medicine');
  await expect(names).toHaveText(['Dr. Rajesh Kumar']);
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(names).toHaveCount(3);
  await expect(page.getByLabel('Area', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /^Show all \d+ doctors/ }).click();
  await expect(page.getByRole('heading', { name: 'Dr. Jason Liew' })).toBeVisible();
  await page.getByRole('button', { name: 'Book Consultation with Dr. Aiman Rashid' }).click();
  const drawer = page.getByRole('dialog', { name: 'Book Consultation' });
  await drawer.getByRole('button', { name: 'Confirm Booking' }).click();
  await expect(drawer.getByText('at least 5 characters')).toBeVisible();
  await drawer.getByText('Video Call').click();
  await expect(drawer.locator('option')).not.toHaveCount(1);
  await drawer.getByLabel('Preferred Time').selectOption({ index: 5 });
  await drawer.getByLabel('Reason for Visit').fill('Skin rash on left arm');
  await expect(drawer.getByText('21/500')).toBeVisible();
  await page.waitForTimeout(700); // let the entrance animation settle for the screenshot
  const mine = page.locator('.mine');
  await expect(mine).toBeHidden(); // makes room while booking
  const [panel, side] = [await page.locator('.panel').first().boundingBox(), await drawer.boundingBox()];
  expect(side!.x - (panel!.x + panel!.width)).toBeLessThan(40); // the doctor list fills the space
  await page.screenshot({ path: 'test-results/shots/drawer.png' });
  await drawer.getByRole('button', { name: 'Confirm Booking' }).click();
  await expect(page.getByText(/^Booked with Dr. Aiman Rashid/)).toBeVisible();
  await expect(drawer).toHaveCount(0);
  await expect(mine).toBeVisible();
  await expect(mine).toHaveCSS('opacity', '1');
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/shots/after-booking.png' });
  await expect(page.locator('.visit').first()).toContainText('Dr. Aiman Rashid');
  await page.getByRole('link', { name: 'View all 4 consultations' }).click();
  await expect(page).toHaveURL(/my-consultations$/);
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/shots/my-consultations.png' });

  await page.getByRole('button', { name: /Dr. Aiman Rashid.*Scheduled/ }).click();
  const modal = page.getByRole('dialog');
  await expect(modal.getByText('Skin rash on left arm')).toBeVisible();
  await modal.getByRole('button', { name: 'Change' }).click();
  await modal.getByLabel('Reason for Visit').fill('Skin rash spreading');
  await modal.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Consultation updated.')).toBeVisible();
  await page.getByRole('button', { name: /Dr. Aiman Rashid.*Scheduled/ }).click();
  await modal.getByRole('button', { name: 'Cancel consultation' }).click();
  await modal.getByRole('button', { name: 'Yes, cancel' }).click();
  await page.getByRole('link', { name: /^Past/ }).click();
  await expect(page.getByRole('button', { name: /Dr. Aiman Rashid.*Cancelled/ })).toBeVisible();
});

test('doctor completes a started consultation', async ({ page }) => {
  await signIn(page, 'doctor');
  await page.getByRole('button', { name: /Mei Tan/ }).click();
  await page.getByLabel('Notes for the patient').fill('Rest, fluids, review in a week.');
  await page.getByLabel('Issue a medical certificate').check();
  await page.getByLabel('Days (1 to 14)').fill('2');
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/shots/doctor-issue-mc.png' });
  await page.getByRole('button', { name: 'Mark as completed' }).click();
  await expect(page.getByRole('button', { name: /Mei Tan.*Completed/ })).toBeVisible();
  await page.getByRole('button', { name: /Mei Tan.*Completed/ }).click();
  await expect(page.getByText(/HL-\d{4}-\d{6}:/)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/admin');
  await expect(page).toHaveURL(/schedule$/);
});

test('admin manages doctors and users', async ({ page }) => {
  await signIn(page, 'admin');
  await page.getByRole('button', { name: 'Add doctor' }).click();
  await page.getByLabel('Name').fill('Dr. Tan Wei');
  await page.getByLabel('Specialty').fill('Dermatology');
  await page.getByLabel('State').selectOption('Terengganu');
  await page.getByLabel('City or area').fill('Kuala Terengganu');
  await page.getByRole('button', { name: 'Save doctor' }).click();
  await expect(page.getByRole('cell', { name: 'Dr. Tan Wei', exact: true })).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/shots/admin.png' });
  await page.getByRole('button', { name: 'Edit Dr. Tan Wei' }).click();
  await page.getByRole('button', { name: 'Deactivate' }).click();
  await page.getByRole('button', { name: 'Yes, deactivate' }).click();
  await expect(page.getByRole('row', { name: /Tan Wei.*Inactive/ })).toBeVisible();
  await page.getByRole('button', { name: 'Users', exact: true }).click();
  await page.getByRole('button', { name: 'Add user' }).click();
  await page.getByLabel('Name').fill('New Patient');
  await page.getByLabel('Email').fill('new@example.com');
  await page.getByLabel('Password').fill('a-long-password');
  await page.getByRole('button', { name: 'Save user' }).click();
  await expect(page.getByRole('cell', { name: 'new@example.com' })).toBeVisible();
  await page.getByRole('button', { name: 'Activity log' }).click();
  await expect(page.getByRole('cell', { name: 'create' }).first()).toBeVisible();
});

test('a new user replaces the temporary password', async ({ page }) => {
  await signIn(page, 'admin');
  await page.getByRole('button', { name: 'Users', exact: true }).click();
  await page.getByRole('button', { name: 'Add user' }).click();
  await page.getByLabel('Name').fill('Temp Person');
  await page.getByLabel('Email').fill('temp.person@example.com');
  await page.getByLabel('Temporary password').fill('chosen-by-admin');
  await page.getByRole('button', { name: 'Save user' }).click();
  await expect(page.getByRole('cell', { name: 'temp.person@example.com' })).toBeVisible();
  await page.getByRole('button', { name: /Account menu/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.goto('/login');
  await page.getByLabel('Email').fill('temp.person@example.com');
  await page.getByRole('textbox', { name: 'Password' }).fill('chosen-by-admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Choose your own password' })).toBeVisible();
  await page.goto('/home'); // no way around it
  await expect(page).toHaveURL(/account\/password$/);
  await page.getByLabel('Current password').fill('not-this-one');
  await page.getByLabel('New password').fill('my-own-long-password');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByText('Your current password is incorrect.')).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/shots/change-password.png' });
  await page.getByLabel('Current password').fill('chosen-by-admin');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByText('Password changed.')).toBeVisible();
  await expect(page).toHaveURL(/home$/);
  await expect(page.getByText('Nothing booked yet.')).toBeVisible();
});

test('visitor registers, reloads and signs out', async ({ page }) => {
  await page.goto('/home');
  await expect(page).toHaveURL(/login$/);
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/shots/login.png' });
  await page.getByRole('link', { name: 'Create an account' }).click();
  await page.getByLabel('Name').fill('Nur Aina');
  await page.getByLabel('Email').fill('aina@example.com');
  await page.getByRole('textbox', { name: 'Password' }).fill('short');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('7 more characters needed.')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Password' })).toBeFocused();
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/shots/register.png' });
  await page.getByRole('textbox', { name: 'Password' }).fill('long-enough-pass');
  await page.getByRole('button', { name: 'Create account' }).click();
  const welcome = page.getByRole('dialog', { name: 'Registration successful' });
  await expect(welcome.getByText('you are signed in')).toBeVisible();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: 'test-results/shots/registered.png' });
  await welcome.getByRole('button', { name: 'Complete health profile' }).click();
  await page.getByLabel('Allergies').fill('Peanuts');
  await page.getByLabel('Blood type').selectOption('O+');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Health profile saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Allergies')).toHaveValue('Peanuts');
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/shots/records-profile.png' });
  await page.getByRole('link', { name: 'Home', exact: true }).click();
  await expect(page.getByText('Nothing booked yet.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Nothing booked yet.')).toBeVisible();
  await page.getByRole('button', { name: /Nur Aina/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/login$/);
  await page.goto('/home');
  await expect(page).toHaveURL(/login$/);
});

test('fits a phone without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, 'patient');
  await page.waitForTimeout(900);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByLabel('State', { exact: true }).selectOption('Penang');
  await expect(page.getByRole('heading', { name: 'Dr. Priya Nair' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/shots/phone.png' });
  await page.getByRole('button', { name: /^Book Consultation/ }).first().click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/shots/phone-drawer.png' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('login explains mistakes and recovers', async ({ page }) => {
  await page.goto('/login');
  const email = page.getByLabel('Email'), password = page.getByRole('textbox', { name: 'Password' });
  await expect(email).toBeFocused();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Enter a valid email address')).toBeVisible();
  await email.fill('john@healthlink.demo');
  await password.fill('wrong-password');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toHaveText('Email or password is incorrect.');
  await page.waitForTimeout(2500); // let the entrance animation finish
  await page.screenshot({ path: 'test-results/shots/login-error.png' });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: 'test-results/shots/login-phone.png' });
  await password.fill('HealthLink#2026');
  await password.press('Enter');
  await expect(page).toHaveURL(/home$/);
});

test('each role has its own sign-in page', async ({ page }) => {
  await page.goto('/admin');
  await expect(page).toHaveURL(/login\/admin$/);
  await expect(page.getByRole('heading', { name: 'Admin sign in' })).toBeVisible();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'test-results/shots/login-admin.png' });
  await page.goto('/schedule');
  await expect(page).toHaveURL(/login\/doctor$/);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: 'test-results/shots/login-doctor.png' });
  // All three pages share one layout: the logo sits in the same place on each.
  const logo = () => page.locator('.auth-top app-logo').boundingBox();
  const onDoctor = await logo();
  await page.goto('/login');
  await page.waitForTimeout(1000);
  expect(await logo()).toEqual(onDoctor);
  await page.goto('/login');
  await page.getByLabel('Email').fill('sarah.lim@healthlink.demo');
  await page.getByRole('textbox', { name: 'Password' }).fill('HealthLink#2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('This is a doctor account.');
  await page.getByRole('link', { name: 'Go there now' }).click();
  await expect(page.getByRole('heading', { name: 'Doctor sign in' })).toBeVisible();
  await signIn(page, 'doctor');
  await expect(page).toHaveURL(/schedule$/);
  await page.getByRole('button', { name: /Account menu/ }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/login\/doctor$/);
});

test('patient opens a certificate and an employer checks it', async ({ page }) => {
  await signIn(page, 'patient');
  await expect(page.getByText('Login successful. Welcome back, John.')).toBeVisible();
  await page.getByRole('link', { name: 'My Records' }).click();
  await expect(page.getByRole('button', { name: /Dr. Priya Nair.*Completed/ })).toBeVisible();
  await page.getByRole('link', { name: 'Medical certificates' }).click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/shots/records-certificates.png' });
  await page.getByRole('link', { name: /issued by Dr. Aiman Rashid/ }).click();
  await expect(page.getByRole('heading', { name: 'Medical Certificate' })).toBeVisible();
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/shots/certificate.png' });
  const code = (await page.getByText(/^Code [0-9A-F-]{19}$/).textContent())!.slice(5);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: /Print/ })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.screenshot({ path: 'test-results/shots/certificate-phone.png' });
  await page.context().clearCookies();
  await page.goto('/verify');
  await page.getByLabel('Certificate code').fill(code);
  await page.getByRole('button', { name: 'Check certificate' }).click();
  await expect(page.getByRole('heading', { name: 'Matches our records (demo)' })).toBeVisible();
  await page.getByLabel('Certificate code').fill('1234');
  await page.getByRole('button', { name: 'Check certificate' }).click();
  await expect(page.getByText('No certificate matches this code.')).toBeVisible();
});
