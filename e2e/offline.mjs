// Billing with no internet, a restart while offline, then sync, public bill, cancel and reports.
import { BASE, assert, run, signIn, synced, tab } from './helpers.mjs';

await run('offline', async ({ open, shot, log }) => {
  const page = await open();
  await signIn(page, '9811100001');
  await synced(page);
  log('set up shop');
  await page.goto(`${BASE}/shop/profile`);
  await page.getByLabel('Address').fill('12 Main Road');
  await page.getByLabel(/UPI ID/).fill('gupta@okaxis');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('heading', { name: 'More' }).waitFor();
  await page.goto(`${BASE}/shop/review`);
  await page.getByLabel('Review link').fill('https://evil.example/x');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Paste the review link').first().waitFor();
  await page.getByLabel('Review link').fill('https://g.page/r/demo/review');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Scan to review us on Google').waitFor();
  await page.goto(`${BASE}/shop/items/many`);
  for (const text of ['Sugar 10 kg 40 45', 'Biscuit 30 packet 8 10']) {
    await page.getByPlaceholder('Sugar 10 kg 40 45').fill(text);
    await page.keyboard.press('Enter');
  }
  await page.getByRole('button', { name: 'Save 2 items' }).click();
  await synced(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(async () => (await caches.keys()).length > 0 && navigator.serviceWorker.controller !== null || (location.reload(), false), null, { polling: 2500 });

  log('go offline and restart the app');
  await page.context().setOffline(true);
  await page.goto(`${BASE}/shop/bill`);
  await page.getByRole('link', { name: /Offline/ }).waitFor();

  log('make a bill offline');
  await page.getByRole('button', { name: 'Add Sugar' }).click();
  await page.getByRole('button', { name: '500 g' }).click();
  await page.getByRole('button', { name: 'Add to bill' }).click();
  await page.getByRole('button', { name: 'Add Biscuit' }).click();
  await page.getByRole('listitem').filter({ hasText: 'Biscuit' }).getByRole('button', { name: 'Add more' }).click();
  await shot(page, '1-billing');
  await page.getByRole('button', { name: /2 items/ }).click();
  await page.getByLabel('Discount').fill('2.50');
  await page.getByLabel(/Customer's mobile/).fill('98765 43210');
  await page.getByLabel(/Customer's name/).fill('Ravi');
  await page.getByRole('button', { name: 'UPI', exact: true }).click();
  await page.getByText('Customer scans to pay ₹40').waitFor();
  await shot(page, '2-pay');
  await page.getByRole('button', { name: 'Save bill' }).click();
  await page.getByText('Bill saved').waitFor();
  const number = (await page.locator('app-bill-view').innerText()).match(/\d{4}-[A-Z]+-\d{5}/)[0];
  await shot(page, '3-saved');

  log('send SMS while offline');
  await page.getByRole('button', { name: 'Send SMS' }).click();
  await page.getByText('SMS will go when you are online').waitFor();

  log('close and open again offline: stock and bill are still there');
  await page.goto(`${BASE}/shop/items`);
  await page.getByRole('button', { name: 'Change stock Sugar' }).getByText('9.5 kg').waitFor();
  await page.getByRole('button', { name: 'Change stock Biscuit' }).getByText('28 pkt').waitFor();
  await tab(page, 'Reports');
  await page.getByText('Offline: showing bills saved').waitFor();

  log('internet returns');
  await page.context().setOffline(false);
  await synced(page);
  await page.goto(`${BASE}/shop/history`);
  await page.getByText(number).first().waitFor();
  assert.equal(await page.getByText('Sold').count(), 2);
  await page.goto(`${BASE}/shop/bills`);
  await page.getByRole('link', { name: /Ravi/ }).click();
  await page.getByText(number).waitFor();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF' }).click();
  assert.equal((await download).suggestedFilename(), `bill-${number}.pdf`);

  log('customer opens the link without an account');
  const token = await page.evaluate(async () => {
    const name = (await indexedDB.databases()).find((d) => d.name.startsWith('shop-')).name;
    const db = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); });
    const sales = await new Promise((ok) => { const r = db.transaction('sales').objectStore('sales').getAll(); r.onsuccess = () => ok(r.result); });
    db.close();
    return sales[0].share_token;
  });
  const customer = await open();
  await customer.goto(`${BASE}/b/${token}`);
  await customer.getByText(number).waitFor();
  const text = await customer.locator('main').innerText();
  assert.match(text, /₹40/);
  assert.match(text, /•{6}3210/);
  assert.doesNotMatch(text, /98765/);
  assert.equal(await customer.getByRole('link', { name: 'Rate us on Google' }).getAttribute('href'), 'https://g.page/r/demo/review');
  await shot(customer, '4-public');
  const pdf = customer.waitForEvent('download');
  await customer.getByRole('link', { name: /Download bill/ }).click();
  await pdf;
  await customer.goto(`${BASE}/b/${'x'.repeat(22)}`);
  await customer.getByText('This bill was not found').waitFor();

  log('cancel puts stock back');
  await page.getByRole('button', { name: 'Cancel bill' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Cancel bill' }).click();
  await page.getByText('This bill is cancelled').waitFor();
  await synced(page);
  await page.goto(`${BASE}/shop/items`);
  await page.getByRole('button', { name: 'Change stock Sugar' }).getByText('10 kg').waitFor();
});
