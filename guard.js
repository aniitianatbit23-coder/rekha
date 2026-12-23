// Rekha guard. Put it between your agents and their tools. No libraries, works in Node, browsers and workers.
//
//   const guard = createGuard(policy, { ask: async (question) => person.approves(question) });
//   const run = guard.run();                                       // one per piece of work, never shared
//   const mail = await run.call('inbox', 'read_email', args, () => readEmail(args));
//   const note = run.pass('case', { order: 1042, reason: 'late' }); // hand over to the next agent
//
// It does not read messages looking for tricks. It remembers what each agent has seen in this run, and stops or asks
// before that could hurt: private data on its way out, or a change made after reading a stranger's text.
function createGuard(policy, { ask = async () => false, log = () => {}, memory = {} } = {}) {
  const kept = memory; // what shared memory may hold. Save it with that memory, or a restart forgets it
  class Blocked extends Error { constructor(message) { super(message); this.name = 'Blocked'; } }
  const stop = (message, detail) => { log({ event: 'blocked', message, ...detail }); throw new Blocked(message); };
  const own = (object, name) => (Object.prototype.hasOwnProperty.call(object || {}, name) ? object[name] : undefined);

  // Every address in the arguments: `to` where something is sent (going by the argument's name), `said` links inside any text.
  const NAMES = new Set('url urls uri uris link links href src endpoint webhook webhooks to cc bcc recipient recipients receiver receivers channel channels chat room email emails host hostname domain address addresses destination target phone server site website'.split(' '));
  function isPlace(name) {
    const words = String(name).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    while (words.length > 1 && /^(id|ids|number|[0-9]+)$/.test(words[words.length - 1])) words.pop();
    if (words.length > 1 && words[words.length - 1] === 'name' && /^(channel|room|host|domain|server|site)$/.test(words[words.length - 2])) words.pop();
    return NAMES.has(words[words.length - 1]);
  }
  const SIGNS = { colon: ':', sol: '/', bsol: '\\', period: '.', tab: '\t', newline: '\n' };
  const letter = (code) => (code < 0x110000 ? String.fromCodePoint(code) : ' ');
  const decode = (text) => text.replace(/&(?:#x0*([0-9a-f]{1,6})|#0*([0-9]{1,7})|(colon|sol|bsol|period|tab|newline));?/gi, (_, hex, dec, sign) => {
    if (sign) return SIGNS[sign.toLowerCase()];
    return letter(hex ? parseInt(hex, 16) : Number(dec));
  });
  const decodeStyle = (text) => text.replace(/\\([0-9a-f]{1,6})[ \t\r\n]?/gi, (_, hex) => letter(parseInt(hex, 16)));
  // Links as mail and chat programs see them: also without "https", with odd slashes, or written in HTML or style codes.
  function links(text) {
    const found = []; const plain = decode(text);
    for (const one of new Set([text, plain, decodeStyle(plain)])) {
      for (const start of one.matchAll(/["'=(][ \t\r\n]*(?:[\\/][\t\r\n]*[\\/]|h[\t\r\n]*t[\t\r\n]*t[\t\r\n]*p[\t\r\n]*s?[\t\r\n]*:)[\t\r\n\\/]* |[a-z][a-z0-9+.-]{0,30}:[\\/]{2}|h[\t\r\n]*t[\t\r\n]*t[\t\r\n]*p[\t\r\n]*s?[\t\r\n]*:(?=[\t\r\n]*[^ \t\r\n])|(?<![a-z0-9_./\\-])[\\/][\t\r\n]*[\\/](?=[\t\r\n]*[^ \t\r\n])/gi)) {
        found.push(one.slice(start.index, start.index + 300).split(/[ \t\r\n<>]/)[0].replace(/[)\]}"'`.,;:!?*_]+$/, '') || '//');
      }
    }
    return found;
  }
  function places(value, named = false, found = { to: [], said: [] }, depth = 0) {
    const unreadable = () => { found.said.push('//something the guard cannot read'); return found; };
    if (value === null || value === undefined) return found;
    if (depth > 40 || typeof value === 'function' || typeof value === 'symbol') return unreadable();
    if (typeof value === 'string') { if (named) found.to.push(value); else found.said.push(...links(value)); }
    else if (typeof value !== 'object') { if (named) found.to.push(String(value)); }
    else if (Array.isArray(value)) for (const one of value) places(one, named, found, depth + 1);
    else {
      const parent = Object.getPrototypeOf(value);
      if (parent !== null && Object.getPrototypeOf(parent) !== null) return unreadable();
      if (Object.prototype.toString.call(value) !== '[object Object]') return unreadable();
      for (const [name, one] of Object.entries(value)) { found.said.push(...links(name)); places(one, named || isPlace(name), found, depth + 1); }
    }
    return found;
  }
  // Deliberately strict: an address written in an unusual way is refused, because programs disagree on where it leads.
  function approved(place, list) {
    const text = String(place).replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '').toLowerCase();
    let host = '';
    if (/^([a-z][a-z0-9+.-]*:|[\\/])/.test(text)) {
      host = (/^https:\/\/([a-z0-9.-]+)(?::[0-9]+)?(?:[/?#]|$)/.exec(text) || [])[1];
      if (!host || host.length > 253) return false;
      host = host.replace(/\.$/, '');
    } else host = (/^[a-z0-9.#$&'*+=?^_`{|}~-]+@([a-z0-9.-]+)$/.exec(text) || [])[1] || '';
    return (list || []).some((one) => {
      const want = String(one).replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '').toLowerCase();
      if (!want) return false;
      return text === want || (host !== '' && (host === want || (want.startsWith('*.') && host.endsWith(want.slice(1)))));
    });
  }
  // A short ID. Words are kept out, so nobody can write "refund-all-orders" where an order number belongs.
  const isCode = (one) => typeof one === 'string' && /^[A-Za-z0-9-]{1,36}$/.test(one) && (one.replace(/[^A-Za-z]/g, '').length <= 8 || !/[g-z]/i.test(one));

  function checkForm(value, form, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) stop(`"${name}" takes a form with fixed fields, not free text`);
    const clean = {};
    for (const field of Object.keys(value)) {
      const rule = own(form, field); const one = value[field];
      if (!rule) stop(`"${name}" has no field called "${field}"`);
      const fits = Array.isArray(rule) ? rule.includes(one)
        : rule === 'number' ? typeof one === 'number' && Number.isFinite(one)
        : rule === 'yes/no' ? typeof one === 'boolean'
        : rule === 'date' ? typeof one === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(one)
        : rule === 'code' ? isCode(one) : false;
      if (!fits) stop(`"${field}" in "${name}" is not ${Array.isArray(rule) ? 'one of the allowed choices' : `a ${rule}`}`);
      clean[field] = one;
    }
    return clean;
  }

  function run() {
    const seen = {}; // per agent: words = read a stranger's text, data = holds private data, steered = both, so a stranger may choose what is sent
    const at = (agent) => { if (!own(seen, agent)) seen[agent] = { words: false, data: false, steered: false }; return seen[agent]; };
    const settle = (one) => { one.steered = one.steered || (one.words && one.data); };
    return {
      seen: (agent) => ({ ...at(agent) }),

      async call(agent, name, args, execute, { from } = {}) {
        const tool = own(own(policy.agents, agent), name);
        if (!tool) stop(`"${agent}" has no permission for "${name}"`, { agent, name });
        const me = at(agent);
        if (tool.places) {
          const going = places(args);
          if (!going.to.length) stop(`Cannot tell where "${name}" would send this`, { agent, name });
          const wrong = [...going.to.filter((place) => !approved(place, tool.places)), ...going.said.filter((link) => !/^https:/i.test(link) || !approved(link, tool.places))][0];
          if (wrong !== undefined) stop(`"${name}" may not reach ${String(wrong).slice(0, 80)}`, { agent, name });
        }
        const risky = (tool.act && me.words) || (tool.out && !tool.places && me.steered);
        if (risky) {
          const why = tool.act && me.words ? 'a stranger’s text was read earlier in this run' : 'private data and a stranger’s text have met in this run';
          const yes = await ask({ agent, tool: name, args, why });
          log({ event: 'asked', agent, tool: name, allowed: yes === true });
          if (yes !== true) stop(`Nobody approved "${name}": ${why}`, { agent, name });
        }
        // Counted before the tool runs, so a tool that fails halfway cannot slip past.
        if (tool.outside && !tool.sources) me.words = true;
        if (tool.private) me.data = true;
        settle(me);
        const result = await execute();
        if (tool.sources) {
          const origin = from ? [].concat(from(result)) : places(args).to;
          if (!origin.length || origin.some((one) => !approved(one, tool.sources))) stop(`"${name}" brought something from a source that is not trusted`, { agent, name });
        }
        log({ event: 'called', agent, tool: name });
        return result;
      },

      pass(id, value) {
        const link = own(policy.links, id);
        if (!link) stop(`There is no link called "${id}"`);
        const past = own(kept, id) || { words: false, data: false, steered: false };
        const giver = at(link.from); const taker = at(link.to);
        const given = link.form ? checkForm(value, link.form, id) : value;
        const carry = { words: !link.form && (giver.words || past.words), data: giver.data || past.data, steered: giver.steered || past.steered };
        if (link.memory) kept[id] = carry;
        taker.words = taker.words || carry.words; taker.data = taker.data || carry.data; taker.steered = taker.steered || carry.steered;
        settle(taker);
        log({ event: 'passed', link: id });
        return given;
      },
    };
  }
  return { run, Blocked, memory: kept };
}
if (typeof module === 'object' && module.exports) module.exports = { createGuard };
