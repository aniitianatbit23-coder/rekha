// Rekha engine. Works out what a stranger could make a group of AI agents do, and the cheapest set of
// limits that stops all of it while the work you need keeps running. No AI, no network, no libraries.
//
// It never tries to spot a malicious message. It assumes the worst: any agent that has read outside text
// may do whatever that text says, with every tool it has.
//
// setup = { agents: [{ id, name }], tools: [{ id, agent, name, can: { outside, private, out, act }, what }],
//           links: [{ id, from, to, name, kind: 'handoff' | 'memory' }], jobs: [{ id, name, perDay, keep, steps: [{ tool, open, skip }|{ link, open }] }] }
//   can.outside  brings in text that strangers can write     can.out  can carry data to a place strangers can read
//   can.private  brings in private data                      can.act  can change, delete, pay or run something
//   step.open    the job must take anyone's text, or reach any address, here
//   step.skip    abilities of the tool that this job does not use, such as ['private']
(function (root) {
  'use strict';

  // Every limit the solver may use. `stops` says which ability of a tool (or link) it takes away.
  const LIMITS = {
    remove: { cost: 0.5, stops: ['outside', 'private', 'out', 'act'], label: 'Remove it' },
    trusted: { cost: 1, stops: ['outside'], label: 'Trusted sources only' },
    narrow: { cost: 1, stops: ['private'], label: 'No private data' },
    allowlist: { cost: 1, stops: ['out'], label: 'Approved places only' },
    readonly: { cost: 1, stops: ['act'], label: 'Read only' },
    form: { cost: 3, stops: ['words'], label: 'Fixed form only' },
    ask: { cost: 1, stops: ['out', 'act'], label: 'Ask a person when risky' },
  };
  const CLICK = 0.5; // one approval by a person weighs half as much as one easy change

  const key = (limit, id) => `${limit}:${id}`;
  const jobsKept = (setup) => setup.jobs.filter((job) => job.keep);

  // The limits that could be used without breaking any job that must keep running.
  function choices(setup) {
    const used = new Map();
    for (const job of jobsKept(setup)) for (const step of job.steps) {
      const id = step.tool || step.link;
      const seen = used.get(id) || { open: false, private: false, act: false };
      seen.open = seen.open || Boolean(step.open);
      for (const ability of ['private', 'act']) seen[ability] = seen[ability] || !(step.skip || []).includes(ability);
      used.set(id, seen);
    }
    const list = [];
    const add = (limit, target, kind) => list.push({ key: key(limit, target.id), limit, id: target.id, kind, cost: LIMITS[limit].cost });
    for (const tool of setup.tools) {
      const need = used.get(tool.id);
      const { can } = tool;
      // Without any job listed we cannot know what is needed, so taking a tool away would be a wild guess.
      if (!need && setup.jobs.length) add('remove', tool, 'tool');
      if (!need || !need.open) {
        if (can.outside) add('trusted', tool, 'tool');
        if (can.out) add('allowlist', tool, 'tool');
      }
      if (need && can.private && !need.private) add('narrow', tool, 'tool');
      if (need && can.act && !need.act) add('readonly', tool, 'tool');
      if (can.out || can.act) add('ask', tool, 'tool');
    }
    for (const link of setup.links) if (!used.get(link.id)?.open) add('form', link, 'link');
    return list;
  }

  // What is left of each tool and link once the limits are in place.
  function apply(setup, limits) {
    const on = (limit, id) => limits.has(key(limit, id));
    const tools = setup.tools.filter((tool) => !on('remove', tool.id)).map((tool) => ({
      ...tool,
      ask: on('ask', tool.id),
      can: {
        outside: tool.can.outside && !on('trusted', tool.id),
        private: tool.can.private && !on('narrow', tool.id),
        out: tool.can.out && !on('allowlist', tool.id),
        act: tool.can.act && !on('readonly', tool.id),
      },
    }));
    return { agents: setup.agents, tools, links: setup.links.map((link) => ({ ...link, form: on('form', link.id) })) };
  }

  // Shortest way along the links from every agent that `starts`, over links that `carries` accepts.
  function spread(view, starts, carries) {
    const from = new Map(starts.map((id) => [id, null]));
    const queue = [...from.keys()];
    while (queue.length) {
      const at = queue.shift();
      for (const link of view.links) if (link.from === at && !from.has(link.to) && carries(link)) { from.set(link.to, link); queue.push(link.to); }
    }
    return from;
  }
  function route(from, end) {
    const links = [];
    for (let link = from.get(end); link; link = from.get(link.from)) links.unshift(link);
    return links;
  }

  // Every way a stranger can win. A "leak" is private data reaching a way out after a stranger's words took hold,
  // "harm" is a stranger's words reaching a tool that changes something.
  function attacks(setup, limits = new Set(), { firstOnly = false } = {}) {
    const view = apply(setup, limits);
    const found = [];
    const words = (link) => !link.form;
    const any = () => true;
    const entries = view.tools.filter((tool) => tool.can.outside);
    const secrets = view.tools.filter((tool) => tool.can.private);
    const dataFrom = new Map(secrets.map((tool) => [tool.id, spread(view, [tool.agent], any)]));
    const onward = new Map(view.agents.map((agent) => [agent.id, spread(view, [agent.id], any)]));
    for (const entry of entries) {
      const heard = spread(view, [entry.agent], words);
      for (const tool of view.tools) {
        if (tool.ask) continue;
        if (tool.can.act && heard.has(tool.agent)) {
          found.push({ kind: 'harm', entry, exit: tool, words: route(heard, tool.agent), data: [], after: [] });
          if (firstOnly) return found;
        }
        if (!tool.can.out) continue;
        for (const secret of secrets) {
          // The agent that a stranger steers and that holds the data can be the last one, or an earlier one that passes it on.
          const data = dataFrom.get(secret.id);
          let best = null;
          for (const turned of heard.keys()) {
            if (!data.has(turned) || !onward.get(turned).has(tool.agent)) continue;
            const way = { words: route(heard, turned), data: route(data, turned), after: route(onward.get(turned), tool.agent), turned };
            way.size = way.words.length + way.data.length + way.after.length;
            if (!best || way.size < best.size) best = way;
          }
          if (best) {
            found.push({ kind: 'leak', entry, secret, exit: tool, ...best });
            if (firstOnly) return found;
          }
        }
      }
    }
    return found;
  }

  // The limits that would break one attack.
  function breaks(attack, options) {
    const hit = new Set();
    const add = (target, ability) => { for (const option of options) if (option.id === target.id && LIMITS[option.limit].stops.includes(ability)) hit.add(option); };
    add(attack.entry, 'outside');
    if (attack.secret) add(attack.secret, 'private');
    add(attack.exit, attack.kind === 'leak' ? 'out' : 'act');
    for (const link of attack.words) add(link, 'words');
    return [...hit];
  }

  // Where a stranger's words and private data can get to, at worst.
  function reach(view) {
    const heard = new Map(view.agents.map((agent) => [agent.id, false]));
    const holds = new Map(heard);
    for (const tool of view.tools) {
      if (tool.can.outside) for (const id of spread(view, [tool.agent], (link) => !link.form).keys()) heard.set(id, true);
      if (tool.can.private) for (const id of spread(view, [tool.agent], () => true).keys()) holds.set(id, true);
    }
    return { heard, holds };
  }

  // Runs every job once with the limits on, and counts how often a person would be asked.
  // Memory outlives a run, so what it may hold is taken from the worst case over all runs.
  function workload(setup, limits) {
    const view = apply(setup, limits);
    const tools = new Map(view.tools.map((tool) => [tool.id, tool]));
    const links = new Map(view.links.map((link) => [link.id, link]));
    const { heard: heardBy, holds } = reach(view);
    const rows = setup.jobs.map((job) => {
      const state = new Map(view.agents.map((agent) => [agent.id, { words: false, data: false, steered: false }]));
      const asks = [];
      let broken = null;
      for (const step of job.steps) {
        if (step.link) {
          const link = links.get(step.link);
          if (!link) { broken = broken || 'a link it needs is missing'; continue; }
          if (link.form && step.open) broken = broken || `"${link.name}" now takes a fixed form only`;
          const past = link.kind === 'memory' ? { words: heardBy.get(link.from), data: holds.get(link.from) } : { words: false, data: false };
          const a = state.get(link.from); const b = state.get(link.to);
          const steered = a.steered || (past.words && past.data);
          b.words = b.words || (!link.form && (a.words || past.words));
          b.data = b.data || a.data || past.data;
          b.steered = b.steered || steered || (b.words && b.data);
          continue;
        }
        const tool = tools.get(step.tool);
        const before = setup.tools.find((one) => one.id === step.tool);
        if (!tool) { broken = broken || `"${before ? before.name : 'a tool'}" was removed`; continue; }
        const needs = { trusted: step.open, allowlist: step.open, narrow: !(step.skip || []).includes('private'), readonly: !(step.skip || []).includes('act') };
        for (const [limit, needed] of Object.entries(needs)) if (needed && limits.has(key(limit, tool.id))) broken = broken || `"${tool.name}" is now limited: ${LIMITS[limit].label.toLowerCase()}`;
        const at = state.get(tool.agent);
        if (tool.ask && ((tool.can.act && at.words) || (tool.can.out && at.steered))) asks.push(tool.id);
        at.words = at.words || tool.can.outside;
        at.data = at.data || tool.can.private;
        at.steered = at.steered || (at.words && at.data);
      }
      return { job, asks, broken, clicks: asks.length * job.perDay };
    });
    return { rows, clicks: rows.filter((row) => row.job.keep).reduce((sum, row) => sum + row.clicks, 0) };
  }

  function costOf(setup, limits) {
    let cost = 0;
    for (const one of limits) cost += LIMITS[one.split(':')[0]].cost;
    return cost + workload(setup, limits).clicks * CLICK;
  }

  // Finds the cheapest set of limits that leaves no attack. Each branch adds one limit that breaks a remaining attack,
  // or, once safe, one that could spare people some approvals. Exact unless it runs out of time, and then it says so.
  function solve(setup, { ms = 1500, keep = new Set(), avoid = new Set() } = {}) {
    const options = choices(setup).filter((option) => !avoid.has(option.key));
    const quiet = options.filter((option) => option.limit !== 'ask');
    const stopAt = Date.now() + ms;
    const seen = new Set();
    let best = null;
    let exact = true;
    let tried = 0;
    const setup0 = (limits) => { let sum = 0; for (const one of limits) sum += LIMITS[one.split(':')[0]].cost; return sum; };
    const consider = (limits) => {
      const cost = costOf(setup, limits);
      if (!best || cost < best.cost - 1e-9 || (Math.abs(cost - best.cost) < 1e-9 && limits.size < best.limits.size)) best = { limits: new Set(limits), cost };
    };
    // A first good answer: ask a person at every risky exit that needs it.
    const first = new Set(keep);
    for (let left = attacks(setup, first, { firstOnly: true }); left.length; left = attacks(setup, first, { firstOnly: true })) {
      const option = breaks(left[0], options).sort((a, b) => (b.limit === 'ask') - (a.limit === 'ask') || a.cost - b.cost)[0];
      if (!option) return { limits: null, cost: Infinity, exact: true, tried };
      first.add(option.key);
    }
    consider(first);
    const walk = (limits) => {
      if (Date.now() > stopAt) { exact = false; return; }
      const id = [...limits].sort().join('|');
      if (seen.has(id)) return;
      seen.add(id);
      tried += 1;
      if (setup0(limits) >= best.cost - 1e-9) return;
      const left = attacks(setup, limits, { firstOnly: true });
      if (left.length) {
        for (const option of breaks(left[0], options).sort((a, b) => a.cost - b.cost)) walk(new Set(limits).add(option.key));
        return;
      }
      consider(limits);
      if (workload(setup, limits).clicks > 0) for (const option of quiet) if (!limits.has(option.key)) walk(new Set(limits).add(option.key));
    };
    walk(new Set(keep));
    // Drop anything that turned out not to be needed.
    for (const one of [...best.limits]) {
      if (keep.has(one)) continue;
      const less = new Set(best.limits); less.delete(one);
      if (!attacks(setup, less, { firstOnly: true }).length && costOf(setup, less) <= best.cost + 1e-9) best = { limits: less, cost: costOf(setup, less) };
    }
    return { ...best, exact, tried };
  }

  // A second, separate check. It does not reuse the reasoning above: it plays out every order in which the agents could
  // act, step by step, and looks at each situation that can arise.
  function check(setup, limits, { most = 60000 } = {}) {
    const view = apply(setup, limits);
    const index = new Map(view.agents.map((agent, i) => [agent.id, i]));
    const secrets = view.tools.filter((tool) => tool.can.private);
    let situations = 0;
    let complete = true;
    let bad = null;
    // One private source at a time is enough, because a leak is always of some one source.
    for (const secret of secrets.length ? secrets : [null]) {
      // Per agent: 1 = has read a stranger's words, 2 = holds the data, 4 = holds data a steered agent chose.
      const start = view.agents.map(() => 0);
      const settle = (bits) => ((bits & 3) === 3 ? bits | 4 : bits);
      const seen = new Set([start.join('')]);
      const queue = [start];
      while (queue.length && !bad) {
        if (seen.size > most) { complete = false; break; }
        const now = queue.pop();
        const push = (i, bits) => {
          const next = now.slice(); next[i] = settle(now[i] | bits);
          const id = next.join('');
          if (!seen.has(id)) { seen.add(id); queue.push(next); }
        };
        for (const tool of view.tools) {
          const i = index.get(tool.agent);
          if (!tool.ask && ((tool.can.out && now[i] & 4) || (tool.can.act && now[i] & 1))) { bad = { tool, situation: now }; break; }
          push(i, (tool.can.outside ? 1 : 0) | (secret && tool.id === secret.id ? 2 : 0));
        }
        for (const link of view.links) {
          const bits = now[index.get(link.from)];
          push(index.get(link.to), link.form ? bits & 6 : bits);
        }
      }
      situations += seen.size;
      if (bad) break;
    }
    return { safe: !bad, complete, situations, bad };
  }

  // What you would see by checking each agent alone, the way most scanners do.
  const alone = (setup) => attacks({ ...setup, links: [] });

  const api = { LIMITS, CLICK, key, choices, apply, reach, attacks, breaks, workload, costOf, solve, check, alone };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Rekha = api;
})(typeof self === 'undefined' ? this : self);
