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
        if (this.continuous) {
          window.events.push('recording');
          window.mic = this;
          this.onstart();
          return;
        }
        setTimeout(() => this.onresult({ results: [[{ transcript: window.nextSpeech }]] }), 150);
        setTimeout(() => this.onend(), 300);
      }
      stop() { if (this.continuous) setTimeout(() => this.onend(), 50); }
    };
    window.events = [];
    window.hear = (text, isFinal = true) => window.mic.onresult({ results: [Object.assign(text.split('|').map((transcript) => ({ transcript })), { isFinal })] });
    window.speechSynthesis.cancel = () => {};
    window.speechSynthesis.speak = (said) => {
      window.events.push(`${said.lang} ${said.text}`);
      setTimeout(() => { said.onstart(); said.onend(); }, 200);
    };
    const tone = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) { window.events.push('beep'); return tone.apply(this, args); };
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

  log('speak many items in one recording');
  await page.goto(`${BASE}/shop/items/many`);
  const speak = page.getByRole('button', { name: 'बोलें' }).first();
  const sheet = page.getByRole('dialog', { name: 'अपने सामान बोलें' });
  const hear = (text, final) => page.evaluate(([words, isFinal]) => window.hear(words, isFinal), [text, final]);
  const pause = async () => { // the browser ends the recording; the app starts it again
    await page.evaluate(() => { window.before = window.mic; window.mic.onend(); });
    await page.waitForFunction(() => window.mic !== window.before);
  };
  await speak.click();
  await sheet.getByText('सुन रहे हैं').waitFor();
  assert.deepEqual(await page.evaluate(() => window.events), ['hi-IN कृपया अब अपने सामान बोलें। जैसे: चीनी 10 किलो, खरीद 40, बेच 50। दाम 1 किलो या 1 पीस का बोलें।', 'recording', 'beep']);
  assert.equal(await page.evaluate(() => window.lastSpeechLang), 'hi-IN');
  await hear('सूती कपड़ा पच्चीस', false);
  await sheet.getByRole('listitem').filter({ hasText: '25' }).waitFor();
  await hear('सूती कपड़ा पच्चीस मीटर खरीद दाम 80 बेचने का दाम 120 रूमाल 50 पीस 10 में खरीदा 20 में बेचना', true);
  await pause();
  await hear('चम्मच 5', true);
  await pause();
  await hear('शर्ट बारह पीस 350 500', false);
  await sheet.getByRole('button', { name: 'हो गया (4)' }).waitFor();
  await sheet.getByRole('button', { name: 'हटाएं चम्मच' }).click();
  assert.match(await sheet.getByRole('listitem').first().innerText(), /शर्ट[^]*350 \/ पीस[^]*500 \/ पीस[^]*12/);
  await shot(page, '2-spoken');

  log('edit first: nothing is saved yet');
  await sheet.getByRole('button', { name: 'पहले बदलें' }).click();
  await sheet.waitFor({ state: 'detached' });
  await shot(page, '2-edit');
  const values = await page.locator('app-entry-rows section').first().locator('input').evaluateAll((all) => all.map((x) => x.value));
  assert.deepEqual(values, ['शर्ट', '12', '350', '500']);
  assert.equal(await page.locator('app-entry-rows section').count(), 3);

  log('doubtful entries are yellow and can be corrected with a tap');
  await speak.click();
  await sheet.getByText('सुन रहे हैं').waitFor();
  await hear('दुपट 10 पीस खरीद 90 बेच 80|दुपट्टे 10 पीस खरीद 90 बेच 80', true);
  await pause();
  await hear('कुर्ता 5 खरीद 200 बैंच 300|कुर्ता 5 खरीद 200 बेच 300', true);
  assert.match(await sheet.getByRole('listitem').first().innerText(), /कुर्ता[^]*200[^]*300[^]*5/);
  const yellow = sheet.getByRole('listitem').nth(1);
  await shot(page, '2-doubt');
  await yellow.getByRole('button', { name: 'क्या यह दुपट्टा है?' }).click();
  await yellow.getByText('बेचने का दाम खरीद दाम से कम है।').waitFor();
  assert.match(await yellow.innerText(), /^दुपट्टा/);
  await sheet.getByRole('button', { name: 'पहले बदलें' }).click();

  log('leaving without saving drops the rows');
  await page.goto(`${BASE}/shop/items/add`);
  await page.goto(`${BASE}/shop/items/many`);
  await speak.waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator('app-entry-rows section').count(), 0);

  log('Done saves everything together');
  await speak.click();
  await sheet.getByText('सुन रहे हैं').waitFor();
  await hear('सूती कपड़ा पच्चीस मीटर 80 120 रूमाल 50 पीस 10 20 शर्ट बारह पीस 350 500', true);
  await pause();
  await hear('टोपी 10 पीस', true);
  await pause();
  await hear('बाय 40', true);
  await pause();
  await hear('भेज 50 मोज़े 15', true);
  assert.match(await sheet.getByRole('listitem').nth(1).innerText(), /टोपी[^]*40[^]*50[^]*10/);
  await sheet.getByRole('button', { name: 'हो गया (5)' }).dblclick();
  await page.getByText('5 सामान सेव हो गए').waitFor();
  for (const name of [/रूमाल/, /टोपी/, /मोज़े/]) {
    await page.getByRole('link', { name }).waitFor();
    assert.equal(await page.getByRole('link', { name }).count(), 1, 'a double tap saves once');
  }

  log('scan a barcode with the camera');
  await page.goto(`${BASE}/shop/items/add`);
  await page.getByRole('button', { name: /बारकोड स्कैन करें/ }).click();
  await page.waitForURL(/items\/new\?barcode=/);
  await page.waitForFunction((code) => document.querySelector('#barcode')?.value === code, CODE);
  await page.locator('#name').fill('बेल्ट');
  await page.locator('#sell').fill('250');
  await shot(page, '2-form');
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
