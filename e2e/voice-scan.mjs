// Hindi interface: add items by voice and by camera barcode, then bill by voice.
import { execFileSync } from 'node:child_process';
import { BASE, assert, run, signIn } from './helpers.mjs';

const video = new URL('./output/barcode.y4m', import.meta.url).pathname;
const CODE = '8901234567890';
execFileSync(new URL('../backend/.venv/bin/python', import.meta.url).pathname, [new URL('./make-barcode-video.py', import.meta.url).pathname, CODE, video]);

await run('voice-scan', async ({ open, shot, log }) => {
  const page = await open({ permissions: ['camera', 'microphone'] });
  // Chrome's speech service is not available in tests, so its result is simulated.
  await page.addInitScript(() => {
    window.SpeechRecognition = window.webkitSpeechRecognition = class {
      start() {
        window.lastSpeechLang = this.lang;
        setTimeout(() => this.onresult({ results: [[{ transcript: window.nextSpeech }]] }), 150);
        setTimeout(() => this.onend(), 300);
      }
      stop() {}
    };
  });
  const say = async (text, button) => {
    await page.evaluate((value) => { window.nextSpeech = value; }, text);
    await button.click();
  };
  log('sign in, in Hindi');
  await page.goto(`${BASE}/login`);
  await page.getByRole('button', { name: 'हिंदी' }).click();
  await page.getByLabel('मोबाइल नंबर').fill('9811100003');
  await page.getByLabel('पासवर्ड', { exact: true }).fill('demo-shop-2026');
  await page.getByRole('button', { name: 'अंदर जाएं' }).click();
  await page.getByText('आज की बिक्री').waitFor();
  await shot(page, '1-home');

  log('speak three items');
  await page.goto(`${BASE}/shop/items/many`);
  const speak = page.getByRole('button', { name: 'बोलें' }).first();
  for (const text of ['सूती कपड़ा पच्चीस मीटर खरीद दाम 80 बेचने का दाम 120', 'रूमाल 50 पीस 10 में खरीदा 20 में बेचना', 'शर्ट बारह पीस 350 500']) {
    await say(text, speak);
    await page.locator(`input`).first().waitFor();
    await page.waitForFunction((n) => document.querySelectorAll('app-entry-rows section').length === n, ['सूती', 'रूमाल', 'शर्ट'].findIndex((w) => text.startsWith(w)) + 1);
  }
  assert.equal(await page.evaluate(() => window.lastSpeechLang), 'hi-IN');
  const values = await page.locator('app-entry-rows section').first().locator('input').evaluateAll((all) => all.map((x) => x.value));
  assert.deepEqual(values, ['शर्ट', '12', '350', '500']);
  await shot(page, '2-spoken');
  await page.getByRole('button', { name: '3 सामान सेव करें' }).dblclick();
  await page.getByRole('link', { name: /रूमाल/ }).waitFor();
  assert.equal(await page.getByRole('link', { name: /रूमाल/ }).count(), 1, 'a double tap saves once');

  log('scan a barcode with the camera');
  await page.goto(`${BASE}/shop/items/add`);
  await page.getByRole('button', { name: /बारकोड स्कैन करें/ }).click();
  await page.waitForURL(/items\/new\?barcode=/);
  await page.waitForFunction((code) => document.querySelector('#barcode')?.value === code, CODE);
  await page.locator('#name').fill('बेल्ट');
  await page.locator('#sell').fill('250');
  // Leaving by mistake keeps what was typed.
  await page.getByRole('link', { name: 'वापस' }).click();
  await page.waitForURL(/items\/add/);
  await page.goto(`${BASE}/shop/items/new`);
  await page.getByText('आपने यह सामान सेव नहीं किया था।').waitFor();
  assert.deepEqual([await page.locator('#name').inputValue(), await page.locator('#barcode').inputValue()], ['बेल्ट', CODE]);
  await page.getByRole('button', { name: 'सेव करें', exact: true }).click();
  await page.getByRole('link', { name: /बेल्ट/ }).waitFor();

  log('bill by scanning and speaking');
  await page.goto(`${BASE}/shop/bill`);
  await page.getByRole('button', { name: 'बारकोड स्कैन करें' }).click();
  await page.getByText('बेल्ट जुड़ गया').waitFor();
  await say('दो शर्ट', page.getByRole('button', { name: 'बोलें' }));
  await page.getByText('2 पीस शर्ट जुड़ गया').waitFor();
  await page.getByRole('button', { name: /2 सामान/ }).click();
  await shot(page, '3-pay');
  await page.getByRole('button', { name: 'बिल सेव करें' }).click();
  await page.getByText('बिल सेव हो गया').waitFor();
  assert.match(await page.locator('app-bill-view').innerText(), /₹1,250/);
  await shot(page, '4-bill');
  await page.getByRole('navigation').getByRole('link', { name: 'हिसाब' }).click();
  await page.getByText('सबसे ज़्यादा बिकने वाला').waitFor();
  await shot(page, '5-report');
}, { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`] });
