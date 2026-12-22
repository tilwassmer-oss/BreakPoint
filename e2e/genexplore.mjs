// End-to-end test of the generative design, phases 2–4: node e2e/genexplore.mjs [url] [screenshotDir]
// Example bracket, coarse grid, one share of material with three shapes (random start, distance to earlier shapes),
// coarse first then fine, overhang filter on; gallery groups, filter, comparison, "Von hier weiter", project v4.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { declineGuide } = await import('./noguide.mjs');

const url = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? '.';
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'de-DE' });
await declineGuide(page);
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('dialog', (d) => d.accept());
// extra query parameters of the given url are kept (e.g. ?lanes=1 to compare)
const extra = new URL(url).searchParams.toString();
const at = (app) => new URL(`?app=${app}` + (extra ? '&' + extra : ''), url).href;
await page.goto(at('gen'));
await page.getByRole('button', { name: 'Advanced' }).click();
// the generative design starts from nothing; this test uses a whole part as the design space
await page.locator('[data-conn-leave]').click();
await page.getByText('Beispiel laden (Wandwinkel)').click();
await page.waitForTimeout(400);
const clickAt = async (p, view) => {
  const xy = await page.evaluate(([p, view]) => {
    const v = window.breakpointViewer;
    v.viewFrom(view);
    return v.project(p);
  }, [p, view]);
  await page.waitForTimeout(300);
  await page.mouse.click(xy.x, xy.y);
  await page.waitForTimeout(200);
};
await clickAt([0, 10, 20], [-1, -0.4, 0.3]); // wall -> fixed
await page.locator('[data-load-tool="face"]').click();
await clickAt([55, 10, 40], [0.6, -1, 0.7]); // arm top
await page.getByLabel('Betrag', { exact: true }).nth(0).fill('5');
const res = {};
let printed = false;
// a study runs its proposals one after the other: idle = no running dialog for 8 s in a row
const waitIdle = async (max) => {
  const end = Date.now() + max;
  let quiet = 0;
  while (Date.now() < end) {
    quiet = (await page.locator('.run-modal-backdrop').count()) ? 0 : quiet + 1;
    if (quiet >= 8) return;
    await page.waitForTimeout(1000);
  }
  throw new Error('study did not finish');
};
process.on('exit', () => { if (!printed) console.log('PARTIAL', res, errors); });
// further settings: coarse resolution, overhang filter – printed lying on the wall face, growing towards +X
// (built upright, +Z, the long arm would overhang)
await page.locator('.gd-more > summary').click();
await page.locator('.gd-res input[type=range]').evaluate((el) => {
  el.value = '0.1';
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.locator('[data-overhang]').check();
await page.locator('[data-overhang-dir="+X"]').click();
res.overhangDir = await page.locator('[data-overhang-dir].on').getAttribute('data-overhang-dir');
// goal "Masse vorgeben": 25 % of the full design space, three shapes, coarse first then fine
await page.locator('[data-gen-targeted] > summary').click();
await page.locator('[data-gd-mode="stiff"]').click();
const full = +(await page.locator('[data-gen-full-mass]').getAttribute('data-gen-full-mass'));
res.budget = Math.round(full * 0.25 * 10) / 10;
await page.locator('[data-gen-mass]').fill(String(res.budget));
await page.locator('[data-gen-mass]').press('Enter');
await page.locator('[data-div-count="3"]').click();
res.vary = await page.locator('[data-div-vary]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-div-vary')}:${e.checked}`));
await page.locator('[data-gen-cf]').check();
res.count = await page.locator('[data-study-count]').getAttribute('data-study-count');
res.estimate = await page.locator('[data-gen-estimate]').innerText();
res.estimateS = Number(await page.locator('[data-gen-estimate]').getAttribute('data-gen-estimate'));
await page.locator('.gen-vary').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/genx-setup.png` });
const t0 = Date.now();
await page.locator('[data-study-run]').click();
await page.locator('[data-run-note]').waitFor({ timeout: 60000 });
await waitIdle(3600000);
await page.locator('.study-panel').waitFor({ timeout: 60000 });
res.seconds = Math.round((Date.now() - t0) / 1000);
await page.waitForTimeout(800);
res.cards = await page.locator('[data-study-card]').count();
res.groups = await page.locator('[data-gen-groups]').getAttribute('data-gen-groups').catch(() => null);
res.groupText = await page.locator('[data-gen-groups]').innerText().catch(() => '');
res.tags = await page.locator('.gen-tags').allInnerTexts();
res.panel = (await page.locator('.study-panel').innerText()).replace(/\n+/g, ' | ');
await page.screenshot({ path: `${out}/genx-gallery.png` });
// all proposals (groups opened)
if (await page.locator('[data-gen-all]').count()) {
  await page.locator('[data-gen-all]').click();
  res.cardsAll = await page.locator('[data-study-card]').count();
}
// filter: only best compromises, then all again
await page.locator('[data-gen-front]').check();
res.cardsFront = await page.locator('[data-study-card]').count();
await page.locator('[data-gen-front]').uncheck();
// compare the first two finished proposals
const cmp = page.locator('[data-gen-cmp]');
await cmp.nth(0).check();
await cmp.nth(1).check();
res.compare = await page.locator('[data-gen-compare]').getAttribute('data-gen-compare');
res.compareText = (await page.locator('.gen-compare').innerText()).replace(/\n+/g, ' | ');
await page.locator('.gen-compare').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/genx-compare.png` });
// "Von hier weiter" from the selected proposal with 20 % material
const before = res.cardsAll ?? res.cards;
await page.locator('[data-study-pt]').first().click();
await page.locator('[data-gen-continue]').click();
await page.locator('[data-gen-cont-value]').fill('20');
await page.locator('[data-gen-cont-value]').dispatchEvent('change');
const t1 = Date.now();
await page.locator('[data-gen-cont-run]').click();
await page.locator('[data-run-note]').waitFor({ timeout: 60000 });
await waitIdle(1800000);
await page.locator('.study-panel').waitFor({ timeout: 60000 });
res.continueSeconds = Math.round((Date.now() - t1) / 1000);
await page.waitForTimeout(800);
if (await page.locator('[data-gen-all]').count() && (await page.locator('[data-gen-all]').innerText()).includes('Alle')) await page.locator('[data-gen-all]').click();
res.cardsAfter = await page.locator('[data-study-card]').count();
res.continued = before + 1 === res.cardsAfter;
res.continueTag = (await page.locator('.gen-tags').allInnerTexts()).some((s) => s.includes('weiter von'));
// open a proposal: the overhang row in the result
await page.locator('.study-card-btn:not([disabled])').first().click();
await page.locator('.design-panel').waitFor({ timeout: 60000 });
res.overhangRow = await page.locator('[data-overhang-result]').innerText().catch(() => '');
await page.screenshot({ path: `${out}/genx-open.png` });
await page.locator('.design-panel .back').first().click();
await page.locator('.study-panel .back').first().click();
// project v4 round trip: parameters and proposals come back
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Projekt speichern' }).first().click()]);
const file = await dl.path();
await page.goto(at('check'));
await page.locator('input[type=file]').first().setInputFiles({ name: 'bracket.breakpoint', mimeType: 'application/octet-stream', buffer: require('node:fs').readFileSync(file) });
await page.waitForTimeout(1500);
res.openedIn = await page.locator('[data-app-pill]').getAttribute('data-app-pill');
await page.getByRole('button', { name: 'Advanced' }).click().catch(() => {});
res.reopenDivCount = await page.locator('[data-div-count].on').getAttribute('data-div-count').catch(() => null);
res.reopenCf = await page.locator('[data-gen-cf]').isChecked().catch(() => null);
await page.locator('[data-study-open]').click();
await page.waitForTimeout(500);
res.reopenGroups = await page.locator('[data-gen-groups]').getAttribute('data-gen-groups').catch(() => null);
res.noErrors = errors.length === 0;
printed = true;
console.log(res, errors);
await browser.close();
