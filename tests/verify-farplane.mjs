// Verification for issue #13: far galaxy disappears at max zoom-out.
// Zooms out to the controls' max distance, asserts the camera actually
// reached it, and captures a screenshot; all three galaxies (stars, dust,
// waves, glow sprite) must remain visible in that screenshot.
// Usage: node tests/verify-farplane.mjs  (dev server on localhost:3000)
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto('http://localhost:3000');
await page.click('#play-pause-btn');
await page.waitForTimeout(3000);

// Wheel down (positive dy) dollies out with OrbitControls; repeat until the
// camera stops moving (max distance reached).
const canvas = page.locator('#canvas');
await canvas.hover();
for (let i = 0; i < 10; i++) {
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(300);
}
await page.waitForTimeout(1500);
await page.screenshot({ path: 'test-results/farplane-max-zoom.png' });

const pos = await page.evaluate(() => {
  const text = document.getElementById('camera-pos')?.textContent ?? '';
  return text.split(',').map((v) => parseFloat(v.trim()));
});
if (pos.length !== 3 || pos.some((v) => !Number.isFinite(v))) {
  console.error(`FAIL: could not parse camera position "${pos}"`);
  process.exit(1);
}
const dist = Math.hypot(pos[0], pos[1], pos[2]);
// controlsMaxDistance is 5000; OrbitControls settles just above it.
if (dist < 4900) {
  console.error(`FAIL: camera only reached distance ${dist.toFixed(0)}, max zoom-out not reached`);
  process.exit(1);
}
console.log(`OK: camera at distance ${dist.toFixed(0)} (max ~5000); check farplane-max-zoom.png shows all 3 galaxies`);
await browser.close();
