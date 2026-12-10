// Measures frame rate and main-thread busy time during a match with 3 bots.
import puppeteer from 'puppeteer-core';
const base = process.argv[2];
setTimeout(() => { console.log('TIMEOUT'); process.exit(2); }, 120000);
const browser = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: 'new', protocolTimeout: 30000, args: ['--enable-gpu-rasterization'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const p = await browser.newPage();
await p.setViewport({ width: 1440, height: 900 });
await p.goto(base);
await p.waitForSelector('#create');
await wait(1000);
await p.click('#create');
await p.waitForSelector('[data-bot="+"]', { timeout: 20000 });
for (let i = 0; i < 3; i++) { await p.click('[data-bot="+"]'); await wait(150); }
await p.click('#start');
await wait(5000);
const m0 = await p.metrics();
const fps = await p.evaluate(() => new Promise((res) => {
  let n = 0; const t0 = performance.now(); const worst = [];
  let last = t0;
  const f = (t) => { n++; worst.push(t - last); last = t; if (t - t0 < 5000) requestAnimationFrame(f); else res({ fps: Math.round((n * 1000) / (t - t0)), p95: worst.sort((a, b) => a - b)[Math.floor(worst.length * 0.95)].toFixed(1) }); };
  requestAnimationFrame(f);
}));
const m1 = await p.metrics();
console.log('fps', fps.fps, 'p95 frame ms', fps.p95, '| main-thread busy %', Math.round(((m1.TaskDuration - m0.TaskDuration) / 5) * 100), '| script %', Math.round(((m1.ScriptDuration - m0.ScriptDuration) / 5) * 100), '| layout+style ms', Math.round((m1.LayoutDuration - m0.LayoutDuration + m1.RecalcStyleDuration - m0.RecalcStyleDuration) * 1000), '| nodes', m1.Nodes);
await browser.close();
process.exit(0);
