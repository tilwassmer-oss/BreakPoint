// End-to-end test of the clevis bracket example in all three tools: node e2e/clevis.mjs [url] [screenshotDir]
// Strength check: the example loads with two fixed lobes and two bearing loads and is computed as it is (English UI).
// Topology optimisation: the same part and task, optimised on a coarse grid. Generative design: four connectors
// (screw bosses, pin eyes), screw access and fork gap kept free, design space above the mounting face; volume series
// on a coarse grid. E2E_SKIP=topo,gen skips tools.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { declineGuide } = await import('./noguide.mjs');

const url = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? '.';
const skip = (process.env.E2E_SKIP ?? '').split(',');
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US' });
await declineGuide(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('dialog', (d) => d.accept());
const res = {};
const counts = async () => ({ supports: await page.locator('.load.support').count(), loads: await page.locator('.load-card').count() });

// 1. strength check
await page.goto(new URL('?app=check', url).href);
await page.locator('[data-example="clevis"]').click();
await page.locator('.load-card').first().waitFor({ timeout: 20000 });
res.check = await counts();
res.check.guideClosed = (await page.locator('.guide').count()) === 0;
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/clevis-check-setup.png` });
let t0 = Date.now();
await page.getByRole('button', { name: 'Calculate', exact: true }).click();
await page.locator('.result-panel').waitFor({ timeout: 180000 });
res.check.seconds = Math.round((Date.now() - t0) / 1000);
await page.waitForTimeout(800);
await page.screenshot({ path: `${out}/clevis-check-result.png` });
res.check.verdict = (await page.locator('.verdict').innerText()).split('\n')[0];
res.check.panel = (await page.locator('.result-panel').innerText()).replace(/\n+/g, ' | ').slice(0, 400);

// 2. topology optimisation
if (!skip.includes('topo')) {
  await page.goto(new URL('?app=topo', url).href);
  await page.locator('[data-example="clevis"]').click();
  await page.locator('.load-card').first().waitFor({ timeout: 20000 });
  res.topo = await counts();
  // Essential: the default resolution, as a visitor would run it
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${out}/clevis-topo-setup.png` });
  t0 = Date.now();
  await page.getByRole('button', { name: 'Optimise shape' }).click();
  await page.locator('.design-panel').waitFor({ timeout: 1200000 });
  res.topo.seconds = Math.round((Date.now() - t0) / 1000);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/clevis-topo-result.png` });
  res.topo.panel = (await page.locator('.design-panel').innerText()).replace(/\n+/g, ' | ').slice(0, 400);
}

// 3. generative design
if (!skip.includes('gen')) {
  await page.goto(new URL('?app=gen', url).href);
  await page.locator('[data-conn-example="clevis"]').click();
  await page.locator('.load-card').first().waitFor({ timeout: 20000 });
  res.gen = await counts();
  res.gen.connectors = await page.locator('[data-conn]').count();
  res.gen.box = await page.locator('[data-box-size]').innerText().catch(() => null);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/clevis-gen-setup.png` });
  res.gen.estimate = await page.locator('[data-sweep-estimate]').getAttribute('data-sweep-estimate').catch(() => null);
  t0 = Date.now();
  await page.locator('[data-sweep-run]').click();
  await page.locator('[data-sweep-panel]').waitFor({ timeout: 60000 });
  await page.locator('[data-sweep-progress]').waitFor({ state: 'detached', timeout: 2400000 });
  res.gen.seconds = Math.round((Date.now() - t0) / 1000);
  res.gen.steps = +(await page.locator('[data-sweep-panel]').getAttribute('data-sweep-steps'));
  const st = page.locator('[data-sweep-step]');
  res.gen.step = { mass: await st.getAttribute('data-sweep-mass'), sf: await st.getAttribute('data-sweep-sf'), weak: await st.getAttribute('data-sweep-weak') };
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/clevis-gen-result.png` });
}

res.errors = errors;
console.log(JSON.stringify(res, null, 1));
await browser.close();
