import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const { chromium } = createRequire(new URL('../frontend/package.json', import.meta.url))('playwright-core');
export { assert };
export const BASE = process.env.E2E_BASE ?? 'http://localhost:4300';
export const PASSWORD = 'demo-shop-2026';
const OUT = new URL('./output/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

export async function run(name, scenario, launch = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', ...launch });
  const contexts = [];
  const problems = [];
  const open = async (options = {}) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'en-IN', timezoneId: 'Asia/Kolkata', acceptDownloads: true, ...options });
    context.setDefaultTimeout(10_000);
    contexts.push(context);
    const page = await context.newPage();
    page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
    page.on('console', (message) => {
      // Failed requests are expected while a scenario is offline.
      if (message.type() === 'error' && !/Failed to load resource|ERR_INTERNET|net::/.test(message.text())) problems.push(`console: ${message.text()}`);
    });
    return page;
  };
  const shot = async (page, label) => page.screenshot({ path: `${OUT}${name}-${label}.png` });
  const started = Date.now();
  let step = 'start';
  const log = (text) => { step = text; };
  try {
    await scenario({ open, shot, log });
    assert.deepEqual(problems, [], 'browser errors');
    console.log(`PASS ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  } catch (error) {
    console.log(`FAIL ${name} at "${step}": ${String(error.message).slice(0, 900)}\n${problems.join('\n')}`);
    for (const [i, context] of contexts.entries()) for (const page of context.pages()) await page.screenshot({ path: `${OUT}${name}-FAIL-${i}.png` }).catch(() => {});
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

export async function signIn(page, phone, password = PASSWORD) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel('Mobile number').fill(phone);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export const synced = (page) => page.getByRole('link', { name: 'Saved', exact: true }).waitFor();
export const tab = (page, name) => page.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name }).click();
