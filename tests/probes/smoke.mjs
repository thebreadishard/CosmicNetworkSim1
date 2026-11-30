#!/usr/bin/env node
// Behavioral smoke probe for the catalog view (issues #40, #30).
//
// Boots the app, starts the sim, samples the HUD counters and captures
// screenshots. Originally the parallel parity probe comparing both views;
// since #30 the catalog view is the only view, so this is a single-context
// smoke run used to observe HUD behavior and leave screenshot artifacts.
//
// Usage:
//   node tests/probes/smoke.mjs --duration 60 [--speed 3]
//
// Artifacts land in probe-artifacts/ (gitignored): one JSON report plus
// boot/end screenshots. probe-artifacts/ is deliberately NOT test-results/,
// which the e2e suite clears.
//
// Pitfalls this script encodes so testers do not rediscover them:
// - the sim starts paused: click the Start button when present;
// - wait for the HUD to exist before reading counters;
// - measure within ~60 sim-s per window: on long fast-forward runs the star
//   population collapses by design (star birth is inert, issue #47).

import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.PROBE_BASE_URL ?? 'http://localhost:3000';

function parseArgs(argv) {
  const args = { duration: 60, speed: 1, sample: 10, out: 'probe-artifacts', label: '' };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, '');
    if (key in args) args[key] = Number.isNaN(Number(argv[i + 1])) ? argv[i + 1] : Number(argv[i + 1]);
  }
  return args;
}

/**
 * Run the sim in a fresh browser context.
 * @param {import('@playwright/test').Browser} browser
 * @param {{label: string, durationMs: number, speed: number, sampleMs: number, outDir: string}} spec
 */
async function runView(browser, { label, durationMs, speed, sampleMs, outDir }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));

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
  return { label, speed, durationSec: Math.round(durationMs / 1000), samples, final: last, consoleErrors: errors };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const outDir = path.join(args.out, args.label || `run-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch();
  const result = await runView(browser, {
    label: 'catalog',
    durationMs: args.duration * 1000,
    speed: args.speed,
    sampleMs: args.sample * 1000,
    outDir,
  });
  await browser.close();

  const report = { base: BASE, args, results: [result] };
  const reportPath = path.join(outDir, 'probe-report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

  console.log(`--- ${result.label} (speed ${result.speed}x, ${result.durationSec}s wall) ---`);
  for (const s of result.samples) console.log(`t=${s.t}s civs=${s.civs} waves=${s.waves} conns=${s.conns}`);
  console.log(`console errors: ${result.consoleErrors.length ? result.consoleErrors.join('; ') : 'none (ok)'}`);
  console.log(`report: ${reportPath}`);
}

main().catch(e => { console.error(e); process.exit(1); });
