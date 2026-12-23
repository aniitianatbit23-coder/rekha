// Turns a setup and its limits into the policy that guard.js enforces, and into a plain report.
(function (root) {
  'use strict';
  const R = typeof module === 'object' && module.exports ? require('./engine.js') : root.Rekha;

  const namesOf = (tool) => (tool.names && tool.names.length ? tool.names : [tool.name]);
  const FORM = { order: 'code', amount: 'number', date: 'date', urgent: 'yes/no', reason: ['question', 'problem', 'request', 'other'] };

  function policy(setup, limits) {
    const view = R.apply(setup, limits);
    const agents = {};
    for (const agent of setup.agents) agents[agent.id] = {};
    for (const tool of view.tools) {
      const before = setup.tools.find((one) => one.id === tool.id);
      const rule = {};
      for (const ability of ['outside', 'private', 'out', 'act']) {
        // Limits on sources and places are enforced by the guard, so it must still know the tool has the ability.
        const kept = tool.can[ability] || (before.can[ability] && (ability === 'outside' || ability === 'out'));
        if (kept) rule[ability] = true;
      }
      if (limits.has(R.key('trusted', tool.id))) rule.sources = tool.sources || [];
      if (limits.has(R.key('allowlist', tool.id))) rule.places = tool.places || [];
      for (const name of namesOf(tool)) {
        // The same tool name may sit in two groups. Then the guard takes the stricter reading of both.
        const had = agents[tool.agent][name];
        agents[tool.agent][name] = had ? { ...had, ...rule } : rule;
      }
    }
    const links = {};
    for (const link of view.links) links[link.id] = { from: link.from, to: link.to, ...(link.kind === 'memory' ? { memory: true } : {}), ...(link.form ? { form: link.fields || FORM } : {}) };
    return { agents, links };
  }

  const api = { policy, FORM, namesOf };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.RekhaPolicy = api;
})(typeof self === 'undefined' ? this : self);
