// Headless smoke test: runs full matches with bots and every kind of mod.
import { interpretLocally, RIDICULOUS_IDEAS, type ModRecord } from '../supabase/functions/_shared/mods';
import { MAPS } from '../src/game/maps';
import { HostSim, newWorld } from '../src/game/world';

let failures = 0;
const ideas = [...RIDICULOUS_IDEAS, 'piso resbaladizo', 'todos gigantes', 'patata explosiva', 'bombas al caminar', 'piso de lava', 'la lava sube', 'volver a la normalidad', 'xyzzy'];
for (const mode of ['pvp', 'pve'] as const) for (const map of MAPS) {
  const sim = new HostSim(newWorld('h', map.id), 'h');
  for (let i = 0; i < 4; i++) sim.addBot();
  sim.setMode(mode);
  sim.state.target = 3;
  sim.startMatch();
  const mods: ModRecord[] = [];
  let t = 0, rounds = 0, kills = 0, booms = 0, ended = false;
  for (let step = 0; step < 60 * 60 * 10 && !ended; step++) {
    t += 1 / 60;
    if (step % (60 * 6) === 0) {
      const idea = ideas[(step / 360) % ideas.length];
      mods.push({ id: String(step), prompt: idea, author: 't', source: 'fallback', spec: interpretLocally(idea), createdAt: Date.now() + step * 16 });
    }
    sim.tick(1 / 60, mods, Date.now() + step * 16);
    for (const ev of sim.drainEvents()) {
      if (ev.k === 'round') rounds++;
      if (ev.k === 'die') kills++;
      if (ev.k === 'boom') booms++;
    }
    for (const p of sim.state.players) if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) { failures++; console.log('NaN player', map.id); ended = true; }
    if (sim.state.phase === 'matchEnd') ended = true;
    // host migration: rebuild sim from a JSON round-trip of the snapshot every 20s
    if (step % 1200 === 0 && step > 0) {
      const snap = JSON.parse(JSON.stringify(sim.snapshot()));
      Object.assign(sim, new HostSim(snap, 'h2'));
    }
  }
  console.log(`${mode} ${map.id.padEnd(8)} stage=${sim.state.stage} outcome=${sim.state.outcome ?? '-'} lives=${sim.state.lives} threats=${Object.values(sim.state.stats).reduce((a, x) => a + x.threats, 0)} items=${Object.values(sim.state.stats).reduce((a, x) => a + x.items, 0)} rounds=${rounds} kills=${kills} booms=${booms} ents=${sim.state.ents.length} phase=${sim.state.phase} winner=${sim.state.winner ?? '-'} t=${t.toFixed(0)}s`);
  if (mode === 'pvp' && rounds === 0) { failures++; console.log('  no round finished'); }
  if (mode === 'pve' && sim.state.stage < 2) { failures++; console.log('  pve never advanced a stage'); }
}
for (const idea of ideas) {
  const s = interpretLocally(idea);
  if (!s.patchNotes.length) failures++;
}
console.log(failures ? `FAILURES: ${failures}` : 'OK');
process.exit(failures ? 1 : 0);
