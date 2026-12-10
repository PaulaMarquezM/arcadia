// Visual check: menu, PvP and PvE screens in local mode (needs `npm run dev` on :5199).
import puppeteer from 'puppeteer-core';
const out = process.argv[2] ?? '.';
setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 100000);
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new', protocolTimeout: 20000,
  args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
const errors = [];
const page = async (w, h, url) => {
  const p = await browser.newPage();
  await p.setViewport({ width: w, height: h });
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await p.goto(url);
  return p;
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const m = await page(1440, 900, 'http://localhost:5199/');
await wait(2500);
await m.screenshot({ path: `${out}/s-menu.png` });
await m.close();

// PvP with 2 bots
const a = await page(1440, 900, 'http://localhost:5199/?sala=PVP01');
await wait(1500);
await a.click('[data-map="forja"]');
await a.click('[data-bot="+"]'); await a.click('[data-bot="+"]');
await wait(200);
await a.click('#start');
await wait(4500);
await a.keyboard.down('KeyJ'); await a.keyboard.down('KeyD');
await wait(1200);
await a.keyboard.up('KeyD'); await a.keyboard.up('KeyJ');
await a.screenshot({ path: `${out}/s-pvp.png` });
await a.close();

// PvE with 1 bot
const b = await page(1440, 900, 'http://localhost:5199/?sala=PVE01');
await wait(1500);
await b.click('[data-mode="pve"]');
await wait(200);
await b.click('[data-map="jardin"]');
await b.click('[data-bot="+"]');
await wait(200);
await b.click('#start');
await wait(12000);
await b.screenshot({ path: `${out}/s-pve.png` });
await b.close();

// phone
const c = await page(390, 844, 'http://localhost:5199/?sala=MOB01');
await wait(2500);
await c.screenshot({ path: `${out}/s-mobile.png` });
console.log('errors:', errors.length ? errors.slice(0, 5) : 'none');
await browser.close();
process.exit(0);
