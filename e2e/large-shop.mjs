// A shop with 5,000 items: first download, search and billing must stay quick. Not part of the default run.
import { randomUUID } from 'node:crypto';
import { BASE, PASSWORD, assert, run, signIn, synced } from './helpers.mjs';

const COUNT = 5000;
const call = async (path, body, token) => {
  const response = await fetch(`${BASE}/api/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) } });
  assert.ok(response.ok, `${path}: ${response.status}`);
  return response.json();
};

await run('large-shop', async ({ open, shot, log }) => {
  const { access } = await call('auth/login', { phone: '9811100002', password: PASSWORD });
  const device = await call('shop/device', { id: randomUUID(), label: 'load' }, access);
  const ops = Array.from({ length: COUNT }, (_, i) => ({ id: randomUUID(), type: 'product.save', data: { id: randomUUID(), name: `Medicine ${i} forte`, name_hi: `दवा ${i}`, unit: 'strip', selling_price: '25.00', opening_stock: '10' } }));
  let time = Date.now();
  for (let i = 0; i < COUNT; i += 40) await call('shop/sync/push', { device: device.id, ops: ops.slice(i, i + 40) }, access);
  console.log(`server saved ${COUNT} items: ${Date.now() - time} ms`);

  log('first download');
  const page = await open();
  await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 4 }); // like a low-cost phone
  time = Date.now();
  await signIn(page, '9811100002');
  await synced(page);
  console.log(`first download: ${Date.now() - time} ms`);
  await page.goto(`${BASE}/shop/bill`);
  time = Date.now();
  await page.getByRole('button', { name: /^Add Medicine/ }).first().waitFor();
  console.log(`billing screen: ${Date.now() - time} ms`);
  time = Date.now();
  await page.getByPlaceholder('Search or speak an item').fill('4321');
  await page.getByRole('button', { name: 'Add Medicine 4321 forte' }).click();
  await page.getByRole('button', { name: /1 item/ }).click();
  console.log(`search and add: ${Date.now() - time} ms`);
  time = Date.now();
  await page.getByRole('button', { name: 'Save bill' }).click();
  await page.getByText('Bill saved').waitFor();
  const saving = Date.now() - time;
  console.log(`save bill: ${saving} ms`);
  await shot(page, 'saved');
  assert.ok(saving < 3000, 'saving a bill is quick');
});
