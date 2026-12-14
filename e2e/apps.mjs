// End-to-end test of the three programs: node e2e/apps.mjs [url] [screenshotDir]
// Start screen with three cards; "Topologieoptimierung" and "Generatives Design" (steps, colours, Essential/Advanced);
// switching via the header; bridges from the check into both design programs and from topo into gen.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const url = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? '.';
const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'de-DE' });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const accent = () => page.locator('.app').evaluate((el) => getComputedStyle(el).getPropertyValue('--accent').trim());
const pill = () => page.locator('[data-app-pill]').getAttribute('data-app-pill');
await page.goto(url);
const res = {};
res.startCards = await page.locator('.start-card').evaluateAll((els) => els.map((e) => e.getAttribute('data-app')));
await page.screenshot({ path: `${out}/apps-start.png` });
// topology optimisation
await page.locator('[data-app=topo]').click();
res.pillTopo = await pill();
await page.getByText('Beispiel laden').click();
await page.waitForTimeout(600);
res.noGuideInTopo = (await page.locator('.guide').count()) === 0;
res.topoSteps = await page.locator('aside h2').allInnerTexts();
res.accentTopo = await accent();
res.noStudyInTopo = (await page.locator('[data-study-run]').count()) === 0;
await page.getByRole('button', { name: 'Advanced' }).click();
res.accentTopoAdv = await accent();
res.noStudyInTopoAdv = (await page.locator('[data-study-run], .study-setup').count()) === 0;
await page.screenshot({ path: `${out}/apps-topo.png` });
await page.getByRole('button', { name: 'Essential' }).click();
// bridge topo -> gen
await page.locator('.app-bridge [data-to-gen]').click();
res.bridgedTopoGen = await pill();
// generative design, Essential: goal and the number of proposals, no parameter lists
res.genSteps = await page.locator('aside h2').allInnerTexts();
res.accentGen = await accent();
res.genCounts = await page.locator('[data-gen-n]').count();
await page.locator('[data-gen-n="5"]').click();
res.genSameGoal = (await page.locator('.gen-count small').innerText()).includes('dasselbe Ziel');
res.noListsInEssential = (await page.locator('.study-setup').count()) === 0;
await page.locator('[data-gd-mode=light]').click();
res.genSfField = await page.locator('[data-gen-sf]').count();
await page.locator('[data-gd-mode=stiff]').click();
res.genMassField = await page.locator('[data-gen-mass]').count();
await page.screenshot({ path: `${out}/apps-gen.png` });
await page.getByRole('button', { name: 'Advanced' }).click();
res.accentGenAdv = await accent();
res.listsInAdvanced = (await page.locator('.study-setup').count()) === 1;
res.limits = (await page.locator('.gen-vary').innerText()).includes('keine Fertigungsregeln');
await page.screenshot({ path: `${out}/apps-gen-adv.png` });
await page.getByRole('button', { name: 'Essential' }).click();
// back to the start, the model stays; then the check with its bridges
await page.locator('[data-app-pill]').click();
res.keepsModel = await page.locator('.start p').innerText().catch(() => '');
await page.locator('[data-app=check]').click();
res.checkSteps = await page.locator('aside h2').allInnerTexts();
res.accentCheck = await accent();
res.checkBridges = await page.locator('.app-bridge .link').allInnerTexts();
await page.locator('.app-bridge [data-to-topo]').click();
res.bridgedTopo = await pill();
await page.locator('[data-app-pill]').click();
await page.locator('[data-app=check]').click();
await page.locator('.app-bridge [data-to-gen]').click();
res.bridgedGen = await pill();
// the old address still works
await page.goto(new URL('?app=gd', url).href);
res.oldAlias = await pill();
res.noErrors = errors.length === 0;
console.log(res, errors);
await browser.close();
