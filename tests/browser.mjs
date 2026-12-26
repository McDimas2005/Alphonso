import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { createCanvas } from '@napi-rs/canvas';
import { jsPDF } from 'jspdf';
import { chromium } from 'playwright-core';

const baseURL = process.env.ALPHONSO_TEST_URL || 'http://127.0.0.1:3000';
const captureDir = process.env.ALPHONSO_TEST_CAPTURES;

function swatches(draw, top, elements) {
  for (let index = 0; index < 5; index++) draw.line(20, top + index * 4, 190, top + index * 4);
  for (const x of [20, 103, 190]) draw.line(x, top, x, top + 16);
  for (const [index, position] of elements.entries()) {
    const x = [45, 64, 84, 125, 146, 166][index];
    const y = top + 16 - position * 2;
    if (position === -2) draw.line(x - 3.6, y, x + 3.6, y);
    draw.note(x, y);
    draw.line(x + 2.15, y, x + 2.15, y - 12.7);
  }
}

function fixture(scan = false) {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  pdf.setProperties({ title: 'Alphonso two-part exercise' });
  if (scan) {
    const canvas = createCanvas(1260, 1782);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f4f3ed';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(6, 6);
    ctx.transform(1, .012, 0, 1, 0, -1.2);
    ctx.fillStyle = '#272626';
    ctx.strokeStyle = '#272626';
    ctx.lineWidth = .24;
    const draw = {
      line(x, y, endX, endY) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(endX, endY);
        ctx.stroke();
      },
      note(x, y) {
        ctx.beginPath();
        ctx.ellipse(x, y, 2.6, 1.45, -.3, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    swatches(draw, 57, [-2, -1, 0, 1, 2, 3]);
    pdf.addImage(canvas.toBuffer('image/png'), 'PNG', 0, 0, 210, 297);
  } else {
    pdf.setLineWidth(.23);
    pdf.setFontSize(17);
    pdf.text('Alphonso two-part exercise', 20, 38);
    const draw = { line: pdf.line.bind(pdf), note: (x, y) => pdf.ellipse(x, y, 2.6, 1.45, 'F') };
    swatches(draw, 57, [-2, -1, 0, 1, 2, 3]);
    swatches(draw, 90, [0, 1, 2, 3, 4, 5]);
  }
  return Buffer.from(pdf.output('arraybuffer'));
}

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_BIN || '/usr/bin/chromium',
  args: ['--disable-dev-shm-usage']
});
const context = await browser.newContext({
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  acceptDownloads: true, deviceScaleFactor: 1
});
const page = await context.newPage();
const failures = [];
page.on('pageerror', error => failures.push(error.message));

async function load() {
  await page.goto(baseURL);
  await page.getByRole('heading', { name: 'Staff to numbered notation.' }).waitFor();
}

async function upload(name, buffer, staffLayout) {
  await page.locator('#pdf-input').setInputFiles({ name, mimeType: 'application/pdf', buffer });
  if (staffLayout) await page.getByLabel('Staves per system').selectOption(staffLayout);
  await page.getByRole('button', { name: 'Convert score' }).click();
  await page.getByRole('heading', { name: name.replace(/\.pdf$/, ''), exact: true }).waitFor();
}

async function assertNoOverflow() {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  assert.equal(overflow, false);
}

try {
  if (captureDir) await mkdir(captureDir, { recursive: true });
  await load();
  await assertNoOverflow();
  if (captureDir) await page.screenshot({ path: captureDir + '/mobile-home.png', fullPage: true });

  await page.getByRole('button', { name: 'Open sample score' }).click();
  await page.getByRole('heading', { name: 'Morning Warm-up' }).waitFor();
  await page.getByRole('button', { name: 'Bass', exact: true }).click();
  assert.match(await page.locator('.note-event').first().getAttribute('aria-label'), /1, –/);
  await page.getByRole('button', { name: 'Convert', exact: true }).first().click();
  await upload('Choir exercise.pdf', fixture(), 'pair');
  await page.getByRole('button', { name: 'Lower staff' }).click();
  assert.match(await page.locator('.note-event').first().getAttribute('aria-label'), /5,,/);
  await page.getByRole('button', { name: 'Upper staff' }).click();
  assert.deepEqual(await page.locator('.note-event .digit').allTextContents(), ['1', '2', '3', '4', '5', '6']);
  await page.getByRole('button', { name: 'View source' }).click();
  await page.locator('#source-canvas canvas').waitFor();
  await page.getByRole('button', { name: 'Hide source' }).click();
  await page.getByRole('button', { name: /Edit measure 1, note 1/ }).click();
  await page.getByLabel('Lyric').fill('Sing');
  await page.getByRole('button', { name: 'Save note' }).click();
  await page.getByText('Sing', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Add note to measure 1' }).click();
  await page.getByRole('button', { name: 'Make rest' }).click();
  await page.getByRole('button', { name: 'Save note' }).click();
  await page.getByRole('button', { name: 'Score settings' }).click();
  await page.getByLabel('Title').fill('Choir practice');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await assertNoOverflow();
  if (captureDir) await page.screenshot({ path: captureDir + '/mobile-score.png', fullPage: true });

  for (const [action, isPdf] of [['Save PDF', true], ['Save text file', false]]) {
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    assert.equal(await page.getByLabel('Layout', { exact: true }).inputValue(), 'choir');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: action, exact: true }).click();
    const result = await download;
    const bytes = await readFile(await result.path());
    assert.match(result.suggestedFilename(), /^Choir practice/);
    if (isPdf) {
      assert.match(result.suggestedFilename(), /Choir score\.pdf$/);
      assert.match(bytes.subarray(0, 8).toString(), /^%PDF/);
      if (captureDir) await result.saveAs(captureDir + '/test-export.pdf');
    } else {
      assert.match(bytes.toString(), /1 \{Sing\} 2 3 0/);
    }
    await page.getByText('Score exported.').waitFor();
  }
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByLabel('Layout', { exact: true }).selectOption('selected');
  const partDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save PDF', exact: true }).click();
  assert.match((await partDownload).suggestedFilename(), /Upper staff - Numbered notation\.pdf$/);
  await page.getByText('Score exported.').waitFor();

  await load();
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.getByRole('button', { name: /Choir practice C major/ }).click();
  await page.getByText('Sing', { exact: true }).waitFor();

  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await load();
  await upload('Scanned exercise.pdf', fixture(true), 'single');
  assert.deepEqual(await page.locator('.note-event .digit').allTextContents(), ['1', '2', '3', '4', '5', '6']);
  await context.setOffline(false);

  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.getByRole('button', { name: 'Delete Scanned exercise' }).click();
  await page.getByRole('button', { name: 'Delete score', exact: true }).click();
  await page.getByText('Score deleted.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Delete Scanned exercise' }).count(), 0);

  const desktop = await browser.newPage({ viewport: { width: 1380, height: 940 } });
  await desktop.goto(baseURL);
  await desktop.getByRole('button', { name: 'Choose PDF' }).waitFor();
  if (captureDir) await desktop.screenshot({ path: captureDir + '/desktop-home.png', fullPage: true });
  assert.deepEqual(failures, []);
  console.log('Passed mobile and desktop layout, demo, engraved choir PDF, editing, source preview, PDF/text export, persistence, offline scan and deletion.');
} finally {
  await browser.close();
}
