// End-to-end test of the step-by-step flow of the generative design (UI round): node e2e/genflow.mjs [url] [screenshotDir]
// From nothing by default; step 1 connectors (number fields that take an empty draft, a minus and a comma; a file with
// two objects where only one is taken over); load tools Fläche · Kreis · Punkt · Pinsel; support pick "Fläche wählen";
// step 5 goal "Stärke vorgeben" / "Masse vorgeben"; the whole-part path and back.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const { declineGuide } = await import('./noguide.mjs');
const fs = require('node:fs');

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
await page.waitForTimeout(500);
const res = {};

// step 0: from nothing is the default
res.autoScratch = (await page.locator('[data-conn-add]').count()) > 0 && (await page.locator('[data-scratch]').count()) === 0;
res.steps = (await page.locator('aside h2').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());

// step 1: a bolt eye, its position typed freely
await page.locator('[data-conn-add="eye"]').click();
await page.waitForTimeout(400);
const posX = page.locator('[data-conn="0"] [data-conn-field="posX"]');
await posX.click();
await posX.press('Control+a');
await posX.press('Backspace');
res.emptyWhileTyping = (await posX.inputValue()) === '';
await posX.type('-');
res.minusAlone = (await posX.inputValue()) === '-';
await posX.type('12,5');
await posX.press('Enter');
await page.waitForTimeout(500);
res.committed = await page.locator('[data-conn="0"] [data-conn-field="posX"]').inputValue();
// an emptied field left with Tab goes back to the last value; junk with Enter too
const px = page.locator('[data-conn="0"] [data-conn-field="posX"]');
await px.click();
await px.press('Control+a');
await px.press('Backspace');
await px.press('Tab');
await page.waitForTimeout(300);
res.emptyReverts = await page.locator('[data-conn="0"] [data-conn-field="posX"]').inputValue();
await px.click();
await px.press('Control+a');
await px.type('abc');
await px.press('Enter');
await page.waitForTimeout(300);
res.junkReverts = await page.locator('[data-conn="0"] [data-conn-field="posX"]').inputValue();
// arrow up steps by 1 at once
await px.click();
await px.press('ArrowUp');
await px.press('Enter');
await page.waitForTimeout(400);
res.arrowUp = await page.locator('[data-conn="0"] [data-conn-field="posX"]').inputValue();

// step 1: a file with two objects (touching blocks would merge, so they are apart); only the second is taken over
const box = (x0, x1) => {
  const v = [[x0,0,0],[x1,0,0],[x1,20,0],[x0,20,0],[x0,0,20],[x1,0,20],[x1,20,20],[x0,20,20]];
  const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[2,3,7],[2,7,6],[1,2,6],[1,6,5],[3,0,4],[3,4,7]];
  return f.map((t) => `facet normal 0 0 0\nouter loop\n${t.map((i) => `vertex ${v[i].join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n');
};
const two = `${out}/two-objects.stl`;
fs.writeFileSync(two, `solid two\n${box(40, 60)}\n${box(90, 110)}\nendsolid two\n`);
const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-conn-add="mesh"]').click()]);
await chooser.setFiles(two);
await page.locator('[data-conn-pick]').waitFor({ timeout: 20000 });
res.pickRows = await page.locator('[data-conn-pick-body]').count();
res.pickAllOn = (await page.locator('[data-conn-pick-body]:checked').count()) === res.pickRows;
await page.locator('[data-conn-pick-body="0"]').uncheck();
res.pickCount = await page.locator('.conn-pick .small').last().innerText();
await page.screenshot({ path: `${out}/genflow-pick.png` });
await page.locator('[data-conn-pick-apply]').click();
await page.waitForTimeout(800);
res.connectorsAfterPick = await page.locator('[data-conn]').count();
res.pickedName = (await page.locator('[data-conn="1"] strong').innerText()).trim();

// steps 2 and 3: the tools
const fest = page.getByRole('button', { name: 'Fest' }).first();
if ((await fest.getAttribute('aria-pressed')) !== 'true') await fest.click();
res.supportPick = (await page.locator('.sel-modes button').first().innerText()).trim();
res.loadTools = await page.locator('[data-load-tool]').evaluateAll((b) => b.map((x) => x.textContent.trim()));
await page.locator('[data-load-tool="circle"]').click();
res.circleField = await page.locator('[data-circle-d]').count();
await page.locator('[data-load-tool="brush"]').click();
res.brushNoModeBar = (await page.locator('.sel-modes').count()) === 0 && (await page.locator('.sel-count').count()) === 1;
await page.locator('[data-load-tool="brush"]').click();

// step 5 in Essential: the volume series, no goal before it
res.sweepStep = (await page.locator('[data-sweep-run]').count()) === 1 && (await page.locator('[data-gd-mode]').count()) === 0;
// Advanced: "Gezielt rechnen" keeps the goal (Stärke / Masse vorgeben)
await page.getByRole('button', { name: 'Advanced' }).click();
await page.locator('[data-gen-targeted] > summary').click();
res.goalButtons = await page.locator('[data-gd-mode]').allInnerTexts();
await page.locator('[data-gd-mode="light"]').click();
const sf = page.locator('[data-gen-sf]');
await sf.click();
await sf.press('Control+a');
await sf.type('2,5');
await sf.press('Enter');
await page.waitForTimeout(200);
res.sf = await page.locator('[data-gen-sf]').inputValue();
await page.locator('[data-gd-mode="stiff"]').click();
res.fullMass = Number(await page.locator('[data-gen-full-mass]').getAttribute('data-gen-full-mass'));
res.massDefault = await page.locator('[data-gen-mass]').inputValue();
res.materialInGoal = (await page.locator('.gd-goal .mat-pick').count()) === 1;
await page.locator('.gd-goal').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${out}/genflow-goal.png` });
await page.getByRole('button', { name: 'Essential' }).click();

// the whole-part path and back to "from nothing"
await page.locator('[data-conn-leave]').click();
await page.waitForTimeout(400);
res.partPath = (await page.locator('.drop').count()) === 1 && (await page.locator('[data-conn-add]').count()) === 0;
await page.locator('[data-scratch]').click();
await page.waitForTimeout(400);
res.backToScratch = (await page.locator('[data-conn-add]').count()) > 0;
res.noErrors = errors.length === 0;

const ok = res.autoScratch && res.emptyWhileTyping && res.minusAlone && res.committed === '-12.5' && res.emptyReverts === '-12.5'
  && res.junkReverts === '-12.5' && res.arrowUp === '-11.5' && res.pickRows === 2 && res.pickAllOn && res.connectorsAfterPick === 2
  && res.supportPick === 'Fläche wählen' && res.loadTools.join('|') === 'Fläche|Kreis|Punkt|Pinsel' && res.circleField === 1 && res.brushNoModeBar
  && res.goalButtons.join('|') === 'Stärke vorgeben|Masse vorgeben' && res.sf === '2.5' && res.fullMass > 0 && res.materialInGoal
  && res.sweepStep && res.partPath && res.backToScratch && res.noErrors;
console.log(JSON.stringify(res, null, 1), errors);
console.log(ok ? 'GENFLOW OK' : 'GENFLOW FAILED');
await browser.close();
process.exit(ok ? 0 : 1);
