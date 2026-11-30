import { test, expect } from '@playwright/test';
import { PNG } from 'pngjs';

// This test assumes the following selectors:
// - Start/Pause: #play-pause-btn
// - Hide Waves: #toggle-waves-btn
// - Hide Supernovae: #toggle-supernovae-btn
// - Stats: #active-stars, #connection-count
// - Canvas: #canvas
// - Stop: #play-pause-btn (toggles to ▶️ Start when stopped)

function parseIntFromSelector(text: string) {
  return parseInt(text.replace(/[^\d]/g, ''), 10);
}

test('galaxy simulation visual flow', async ({ page }) => {
  // Kleinere sterrenpopulatie voor deze test: de test checkt de visuele flow
  // (groene verbindingen), niet de schaal. Met de vaste-quantumstappen (#41)
  // loopt de sim bij lage fps trager dan wall-clock, dus wachten we op
  // sim-state in plaats van vaste tijden.
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    const key = 'cosmicNetworkSimSettings';
    const stored = JSON.parse(localStorage.getItem(key) || '{}');
    stored.maxStars = 3000;
    stored.activationChance = 0.02; // more civs → connections form quickly
    localStorage.setItem(key, JSON.stringify(stored));
  });
  await page.goto('http://localhost:3000');

  // 1. Always click start to ensure simulation runs
  const playPauseBtn = page.locator('#play-pause-btn');
  await playPauseBtn.click();

  // 2. Klik direct op Hide supernovae
  await page.click('#toggle-supernovae-btn');
  await page.waitForTimeout(500);

  // 3. Zoom nog iets verder uit aan het begin
  const canvas = page.locator('#canvas');
  await canvas.hover();
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(1000);

  // 4. Wacht tot eerste sterren actief zijn
  await page.waitForFunction(() => {
    const el = document.getElementById('active-stars');
    return el && parseInt(el.textContent || '0', 10) > 0;
  }, null, { timeout: 10000 });
  await expect(page.locator('#active-stars')).not.toHaveText('0');


  // 5. Wacht tot er enkele verbindingen zijn (conditie i.p.v. vaste 30s)
  await page.waitForFunction(() => {
    const el = document.getElementById('connection-count');
    return el && parseInt(el.textContent || '0', 10) >= 30;
  }, null, { timeout: 60000 });

  // 6. Hide radio waves
  await page.click('#toggle-waves-btn');
  await page.waitForTimeout(1000);

  // 7. Wacht tot verbindingen blijven groeien
  const initialConnections = parseInt(await page.locator('#connection-count').textContent() || '0', 10);
  await page.waitForFunction((init) => {
    const el = document.getElementById('connection-count');
    return el && parseInt(el.textContent || '0', 10) > init;
  }, initialConnections, { timeout: 10000 });

  // 8. Check op groene verbindingslijn vóór het uitzoomen (na uitzoomen vallen
  // lijnen onder de connection-LOD pixel-drempel en is de check flaky)
  const greenCheckBuffer = await canvas.screenshot();
  const greenPng = PNG.sync.read(greenCheckBuffer);
  let foundGreen = false;
  for (let y = 0; y < greenPng.height; y++) {
    for (let x = 0; x < greenPng.width; x++) {
      const idx = (greenPng.width * y + x) << 2;
      const r = greenPng.data[idx];
      const g = greenPng.data[idx + 1];
      const b = greenPng.data[idx + 2];
      // Detect "groen-dominant" pixel (door blending/opacity/antialiasing)
      if (g > 100 && g > r * 1.5 && g > b * 1.5) {
        foundGreen = true;
        break;
      }
    }
    if (foundGreen) break;
  }
  expect(foundGreen).toBeTruthy();

  // 9. Zoom verder uit voor de multi-galaxy screenshot
  await canvas.hover();
  await page.mouse.wheel(0, 700);
  await page.waitForTimeout(1000);

  // 10. Pauzeer de simulatie vóór screenshot
  await playPauseBtn.click();
  await page.waitForTimeout(500);
  await expect(playPauseBtn).toHaveText(/Start/);

  // 11. Screenshot van multi-galaxy situatie
  const screenshotBuffer = await canvas.screenshot();
  await test.info().attach('canvas-multi-galaxy', {
    body: screenshotBuffer,
    contentType: 'image/png',
  });

  // 12. Start de simulatie weer
  await playPauseBtn.click();
  await page.waitForTimeout(500);
});
