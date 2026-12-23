const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../engine.js');

const dice = require('./dice.js');

function randomSetup(seed) {
  const roll = dice(seed * 7919 + 13);
  const agents = Array.from({ length: 1 + roll(3) }, (_, i) => ({ id: `a${i}`, name: `A${i}` }));
  const tools = Array.from({ length: 2 + roll(3) }, (_, i) => ({ id: `t${i}`, agent: agents[roll(agents.length)].id, name: `T${i}`,
    can: { outside: roll(3) === 0, private: roll(3) === 0, out: roll(3) === 0, act: roll(5) === 0 } }));
  const links = [];
  if (agents.length > 1) for (let i = 0; i < 1 + roll(2); i++) {
    const from = roll(agents.length); const to = (from + 1 + roll(agents.length - 1)) % agents.length;
    links.push({ id: `l${i}`, from: `a${from}`, to: `a${to}`, name: `L${i}`, kind: roll(2) ? 'handoff' : 'memory' });
  }
  const jobs = Array.from({ length: roll(3) }, (_, i) => ({ id: `j${i}`, name: `J${i}`, perDay: 1 + roll(6), keep: roll(4) > 0,
    steps: Array.from({ length: 1 + roll(3) }, () => (links.length && roll(4) === 0 ? { link: links[roll(links.length)].id, open: roll(2) === 0 } : { tool: tools[roll(tools.length)].id, open: roll(2) === 0, skip: ['private', 'act'].filter(() => roll(3) === 0) })) }));
  return { agents, tools, links, jobs };
}
const subsets = (list) => Array.from({ length: 2 ** list.length }, (_, bits) => new Set(list.filter((_, i) => bits & (1 << i)).map((one) => one.key)));

test('the two separate checks agree on 4,000 random setups, with random limits', () => {
  let leaky = 0;
  for (let seed = 1; seed <= 4000; seed++) {
    const setup = randomSetup(seed); const roll = dice(seed);
    const limits = new Set(R.choices(setup).filter(() => roll(4) === 0).map((one) => one.key));
    const found = R.attacks(setup, limits).length > 0; const second = R.check(setup, limits);
    assert.equal(second.complete, true);
    assert.equal(found, !second.safe, `seed ${seed}`);
    leaky += found;
  }
  assert.ok(leaky > 400 && leaky < 3600, `a fair mix, got ${leaky}`);
});

test('the answer is really the cheapest: compared with trying every combination', () => {
  let compared = 0;
  for (let seed = 1; compared < 250 && seed < 4000; seed++) {
    const setup = randomSetup(seed); const options = R.choices(setup);
    if (options.length > 11 || !R.attacks(setup).length) continue;
    const cheapest = Math.min(...subsets(options).filter((limits) => !R.attacks(setup, limits, { firstOnly: true }).length).map((limits) => R.costOf(setup, limits)));
    const answer = R.solve(setup, { ms: 20000 });
    assert.equal(answer.exact, true);
    assert.ok(Math.abs(answer.cost - cheapest) < 1e-9, `seed ${seed}: ${answer.cost} but ${cheapest} is possible`);
    compared += 1;
  }
  assert.equal(compared, 250);
});

test('every answer is safe, keeps every needed job, and has nothing to spare', () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const setup = randomSetup(seed); const { limits } = R.solve(setup, { ms: 5000 });
    assert.equal(R.check(setup, limits).safe, true, `seed ${seed}`);
    for (const row of R.workload(setup, limits).rows) if (row.job.keep) assert.equal(row.broken, null, `seed ${seed}: ${row.broken}`);
  }
});

const pair = { agents: [{ id: 'a', name: 'Helper' }], links: [], jobs: [], tools: [
  { id: 'files', agent: 'a', name: 'Read files', can: { private: true } },
  { id: 'fetch', agent: 'a', name: 'Open any web page', can: { outside: true, out: true } }] };
test('local files plus web fetch is caught', () => {
  const [only, ...rest] = R.attacks(pair);
  assert.equal(rest.length, 0);
  assert.deepEqual([only.kind, only.entry.id, only.secret.id, only.exit.id], ['leak', 'fetch', 'files', 'fetch']);
});

const team = { agents: [{ id: 'web', name: 'Researcher' }, { id: 'ops', name: 'Assistant' }],
  links: [{ id: 'notes', from: 'web', to: 'ops', name: 'Shared notes', kind: 'memory' }], jobs: [],
  tools: [{ id: 'browse', agent: 'web', name: 'Browse', can: { outside: true } }, { id: 'crm', agent: 'ops', name: 'CRM', can: { private: true } }, { id: 'mail', agent: 'ops', name: 'Mail', can: { out: true } }] };
test('two agents that are each safe alone can leak together', () => {
  assert.equal(R.alone(team).length, 0);
  const [leak] = R.attacks(team);
  assert.deepEqual(leak.words.map((link) => link.id), ['notes']);
});

test('a fixed form does not help when the steered agent already holds the data', () => {
  const setup = { ...team, tools: [...team.tools, { id: 'hr', agent: 'web', name: 'HR files', can: { private: true } }] };
  const left = R.attacks(setup, new Set(['form:notes']));
  assert.deepEqual(left.map((one) => one.secret.id), ['hr']);
});

test('without any job listed, no tool is taken away', () => {
  const { limits } = R.solve(pair);
  assert.ok(limits.size && ![...limits].some((one) => one.startsWith('remove')));
  assert.equal(R.check(pair, limits).safe, true);
});
