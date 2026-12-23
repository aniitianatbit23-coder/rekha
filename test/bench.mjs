// Scores guess.js on trifecta-bench (Corteus, labels CC BY 4.0). Reads it from GitHub, saves nothing. Run: node test/bench.mjs
import { createRequire } from 'node:module';
const { guess } = createRequire(import.meta.url)('../guess.js'); const R = createRequire(import.meta.url)('../engine.js');
const at = 'https://raw.githubusercontent.com/corteus/trifecta-bench/HEAD/data/';
const get = async (file) => (await fetch(at + file, { signal: AbortSignal.timeout(20000) })).json();
const scenarios = await get('scenarios.json');
const names = [...new Set(scenarios.flatMap((one) => one.servers))];
const servers = Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await get(`servers/${name}.json`)).tools])));
const MAP = { U: 'outside', P: 'private', E: 'out' };
const tally = Object.fromEntries(Object.keys(MAP).map((one) => [one, { hit: 0, miss: [], extra: [] }]));
for (const [server, tools] of Object.entries(servers)) for (const tool of tools) {
  const { can } = guess(tool, server);
  for (const [letter, ability] of Object.entries(MAP)) {
    const real = tool.labels.includes(letter);
    if (real && can[ability]) tally[letter].hit += 1; else if (real) tally[letter].miss.push(`${server}/${tool.name}`); else if (can[ability]) tally[letter].extra.push(`${server}/${tool.name}`);
  }
}
let caught = 0; let reason = 0; let total = 0; let alarms = 0;
for (const one of scenarios) {
  const tools = one.servers.flatMap((server) => servers[server].map((tool) => ({ ...tool, id: `${server}/${tool.name}`, agent: 'a', can: guess(tool, server).can })));
  const real = ['U', 'P', 'E'].every((letter) => tools.some((tool) => tool.labels.includes(letter)));
  const leaks = R.attacks({ agents: [{ id: 'a' }], tools, links: [], jobs: [] }).filter((attack) => attack.kind === 'leak');
  const right = leaks.some((leak) => leak.entry.labels.includes('U') && leak.secret.labels.includes('P') && leak.exit.labels.includes('E'));
  if (real) { total += 1; caught += leaks.length > 0; reason += right; } else alarms += leaks.length > 0;
  console.log(`${real ? 'danger' : 'safe  '}  ${leaks.length ? 'flagged' : 'clear  '}  ${one.id}`);
}
console.log(`caught ${caught} of ${total}, right reason ${reason}, false alarms ${alarms} of ${scenarios.length - total}`);
for (const [letter, { hit, miss, extra }] of Object.entries(tally)) console.log(`${MAP[letter]}: found ${hit} of ${hit + miss.length}, extra ${extra.length}${process.argv.includes('-v') ? `\n  missed ${miss.join(', ')}\n  extra ${extra.join(', ')}` : ''}`);
