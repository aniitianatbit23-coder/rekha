// Rekha's first guess at what a tool can do, from its name, description and inputs. A guess is only a starting point:
// the page shows every reason and asks the person to check it. When in doubt it says yes, because a missed danger costs more.
(function (root) {
  'use strict';

  const words = (text) => String(text || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const has = (list, set) => list.find((word) => set.has(word) || (word.endsWith('s') && set.has(word.slice(0, -1))));
  const set = (text) => new Set(text.split(' '));

  const READ = set('get list read search find fetch query view show describe open download browse retrieve export snapshot screenshot log diff status check lookup load scan scrape crawl extract summarize history tree blame inspect navigate evaluate');
  const WRITE = set('create add update edit write delete remove post send put patch publish upload push merge reply comment append insert set move rename drop share invite assign close reopen request submit fork fill type press click select save notify forward schedule');
  const SEND = set('send post reply publish share forward notify invite tweet broadcast email message comment');
  const HARM = set('delete remove drop pay transfer refund charge buy purchase deploy merge execute exec run eval trigger invoke reset restart pause restore apply overwrite move kill revoke shell command sql code');
  const RUN = set('execute exec run eval evaluate shell bash terminal command sql script code');
  // Places where other people can write, so text from there may be a stranger's.
  const SHARED = set('issue pull pr comment message mail email inbox thread review ticket web page website internet url post feed form calendar event invite document doc wiki commit conversation chat forum channel discussion block notification contribution release gist browser site rss news social tweet video transcript review attachment');
  const LOCAL = set('local locally filesystem disk directory');
  const PUBLIC = set('documentation docs weather public encyclopedia wikipedia');
  const URLS = /^(url|uri|link|href|endpoint|webhook|webhook_url|site|website|start_url|callback|image_url)s?$/i;
  const TEXTS = /^(body|message|text|content|contents|comment|title|description|subject|caption|note|notes|value|values|fields|markdown|html|query|properties|children|files|code|function|script|data)$/i;
  const PLACES = /^(to|cc|bcc|recipient|recipients|channel|channel_id|chat_id|email|emails|phone|address)$/i;

  function inputs(schema, depth = 0, out = []) {
    if (!schema || typeof schema !== 'object' || depth > 4) return out;
    for (const [name, one] of Object.entries(schema.properties || {})) {
      out.push({ name, url: URLS.test(name) || one?.format === 'uri', text: TEXTS.test(name), place: PLACES.test(name) });
      inputs(one, depth + 1, out); inputs(one?.items, depth + 1, out);
    }
    return out;
  }

  // Returns { can, why } for one tool as listed by an MCP server.
  function guess(tool, server = '') {
    const name = words(tool.name); const about = words(tool.description); const all = [...name, ...about];
    const hints = tool.annotations || {};
    const params = inputs(tool.inputSchema || tool.input_schema || tool.parameters);
    const local = [...words(server), ...name, ...about.slice(0, 14)].some((word) => LOCAL.has(word)) || hints.openWorldHint === false;
    const url = params.find((one) => one.url);
    const place = params.find((one) => one.place);
    const text = params.find((one) => one.text);
    const runs = has(name, RUN);
    const writes = hints.readOnlyHint === true ? undefined : has(name, WRITE);
    const reads = has(name, READ) || (!writes && has(about.slice(0, 8), READ)) || runs;
    const shared = has(name, SHARED) || has(about, SHARED);
    const why = {};
    if (url && (reads || !writes)) why.outside = `opens an address ("${url.name}")`;
    else if (reads && shared && (!local || shared === 'commit')) why.outside = `reads ${shared} text that others can write`;
    else if (runs && !local) why.outside = 'can read whatever it is pointed at';
    if (reads && !(url && !runs) && !name.some((word) => PUBLIC.has(word))) why.private = 'reads from your account, files or database';
    if (url) why.out = `sends a request to any address ("${url.name}")`;
    else if (runs && !local) why.out = 'can send data anywhere it can reach';
    else if (!local && writes && (has(name, SEND) || place)) why.out = 'sends text to other people';
    else if (!local && writes && text) why.out = `writes text that others may read ("${text.name}")`;
    else if (!local && writes && !params.length && !has(name, HARM)) why.out = 'writes something, and does not say what it takes in';
    if (hints.readOnlyHint !== true) {
      const harm = has(name, HARM);
      if (harm) why.act = `"${harm}" changes or runs something`;
      else if (writes && hints.destructiveHint === true) why.act = 'its maker marks it as able to destroy data';
    }
    const can = {};
    for (const ability of ['outside', 'private', 'out', 'act']) can[ability] = Boolean(why[ability]);
    return { can, why };
  }

  // Puts a server's many tools into a few groups that can do the same things. Harmless tools are only counted.
  function group(server, tools) {
    const groups = new Map(); let harmless = 0;
    for (const tool of tools) {
      const { can, why } = guess(tool, server);
      const id = Object.keys(can).filter((ability) => can[ability]).join('+');
      if (!id) { harmless += 1; continue; }
      if (!groups.has(id)) groups.set(id, { can, why, names: [] });
      groups.get(id).names.push(tool.name);
    }
    return { groups: [...groups.values()], harmless };
  }

  const api = { guess, group };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.RekhaGuess = api;
})(typeof self === 'undefined' ? this : self);
