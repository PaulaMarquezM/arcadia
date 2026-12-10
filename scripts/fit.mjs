// Checks that menu and game fit in one screen at several viewport sizes.
import puppeteer from 'puppeteer-core';
const base = process.argv[2], out = process.argv[3];
setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 150000);
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 30000 });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (p) => p.evaluate(() => {
  const vh = innerHeight, vw = innerWidth;
  const clipped = [...document.querySelectorAll('#menu > *, #game .side > *, #game .center > *, .card > *')]
    .filter((e) => e.offsetParent && e.getBoundingClientRect().bottom > vh + 1).map((e) => (e.id || e.className).toString().slice(0, 30));
  return { scroll: document.documentElement.scrollHeight > vh || document.body.scrollHeight > vh, hscroll: document.documentElement.scrollWidth > vw, clipped: clipped.slice(0, 6) };
});
for (const [w, h] of [[1920, 1080], [1440, 900], [1280, 720], [390, 844]]) {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport({ width: w, height: h });
  await p.goto(base);
  await wait(3000);
  console.log(`${w}x${h} menu`, JSON.stringify(await check(p)));
  await p.screenshot({ path: `${out}/fit-menu-${w}.png` });
  await p.goto(`${base}/?sala=ZZZ${w % 100}`.slice(0, base.length + 11));
  await wait(4000);
  console.log(`${w}x${h} game`, JSON.stringify(await check(p)));
  await p.screenshot({ path: `${out}/fit-game-${w}.png` });
  await ctx.close();
}
await browser.close();
process.exit(0);
