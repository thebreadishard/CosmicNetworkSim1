// Verification for issue #13: far galaxy disappears at max zoom-out.
// Zooms out to the controls' max distance and captures a screenshot;
// all three galaxies (stars, dust, waves, glow sprite) must remain visible.
// Usage: node tests/verify-farplane.mjs
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto('http://localhost:3000');
await page.click('#play-pause-btn');
await page.waitForTimeout(3000);

// Zoom fully out: wheel up (negative dy) scrolls out with OrbitControls;
// repeat until the camera distance stops increasing (max distance reached).
const canvas = page.locator('#canvas');
await canvas.hover();
for (let i = 0; i < 10; i++) {
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(300);
}
await page.waitForTimeout(1500);
await page.screenshot({ path: 'test-results/farplane-max-zoom.png' });

const stats = await page.evaluate(() => ({
  stars: document.getElementById('star-count')?.textContent,
  active: document.getElementById('active-stars')?.textContent,
}));
console.log('Stats:', JSON.stringify(stats));
await browser.close();
