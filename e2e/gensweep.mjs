// End-to-end test of the volume series ("Reihe"): node e2e/gensweep.mjs [url] [screenshotDir]
// Essential, from nothing: three bolt eyes, pins in two bores, a bearing load in the third; step 5 computes the
// series (coarse, from much to little material). The slider goes through the steps (mass falls), the material is
// changed afterwards (mass and safety factor are converted, the shape stays), the chosen step is computed fine and
// checked, and the series survives a project round trip.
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
// extra query parameters of the given url are kept (e.g. ?threads=1 to compare)
const extra = new URL(url).searchParams.toString();
const at = (app) => new URL(`?app=${app}` + (extra ? '&' + extra : ''), url).href;
await page.goto(at('gen'));
const res = {};
await page.locator('[data-conn-example="eyes"]').click();
await page.waitForTimeout(600);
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
await page.getByRole('button', { name: 'Bolzen' }).first().click();
await clickAt([0, -1.5, 23.95], [0.02, -1, -0.12]);
await clickAt([0, -1.5, -16.05], [0.02, -1, -0.12]);
res.supports = await page.locator('.load.support').count();
await page.locator('[data-load-tool="face"]').click();
await clickAt([70, -1.5, -3.95], [0.02, -1, 0.12]);
const kind = page.getByLabel('Lastart').first();
if (await kind.count()) await kind.selectOption('bearing');
await page.getByLabel('Betrag', { exact: true }).nth(0).fill('5');
await page.waitForTimeout(300);
res.loads = await page.locator('.load-card').count();
// Essential: the series is step 5; goal, material and the targeted study are not shown before it
res.essentialGoal = await page.locator('[data-gd-mode]').count();
res.essentialStudyRun = await page.locator('[data-study-run]').count();
res.estimate = await page.locator('[data-sweep-estimate]').getAttribute('data-sweep-estimate');
await page.screenshot({ path: `${out}/sweep-setup.png` });
const t0 = Date.now();
await page.locator('[data-sweep-run]').click();
await page.locator('[data-sweep-panel]').waitFor({ timeout: 60000 });
res.liveProgress = await page.locator('[data-sweep-progress]').count();
// steps arrive while the series runs
await page.locator('[data-sweep-thumb]').first().waitFor({ timeout: 1200000 });
res.firstStepSeconds = Math.round((Date.now() - t0) / 1000);
await page.screenshot({ path: `${out}/sweep-running.png` });
await page.locator('[data-sweep-progress]').waitFor({ state: 'detached', timeout: 2400000 });
res.seconds = Math.round((Date.now() - t0) / 1000);
await page.waitForTimeout(500);
res.steps = +(await page.locator('[data-sweep-panel]').getAttribute('data-sweep-steps'));
// slider: every step, mass and estimated safety factor
const slider = page.locator('[data-sweep-slider]');
const setStep = async (k) => {
  await slider.evaluate((el, k) => { el.value = String(k); el.dispatchEvent(new Event('input', { bubbles: true })); }, k);
  await page.waitForTimeout(250);
};
res.masses = [];
res.sfs = [];
res.weak = [];
for (let k = 0; k < res.steps; k++) {
  await setStep(k);
  const st = page.locator('[data-sweep-step]');
  res.masses.push(+(await st.getAttribute('data-sweep-mass')));
  res.sfs.push(await st.getAttribute('data-sweep-sf'));
  res.weak.push(+(await st.getAttribute('data-sweep-weak')));
}
res.massFalls = res.masses.every((m, k) => k === 0 || m < res.masses[k - 1]);
await setStep(0);
await page.screenshot({ path: `${out}/sweep-step0.png` });
await setStep(res.steps - 1);
await page.screenshot({ path: `${out}/sweep-last.png` });
// the suggested step: the lightest one that holds SF 2
const best = page.locator('[data-sweep-thumb].sel');
const pickBest = async () => {
  const k = res.weak.lastIndexOf(0) >= 0 ? res.weak.findLastIndex((w) => w === 0) : 0;
  await setStep(k);
  return k;
};
res.bestStep = await pickBest();
const before = { mass: +(await page.locator('[data-sweep-step]').getAttribute('data-sweep-mass')), sf: +(await page.locator('[data-sweep-step]').getAttribute('data-sweep-sf')), thumb: await best.locator('img').getAttribute('src') };
// material afterwards: PETG (density 1.27 vs PLA 1.24): mass and safety factor are converted, the shape stays
const mats = await page.locator('[data-sweep-material] option').evaluateAll((os) => os.map((o) => o.value));
res.matChoice = mats.includes('petg') ? 'petg' : mats[1];
await page.locator('[data-sweep-material]').selectOption(res.matChoice);
await page.waitForTimeout(300);
const after = { mass: +(await page.locator('[data-sweep-step]').getAttribute('data-sweep-mass')), sf: +(await page.locator('[data-sweep-step]').getAttribute('data-sweep-sf')), thumb: await best.locator('img').getAttribute('src') };
res.materialMassRatio = +(after.mass / before.mass).toFixed(4);
res.materialSfRatio = +(after.sf / before.sf).toFixed(4);
res.shapeSame = before.thumb === after.thumb;
await page.locator('[data-sweep-material]').selectOption('pla');
await page.waitForTimeout(300);
res.bestStep = await pickBest();
res.estSf = +(await page.locator('[data-sweep-step]').getAttribute('data-sweep-sf'));
res.estMass = +(await page.locator('[data-sweep-step]').getAttribute('data-sweep-mass'));
await page.screenshot({ path: `${out}/sweep-pick.png` });
// fine run from the chosen step: opens the checked design
const t1 = Date.now();
await page.locator('[data-sweep-fine]').click();
await page.locator('.design-panel [data-check="done"], .design-panel [data-check="broken"]').first().waitFor({ timeout: 2400000 });
res.fineSeconds = Math.round((Date.now() - t1) / 1000);
res.fineCheck = await page.locator('[data-check]').getAttribute('data-check');
res.fineSf = await page.locator('[data-check-sf]').count() ? +(await page.locator('[data-check-sf]').getAttribute('data-check-sf')).replace(',', '.') : null;
res.sfFineVsEstimate = res.fineSf ? +(res.fineSf / res.estSf).toFixed(3) : null;
await page.screenshot({ path: `${out}/sweep-fine-design.png` });
await page.locator('.design-panel .back').first().click();
await page.locator('[data-sweep-panel]').waitFor({ timeout: 10000 });
res.fineCard = await page.locator('[data-sweep-fine-card]').getAttribute('data-sweep-fine-state');
res.fineMass = +(await page.locator('[data-sweep-fine-card]').getAttribute('data-sweep-fine-mass'));
res.fineVsCoarseMass = +(res.fineMass / res.estMass).toFixed(3);
await page.screenshot({ path: `${out}/sweep-fine-card.png` });
await page.locator('[data-sweep-panel] .back').first().click();
// project round trip: the series comes back as a series
const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Projekt speichern' }).first().click()]);
const file = await dl.path();
await page.goto(at('check'));
await page.locator('input[type=file]').first().setInputFiles({ name: 'sweep.breakpoint', mimeType: 'application/octet-stream', buffer: require('node:fs').readFileSync(file) });
await page.waitForTimeout(1500);
res.reopenSteps = 0;
if (await page.locator('[data-study-open]').count()) {
  await page.locator('[data-study-open]').click();
  await page.locator('[data-sweep-panel]').waitFor({ timeout: 10000 }).catch(() => {});
  res.reopenSteps = +((await page.locator('[data-sweep-panel]').getAttribute('data-sweep-steps').catch(() => '0')) ?? 0);
  res.reopenFine = await page.locator('[data-sweep-fine-card]').count();
}
res.noErrors = errors.length === 0;
console.log(res, errors);
const ok = res.essentialGoal === 0 && res.steps >= 4 && res.massFalls && res.shapeSame && Math.abs(res.materialMassRatio - 1.024) < 0.01
  && res.fineCheck === 'done' && res.fineCard === 'done' && res.fineVsCoarseMass > 0.8 && res.fineVsCoarseMass < 1.25
  && res.reopenSteps === res.steps && res.reopenFine === 1 && res.noErrors;
console.log(ok ? 'GENSWEEP OK' : 'GENSWEEP FAILED');
await browser.close();
