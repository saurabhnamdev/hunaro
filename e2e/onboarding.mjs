// Super Admin adds a shop; the new owner fills it from the ready list and by typing, then sells.
import { BASE, assert, run, signIn, synced, tab } from './helpers.mjs';

await run('onboarding', async ({ open, shot, log }) => {
  log('admin signs in');
  const admin = await open({ viewport: { width: 1280, height: 800 }, isMobile: false });
  await signIn(admin, '9800000000');
  await admin.getByRole('heading', { name: 'Dashboard' }).waitFor();
  await admin.getByText('Plan income').waitFor();
  await shot(admin, '1-dashboard');

  log('admin adds a shop');
  await admin.getByRole('link', { name: 'Add shop' }).click();
  await admin.getByLabel('Shop name').fill('Sharma General Store');
  await admin.getByLabel("Owner's name").fill('Sunita Sharma');
  await admin.getByLabel("Owner's mobile").fill('9822200001');
  await admin.getByLabel('Shop type').selectOption({ label: '🛒 Grocery / Kirana' });
  await admin.getByRole('button', { name: 'Create shop' }).click();
  const password = await admin.locator('dialog dd.font-mono').textContent();
  await admin.getByRole('button', { name: 'Done' }).click();
  await admin.getByRole('button', { name: 'Record payment' }).waitFor();
  await shot(admin, '2-shop');

  log('owner signs in');
  const page = await open();
  await signIn(page, '9822200001', password);
  await page.getByText("Today's sales").waitFor();
  await synced(page);
  await shot(page, '3-home');

  log('owner picks ready items');
  await page.getByRole('link', { name: 'Choose items from the ready list' }).click();
  for (const name of ['Wheat Atta', 'Basmati Rice', 'Toor Dal']) await page.getByRole('button', { name }).click();
  await page.getByRole('searchbox').fill('cream bis');
  await page.getByRole('button', { name: 'Cream Biscuit' }).click();
  await shot(page, '4-ready');
  await page.getByRole('button', { name: /4 chosen/ }).click();
  const box = (item, label) => page.getByRole('region', { name: item }).getByLabel(label);
  await box('Wheat Atta', 'Quantity').fill('50');
  await box('Wheat Atta', 'Buy ₹').fill('32');
  await box('Wheat Atta', 'Sell ₹').fill('36');
  await box('Cream Biscuit', 'Sell ₹').fill('10');
  await shot(page, '5-prices');
  await page.getByRole('button', { name: 'Save 4 items' }).click();
  await page.getByRole('link', { name: /Wheat Atta/ }).waitFor();

  log('owner types many items');
  await page.goto(`${BASE}/shop/items/many`);
  for (const text of ['Sugar 10 kg 40 45', 'नमक 20 पैकेट खरीद 18 बेच 22', 'Soap 20 35']) {
    await page.getByPlaceholder('Sugar 10 kg 40 45').fill(text);
    await page.keyboard.press('Enter');
  }
  await shot(page, '6-many');
  await page.getByRole('button', { name: 'Save 3 items' }).click();
  await page.getByRole('link', { name: /नमक/ }).waitFor();
  await synced(page);
  await shot(page, '7-items');

  log('categories');
  await page.getByRole('link', { name: 'Categories' }).click();
  await page.getByRole('button', { name: 'New' }).click();
  await page.locator('#cat-name').fill('Toys');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: /Toys/ }).waitFor();
  await shot(page, '8-categories');

  log('item with photo');
  await page.goto(`${BASE}/shop/items/new`);
  await page.getByLabel('Item name').fill('Toy Car');
  await page.getByLabel('Selling price').fill('99.50');
  await page.locator('input[type=file]').setInputFiles(new URL('../frontend/public/icons/icon-512.png', import.meta.url).pathname);
  await page.getByAltText('Photo').waitFor();
  await page.getByRole('button', { name: 'Choose a category' }).click();
  await page.locator('dialog').getByRole('button', { name: /Toys/ }).click();
  await shot(page, '9-form');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await synced(page);
  await page.locator('img[src^="/media/"]').waitFor();

  log('reports show stock');
  await tab(page, 'Reports');
  await page.getByText('No sales in this period').waitFor();
  assert.match(await page.locator('main').innerText(), /₹2,360/); // 50×32 + 10×40 + 20×18
});
