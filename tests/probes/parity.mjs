#!/usr/bin/env node
// Shared behavioral probe for both views (issues #40, #38).
//
// Boots the app in the requested view(s), starts the sim, samples the HUD
// counters and captures screenshots. Catalog and procedural runs execute in
// parallel browser contexts so a full comparison costs one run window, not two.
//
// Usage:
//   node tests/probes/parity.mjs --view both --duration 60
//   node tests/probes/parity.mjs --view catalog --duration 65 --speed 3
//
// Artifacts land in probe-artifacts/ (gitignored): one JSON report plus
// screenshots per view. probe-artifacts/ is deliberately NOT test-results/,
// which the e2e suite clears.
//
// Pitfalls this script encodes so testers do not rediscover them:
// - settings persist as one JSON object under localStorage key
//   'cosmicNetworkSimSettings'; boot into a view by seeding {"catalogView": ...}
//   before page load (Object.assign-merged over defaults);
// - the sim starts paused: click the Start button when present;
// - wait for the HUD to exist before reading counters.

import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.PROBE_BASE_URL ?? 'http://localhost:3000';

function parseArgs(argv) {
  const args = { view: 'both', duration: 60, speed: 1, sample: 10, out: 'probe-artifacts', label: '' };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    if (key in args) args[key] = Number.isNaN(Number(argv[i + 1])) ? argv[i + 1] : Number(argv[i + 1]);
  }
  return args;
}

/**
 * Run one view to completion in a fresh browser context.
 * @param {import('@playwright/test').Browser} browser
 * @param {{catalogView: boolean, label: string, durationMs: number, speed: number, sampleMs: number, outDir: string}} spec
 */
async function runView(browser, { catalogView, label, durationMs, speed, sampleMs, outDir }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));

  await page.addInitScript(catalog => {
    localStorage.setItem('cosmicNetworkSimSettings', JSON.stringify({ catalogView: catalog }));
  }, catalogView);
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });

  // The HUD proves the app booted; the sim may still be paused.
  await page.waitForSelector('#active-stars', { timeout: 15000 });
  await page.waitForTimeout(2000);
  await page.screenshot({ path: path.join(outDir, `${label}-boot.png`) });

  const start = page.locator('button:has-text("Start")').first();
  if (await start.count()) await start.click();
  if (speed !== 1) {
    await page.locator('#speed-slider').fill(String(speed));
  }

  const samples = [];
  const readStats = () => page.evaluate(() => ({
    stars: document.getElementById('star-count')?.textContent ?? null,
    civs: document.getElementById('active-stars')?.textContent ?? null,
    waves: document.getElementById('wave-count')?.textContent ?? null,
    conns: document.getElementById('connection-count')?.textContent ?? null,
  }));
  samples.push({ t: 0, ...(await readStats()) });

  const t0 = Date.now();
  while (Date.now() - t0 < durationMs) {
    await page.waitForTimeout(Math.min(sampleMs, durationMs - (Date.now() - t0)));
    samples.push({ t: Math.round((Date.now() - t0) / 1000), ...(await readStats()) });
  }

  await page.screenshot({ path: path.join(outDir, `${label}-end.png`) });
  await context.close();

  const last = samples[samples.length - 1];
  return { label, catalogView, speed, durationSec: Math.round(durationMs / 1000), samples, final: last, consoleErrors: errors };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const views = args.view === 'both' ? ['catalog', 'procedural'] : [args.view];
  if (views.some(v => v !== 'catalog' && v !== 'procedural')) {
    console.error('--view must be catalog | procedural | both');
    process.exit(2);
  }

  const outDir = path.join(args.out, args.label || `run-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch();
  const specs = views.map(v => ({
    catalogView: v === 'catalog',
    label: v,
    durationMs: args.duration * 1000,
    speed: args.speed,
    sampleMs: args.sample * 1000,
    outDir,
  }));
  // Both views in parallel contexts (issue #38): one wall-clock window for a
  // full comparison. Two contexts max, per the CPU-contention caveat.
  const results = await Promise.all(specs.map(s => runView(browser, s)));
  await browser.close();

  const report = { base: BASE, args, results };
  const reportPath = path.join(outDir, 'probe-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

  for (const r of results) {
    console.log(`--- ${r.label} (speed ${r.speed}x, ${r.durationSec}s wall) ---`);
    for (const s of r.samples) console.log(`t=${s.t}s civs=${s.civs} waves=${s.waves} conns=${s.conns}`);
    console.log(`console errors: ${r.consoleErrors.length ? r.consoleErrors.join('; ') : 'none (ok)'}`);
  }
  console.log(`report: ${reportPath}`);
}

main().catch(e => { console.error(e); process.exit(1); });
