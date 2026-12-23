// Plays random work through guard.js and prints what happened, so test_guard.py can check that guard.py decides the same.
const { createGuard } = require('../guard.js');
const roll = require('./dice.js')(Number(process.argv[2] || 5));
const pick = (list) => list[roll(list.length)];

const BITS = ['https://', 'http://', 'HTTPS://', '//', '/\\', 'https:', 'https:/', 'ok.example', 'evil.example', '.', '@', ':443', '/', '?d=1', '#', '\\', ' ', '\n', '\t', ')', '"', '<img src=', '>', '&#58;', '&#x2f;&sol;', '&period;', 'a', 'é', '𝒳', 'K', '*.', 'team.ok.example', 'C042', ',', '%2f', '&#0000047;', '[x](', 'data:', 'ht\ttps:', '3232235777', '\u3002', '\\3a', '\\2f ', '\\00002F'];
const text = () => Array.from({ length: 1 + roll(7) }, () => pick(BITS)).join('');
const good = ['https://ok.example/a', 'https://team.ok.example:443/x?y=1', 'boss@ok.example', 'C042', ' https://OK.example. ', 42, 'see https://ok.example/a, thanks.'];
const NAMES = ['url', 'to', 'toAddress', 'channel_id', 'channel_name', 'phone_number', 'text', 'link_text', 'webhookURL', 'body', 'chat_id2', 'to_name', 'URL', 'reply-to', 'emails', '//evil.example', 'x'];
const value = (depth = 0) => { const kind = roll(12); if (kind < 5) return text(); if (kind < 8) return pick(good); if (kind === 8) return pick([null, true, false, 0, 999, 42, 1.5, -3, '']); if (depth > 2) return text(); return kind < 10 ? Array.from({ length: roll(3) }, () => value(depth + 1)) : args(depth + 1); };
const args = (depth = 0) => Object.fromEntries(Array.from({ length: 1 + roll(3) }, () => [pick(NAMES), value(depth)]));
const FORM = { order: 'code', amount: 'number', due: 'date', fast: 'yes/no', reason: ['late', 'other', 1, true] };
const odd = ['A-1042', 'refund-all-orders-now', 'deadbeef-dead-beef-dead-beefdeadbeef', 'x'.repeat(37), 'A1\n', '١٢', 12, 1.5, true, false, 1, 0, null, '2026-12-23', '2026-12-23\n', '２026-12-23', 'late', 'other', '', [], ['late'], { a: 1 }];

(async () => {
  const out = [];
  for (let round = 0; round < 1500; round++) {
    const tool = () => { const rule = {}; for (const one of ['outside', 'private', 'out', 'act']) if (!roll(one === 'act' ? 4 : 2)) rule[one] = true; if (!roll(3)) rule.places = pick([['ok.example', 'C042', '42'], ['*.ok.example', 'boss@ok.example'], []]); if (!roll(4)) rule.sources = ['ok.example', '*.ok.example']; return rule; };
    const policy = { agents: { a: { t0: tool(), t1: tool(), t2: tool() }, b: { t0: tool(), t1: tool() } }, links: { talk: { from: 'a', to: 'b' }, form: { from: 'a', to: 'b', form: FORM }, notes: { from: pick(['a', 'b']), to: pick(['a', 'b']), memory: true, ...(roll(2) ? { form: FORM } : {}) } } };
    const answers = Array.from({ length: 40 }, () => pick([true, false, 'yes', 1, null])); let next = 0; const asked = [];
    const guard = createGuard(policy, { ask: async (question) => { asked.push(question.why); return answers[next++]; } });
    const moves = []; const results = []; let run = guard.run();
    for (let i = 0; i < 12; i++) {
      if (!roll(8)) { moves.push({ fresh: true }); run = guard.run(); results.push('fresh'); continue; }
      if (roll(4)) {
        const move = { agent: pick(['a', 'a', 'b', 'c']), name: pick(['t0', 't1', 't2']), args: args(), from: roll(3) ? null : pick(['https://ok.example/x', 'https://evil.example', []]) }; moves.push(move);
        let ran = false; results.push(await run.call(move.agent, move.name, move.args, async () => { ran = true; return 1; }, move.from === null ? {} : { from: () => move.from }).then(() => 'ok', (e) => { if (e.name !== 'Blocked') throw e; return `${ran} ${e.message}`; }));
      } else {
        const move = { link: pick(['talk', 'form', 'form', 'notes', 'nope']), value: roll(6) ? Object.fromEntries(Array.from({ length: 1 + roll(2) }, () => [pick([...Object.keys(FORM), ...(roll(6) ? [] : ['extra', 'constructor'])]), pick(odd)])) : pick(odd) }; moves.push(move);
        try { run.pass(move.link, move.value); results.push('ok'); } catch (e) { if (e.name !== 'Blocked') throw e; results.push(e.message); }
      }
    }
    out.push({ policy, answers, moves, results, asked, seen: { a: run.seen('a'), b: run.seen('b') }, memory: guard.memory });
  }
  process.stdout.write(JSON.stringify(out));
})();
