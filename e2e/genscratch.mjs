// End-to-end test of the generative design from nothing: node e2e/genscratch.mjs [url] [screenshotDir]
// Start without a part, three bolt eyes (example), pins in two bores, a bearing load in the third, box design space,
// study on a coarse grid, project round trip; the topology optimisation offers no design space beyond the part.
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
await page.goto(new URL('?app=gen', url).href);
await page.getByRole('button', { name: 'Advanced' }).click();
const res = {};
// a new design from nothing is the default: the connector editor is there at once
res.autoScratch = await page.locator('[data-conn-add]').count() > 0;
await page.locator('[data-conn-example="eyes"]').click();
await page.waitForTimeout(600);
res.connectors = await page.locator('[data-conn]').count();
res.boxSize = await page.locator('[data-box-size]').innerText();
res.clearOn = await page.locator('[data-gd-clear]').isChecked();
res.keepNote = await page.locator('[data-gd-keep-conn]').count();
await page.screenshot({ path: `${out}/scratch-connectors.png` });

const clickAt = async (p, view) => {
  const xy = await page.evaluate(([p, view]) => {
    const v = window.breakpointViewer;
    v.viewFrom(view);
    return v.project(p);
  }, [p, view]);
  await page.waitForTimeout(300);
  await page.mouse.click(xy.x, xy.y);
  await page.waitForTimeout(250);
};
// pins: the upper inner wall of the two wall-side bores (seen from −y, slightly below)
await page.getByRole('button', { name: 'Bolzen' }).first().click();
await clickAt([0, -1.5, 23.95], [0.02, -1, -0.12]);
await clickAt([0, -1.5, -16.05], [0.02, -1, -0.12]);
res.supports = await page.locator('.load.support').count();
// load: the lower inner wall of the third bore, as a bearing load of 5 kg downwards
await page.locator('[data-load-tool="face"]').click();
await clickAt([70, -1.5, -3.95], [0.02, -1, 0.12]);
const kind = page.getByLabel('Lastart').first();
if (await kind.count()) await kind.selectOption('bearing');
await page.getByLabel('Betrag', { exact: true }).nth(0).fill('5');
await page.waitForTimeout(300);
res.loads = await page.locator('.load-card').count();
await page.locator('.gd-res input[type=range]').evaluate((el) => {
  el.value = '0.1';
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
// goal "Masse vorgeben": a budget of 25 % of the full design space, two proposals
await page.locator('[data-gen-targeted] > summary').click();
await page.locator('[data-gd-mode="stiff"]').click();
const full = +(await page.locator('[data-gen-full-mass]').getAttribute('data-gen-full-mass'));
res.budget = Math.round(full * 0.25 * 10) / 10;
const mass = page.locator('[data-gen-mass]');
await mass.fill(String(res.budget).replace('.', ','));
await mass.press('Enter');
await page.locator('[data-div-count="2"]').click();
res.count = await page.locator('[data-study-count]').getAttribute('data-study-count');
await page.screenshot({ path: `${out}/scratch-setup.png` });
const t0 = Date.now();
await page.locator('[data-study-run]').click();
await page.locator('.study-panel').waitFor({ timeout: 2400000 });
res.seconds = Math.round((Date.now() - t0) / 1000);
await page.waitForTimeout(800);
res.cards = await page.locator('[data-study-card]').count();
// every proposal holds the mass budget (the solid cut within 15 %)
res.cardMass = await page.locator('[data-study-card]').evaluateAll((els) => els.map((e) => e.getAttribute('data-mass')));
res.panel = (await page.locator('.study-panel').innerText()).replace(/\n+/g, ' | ').slice(0, 900);
await page.screenshot({ path: `${out}/scratch-gallery.png` });
await page.locator('.study-card-btn:not([disabled])').first().click();
await page.locator('.design-panel').waitFor({ timeout: 60000 });
res.design = (await page.locator('.design-panel').innerText()).replace(/\n+/g, ' | ').slice(0, 700);
res.geometry = (await page.locator('[data-geometry]').count()) === 0 ? 'exact' : await page.locator('[data-geometry]').getAttribute('data-geometry');
await page.screenshot({ path: `${out}/scratch-design.png` });
await page.locator('.design-panel .back').first().click();
await page.locator('.study-panel .back').first().click();
// project round trip: the connectors come back as editable connectors
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Projekt speichern' }).first().click()]);
const file = await dl.path();
await page.goto(new URL('?app=check', url).href);
await page.locator('input[type=file]').first().setInputFiles({ name: 'scratch.breakpoint', mimeType: 'application/octet-stream', buffer: require('node:fs').readFileSync(file) });
await page.waitForTimeout(1500);
res.openedIn = await page.locator('[data-app-pill]').getAttribute('data-app-pill');
res.reopenConnectors = await page.locator('[data-conn]').count();
res.reopenCards = 0;
if (await page.locator('[data-study-open]').count()) {
  await page.locator('[data-study-open]').click();
  res.reopenCards = await page.locator('[data-study-card]').count();
  await page.locator('.study-panel .back').first().click();
}
// the topology optimisation only removes material: no design-space choice there
await page.goto(new URL('?app=topo', url).href);
await page.getByText('Beispiel laden (Wandwinkel)').click();
await page.waitForTimeout(500);
res.topoSpaceSelect = await page.locator('#gd-space').count();
res.topoClear = await page.locator('[data-gd-clear]').count();
res.noErrors = errors.length === 0;
console.log(res, errors);
await browser.close();
