// Two phones of one shop sell the same item offline, then both sync. Then the plan and account controls.
import { BASE, assert, run, signIn, synced } from './helpers.mjs';

const sell = async (page, times) => {
  await page.goto(`${BASE}/shop/bill`);
  await page.getByRole('button', { name: 'Add Paracetamol' }).click();
  for (let i = 1; i < times; i++) await page.getByRole('button', { name: 'Add more' }).click();
  await page.getByRole('button', { name: /1 item / }).click();
  await page.getByRole('button', { name: 'Save bill' }).click();
  await page.getByText('Bill saved').waitFor();
  return (await page.locator('app-bill-view').innerText()).match(/\d{4}-[A-Z]+-\d{5}/)[0];
};
const cached = (page) => page.waitForFunction(() => navigator.serviceWorker.controller !== null || (location.reload(), false), null, { polling: 2500 });

await run('two-phones', async ({ open, shot, log }) => {
  const one = await open();
  await signIn(one, '9811100002');
  await synced(one);
  await one.goto(`${BASE}/shop/items/many`);
  await one.getByPlaceholder('Sugar 10 kg 40 45').fill('Paracetamol 100 strip 15 20');
  await one.keyboard.press('Enter');
  await one.getByRole('button', { name: 'Save 1 item' }).click();
  await synced(one);
  const two = await open();
  await signIn(two, '9811100002');
  // "Saved" already shows while a new phone is still downloading the shop.
  await two.getByText("Today's sales").first().waitFor();
  await synced(two);
  await cached(one);
  await cached(two);

  log('both sell offline');
  await one.context().setOffline(true);
  await two.context().setOffline(true);
  const numbers = [await sell(one, 3), await sell(two, 5), await sell(one, 2)];
  assert.equal(new Set(numbers).size, 3);
  log('both sync');
  await Promise.all([one.context().setOffline(false), two.context().setOffline(false)]);
  await synced(one);
  await synced(two);
  for (const page of [one, two]) {
    await page.goto(`${BASE}/shop/sync`);
    await page.getByRole('button', { name: 'Send now' }).click();
    await page.goto(`${BASE}/shop/items`);
    await page.getByRole('button', { name: 'Change stock Paracetamol' }).getByText('90 strip').waitFor();
  }

  log('stock sheet: count and damage');
  await one.getByRole('button', { name: 'Change stock Paracetamol' }).click();
  await one.getByRole('button', { name: 'Count again' }).click();
  await one.getByLabel(/How much is there now/).fill('85');
  await one.getByText('New stock: 85 strip').waitFor();
  await shot(one, '1-stock');
  await one.getByRole('button', { name: 'Save' }).click();
  await one.getByRole('button', { name: 'Change stock Paracetamol' }).getByText('85 strip').waitFor();
  await synced(one);

  log('admin switches the shop off');
  const admin = await open({ viewport: { width: 1280, height: 800 }, isMobile: false });
  await signIn(admin, '9800000000');
  await admin.getByRole('heading', { name: 'Dashboard' }).waitFor();
  await admin.goto(`${BASE}/admin/shops`);
  await admin.getByRole('link', { name: /City Medical/ }).click();
  await admin.getByRole('button', { name: 'Switch off' }).click();
  await admin.locator('dialog').getByRole('button', { name: 'Switch off' }).click();
  await admin.getByText('Switched off').waitFor();
  await one.goto(`${BASE}/shop/sync`);
  await one.getByRole('button', { name: 'Send now' }).click();
  await one.getByRole('link', { name: /This shop is switched off/ }).waitFor();
  await admin.getByRole('button', { name: 'Switch on' }).click();
  await admin.getByText('Switched on').waitFor();
  await one.getByRole('button', { name: 'Send now' }).click();
  await synced(one);

  log('admin pages open');
  for (const [path, text] of [['types', 'Shop types'], ['plans', 'Plans'], ['payments', 'Plan payments'], ['settings', 'Settings'], ['activity', 'Shop switched off']]) {
    await admin.goto(`${BASE}/admin/${path}`);
    await admin.getByText(text).first().waitFor();
  }
  await admin.goto(`${BASE}/admin/types`);
  await admin.getByRole('link', { name: /Medical Store/ }).click();
  await admin.getByRole('button', { name: /Paracetamol 500/ }).waitFor();
  await shot(admin, '2-catalog');

  log('sign out clears the phone');
  await two.goto(`${BASE}/shop/more`);
  await two.getByRole('button', { name: 'Sign out' }).click();
  await two.locator('dialog').getByRole('button', { name: 'Sign out' }).click();
  await two.getByRole('button', { name: 'Sign in' }).waitFor();
  assert.deepEqual(await two.evaluate(async () => (await indexedDB.databases()).filter((d) => d.name.startsWith('shop-'))), []);
});
