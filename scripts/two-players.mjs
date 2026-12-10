// Opens two "players" in the same local Chrome (offline mode uses BroadcastChannel),
// starts a match with a bot, proposes a mod from player 2, and screenshots both.
import puppeteer from 'puppeteer-core';
const out = process.argv[2] ?? '.';
const url = 'http://localhost:5199/?sala=TEST2';
setTimeout(() => { console.log('TIMEOUT', errors); process.exit(2); }, 90000);
const browser = await puppeteer.launch({
  protocolTimeout: 20000,
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: 'new',
  args: ['--window-size=1440,900', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});
const errors = [];
const open = async () => {
  const p = await browser.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await p.goto(url);
  return p;
};
const a = await open();
await new Promise((r) => setTimeout(r, 1500));
const b = await open();
await new Promise((r) => setTimeout(r, 2500));
const roster = async (p) => p.$$eval('.pcard .nm span', (els) => els.map((e) => e.textContent));
console.log('A sees', await roster(a), '| B sees', await roster(b));
console.log('A host panel visible:', await a.$eval('#hostPanel', (e) => !e.classList.contains('hidden')));
console.log('B host panel visible:', await b.$eval('#hostPanel', (e) => !e.classList.contains('hidden')));
// host adds a bot and starts
await a.bringToFront();
await a.click('[data-bot="+"]');
await new Promise((r) => setTimeout(r, 300));
await a.click('#start');
// player B moves around
await b.bringToFront();
await b.keyboard.down('KeyD');
await new Promise((r) => setTimeout(r, 4000));
await b.keyboard.up('KeyD');
await b.keyboard.press('Space');
// B proposes a mod
await b.type('#prompt', 'todos gigantes y el piso es lava y llueven patos');
await b.keyboard.press('Enter');
await new Promise((r) => setTimeout(r, 2500));
const feed = async (p) => p.$$eval('.patch h3', (els) => els.map((e) => e.textContent));
console.log('A patches', await feed(a), '| B patches', await feed(b));
await a.bringToFront();
await new Promise((r) => setTimeout(r, 300));
await a.screenshot({ path: `${out}/mp-a.png` });
await b.bringToFront();
await b.screenshot({ path: `${out}/mp-b.png` });
// host migration: close A, B should become host and keep playing
await a.close();
await new Promise((r) => setTimeout(r, 5000));
console.log('After A left, B host panel visible:', await b.$eval('#hostPanel', (e) => !e.classList.contains('hidden')), 'phase players', await roster(b));
await b.screenshot({ path: `${out}/mp-b-host.png` });
console.log('errors:', errors.length ? errors : 'none');
await browser.close();
process.exit(0);
