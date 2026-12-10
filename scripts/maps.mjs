// Screenshot every map (canvas only, 3x) in a local room with bots.
import puppeteer from 'puppeteer-core';
const out = process.argv[2] ?? '.';
setTimeout(() => process.exit(2), 90000);
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 20000 });
const p = await browser.newPage();
await p.setViewport({ width: 1600, height: 1000 });
await p.goto('http://localhost:5199/?sala=MAPS1');
await new Promise((r) => setTimeout(r, 1500));
await p.click('[data-bot="+"]'); await p.click('[data-bot="+"]');
for (const id of ['cueva', 'forja', 'templo', 'jardin']) {
  await p.click(`[data-map="${id}"]`);
  await new Promise((r) => setTimeout(r, 1800));
  const data = await p.evaluate(() => {
    const c = document.querySelector('#screen');
    const big = document.createElement('canvas');
    big.width = c.width * 3; big.height = c.height * 3;
    const g = big.getContext('2d'); g.imageSmoothingEnabled = false;
    g.drawImage(c, 0, 0, big.width, big.height);
    return big.toDataURL('image/png').split(',')[1];
  });
  const fs = await import('node:fs');
  fs.writeFileSync(`${out}/map-${id}.png`, Buffer.from(data, 'base64'));
}
await browser.close();
process.exit(0);
