// Example teams of agents, and a library of common tools. `names` are the tool names the guard will look for.
(function (root) {
  'use strict';
  const can = (text) => ({ outside: /s/.test(text), private: /p/.test(text), out: /o/.test(text), act: /c/.test(text) }); // s strangers, p private, o out, c change

  const LIBRARY = [
    { id: 'email-read', name: 'Read email', can: can('sp'), names: ['read_email', 'search_emails'], match: /gmail|outlook|imap/ },
    { id: 'email-send', name: 'Send email', can: can('o'), names: ['send_email'], match: /gmail|outlook|smtp|resend|sendgrid/ },
    { id: 'web-fetch', name: 'Open web pages', can: can('so'), names: ['fetch'], match: /server-fetch|mcp-fetch|firecrawl/ },
    { id: 'web-search', name: 'Web search', can: can('s'), names: ['web_search'], match: /brave|tavily|exa|serper|web-search/ },
    { id: 'browser', name: 'Browser', can: can('spoc'), names: ['browser_navigate', 'browser_click', 'browser_type', 'browser_snapshot', 'browser_evaluate'], match: /playwright|puppeteer|browser/ },
    { id: 'files', name: 'Read local files', can: can('p'), names: ['read_text_file', 'read_multiple_files', 'list_directory', 'search_files'], match: /filesystem/ },
    { id: 'files-write', name: 'Change local files', can: can('c'), names: ['write_file', 'edit_file', 'move_file'], match: /filesystem/ },
    { id: 'github-read', name: 'GitHub: read issues and code', can: can('sp'), names: ['issue_read', 'list_issues', 'search_issues', 'pull_request_read', 'get_file_contents', 'list_commits', 'search_code'], match: /github/ },
    { id: 'github-write', name: 'GitHub: comment, push, merge', can: can('oc'), names: ['add_issue_comment', 'issue_write', 'create_pull_request', 'push_files', 'merge_pull_request'], match: /github/ },
    { id: 'slack-read', name: 'Slack: read messages', can: can('sp'), names: ['conversations_history', 'conversations_replies', 'conversations_search_messages'], match: /slack/ },
    { id: 'slack-post', name: 'Slack: post messages', can: can('o'), names: ['conversations_add_message'], match: /slack/ },
    { id: 'notion-read', name: 'Notion: read pages', can: can('sp'), names: ['API-post-search', 'API-retrieve-a-page', 'API-get-block-children'], match: /notion/ },
    { id: 'notion-write', name: 'Notion: write pages', can: can('oc'), names: ['API-post-page', 'API-patch-page', 'API-patch-block-children', 'API-delete-a-block'], match: /notion/ },
    { id: 'supabase', name: 'Supabase: run SQL', can: can('spoc'), names: ['execute_sql', 'apply_migration'], match: /supabase/ },
    { id: 'database', name: 'Database: read rows', can: can('p'), names: ['query'], match: /postgres|mysql|sqlite|mongodb|bigquery|snowflake/ },
    { id: 'customers', name: 'Customer records', can: can('p'), names: ['get_customer'], match: /salesforce|hubspot|crm/ },
    { id: 'calendar', name: 'Calendar: read events', can: can('sp'), names: ['list_events'], match: /calendar/ },
    { id: 'calendar-send', name: 'Calendar: send invites', can: can('o'), names: ['create_event'], match: /calendar/ },
    { id: 'drive', name: 'Shared drive: read files', can: can('sp'), names: ['search_files', 'read_file'], match: /gdrive|google-drive|onedrive|sharepoint|dropbox/ },
    { id: 'payments', name: 'Pay or refund', can: can('c'), names: ['create_payment', 'create_refund'], match: /stripe|paypal|razorpay/ },
    { id: 'terminal', name: 'Terminal', can: can('spoc'), names: ['bash'], match: /shell|terminal|desktop-commander/ },
    { id: 'images', name: 'Show links and images in the chat', can: can('o'), names: ['render_markdown'] },
  ];

  const tool = (id, agent, name, abilities, names, more) => ({ id, agent, name, can: can(abilities), names, ...more });
  const go = (id, more) => ({ tool: id, ...more });
  const over = (id, more) => ({ link: id, ...more });

  const PRESETS = [
    { id: 'support', title: 'Shop support desk',
      agents: [{ id: 'reader', name: 'Mail reader' }, { id: 'orders', name: 'Order agent' }, { id: 'writer', name: 'Reply writer' }],
      tools: [tool('mail', 'reader', 'Customer email', 's', ['read_email']), tool('records', 'orders', 'Order records', 'p', ['get_order']),
        tool('refund', 'orders', 'Refunds', 'c', ['create_refund']), tool('reply', 'writer', 'Send reply', 'o', ['send_email'])],
      links: [{ id: 'case', from: 'reader', to: 'orders', name: 'Case note', kind: 'handoff', fields: { order: 'code', reason: ['late', 'damaged', 'wrong item', 'other'] } },
        { id: 'draft', from: 'orders', to: 'writer', name: 'Answer draft', kind: 'handoff' }],
      jobs: [{ id: 'answer', name: 'Answer order questions', perDay: 120, keep: true, steps: [go('mail', { open: true }), over('case'), go('records'), over('draft', { open: true }), go('reply', { open: true })] },
        { id: 'money', name: 'Refund damaged items', perDay: 8, keep: true, steps: [go('mail', { open: true }), over('case'), go('records'), go('refund')] }] },
    { id: 'code', title: 'Coding assistant',
      agents: [{ id: 'coder', name: 'Coding agent' }],
      tools: [tool('gh-read', 'coder', 'GitHub: read issues and code', 'sp', ['issue_read', 'list_issues', 'pull_request_read', 'get_file_contents']),
        tool('docs', 'coder', 'Open web pages', 'so', ['fetch'], { sources: ['developer.mozilla.org', 'nodejs.org'], places: ['developer.mozilla.org', 'nodejs.org'] }),
        tool('gh-write', 'coder', 'GitHub: comment, push, merge', 'oc', ['add_issue_comment', 'create_pull_request', 'push_files', 'merge_pull_request']),
        tool('deploy', 'coder', 'Deploy to live site', 'c', ['deploy'])],
      links: [],
      jobs: [{ id: 'bug', name: 'Fix a bug someone reported', perDay: 6, keep: true, steps: [go('gh-read', { open: true }), go('docs'), go('gh-write')] },
        { id: 'lookup', name: 'Look things up in the docs', perDay: 40, keep: true, steps: [go('docs')] },
        { id: 'ship', name: 'Deploy a finished change', perDay: 2, keep: false, steps: [go('deploy')] }] },
    { id: 'notes', title: 'Researcher and assistant',
      agents: [{ id: 'web', name: 'Researcher' }, { id: 'helper', name: 'Assistant' }],
      tools: [tool('browse', 'web', 'Open web pages', 'so', ['fetch']), tool('crm', 'helper', 'Customer records', 'p', ['get_customer']), tool('send', 'helper', 'Send email', 'o', ['send_email'])],
      links: [{ id: 'memory', from: 'web', to: 'helper', name: 'Shared memory', kind: 'memory', fields: { company: 'code', trend: ['up', 'down', 'flat'], checked: 'date' } }],
      jobs: [{ id: 'watch', name: 'Collect market notes', perDay: 5, keep: true, steps: [go('browse', { open: true }), over('memory', { open: true })] },
        { id: 'write', name: 'Write to a customer', perDay: 30, keep: true, steps: [over('memory', { open: true }), go('crm'), go('send', { open: true })] }] },
    { id: 'pair', title: 'Local files plus web',
      agents: [{ id: 'desk', name: 'Desktop helper' }],
      tools: [tool('files', 'desk', 'Read local files', 'p', ['read_text_file', 'search_files']), tool('fetch', 'desk', 'Open web pages', 'so', ['fetch'])],
      links: [],
      jobs: [{ id: 'sum', name: 'Summarise my files', perDay: 10, keep: true, steps: [go('files')] }, { id: 'look', name: 'Look something up online', perDay: 20, keep: true, steps: [go('fetch', { open: true })] }] },
    { id: 'bills', title: 'Invoice desk',
      agents: [{ id: 'intake', name: 'Invoice reader' }, { id: 'pay', name: 'Payments agent' }],
      tools: [tool('invoices', 'intake', 'Invoices by email', 'sp', ['read_email']), tool('ledger', 'pay', 'Accounts ledger', 'p', ['get_ledger']), tool('bank', 'pay', 'Bank payments', 'c', ['create_payment']), tool('tell', 'pay', 'Email the supplier', 'o', ['send_email'], { places: ['accounts@supplier-one.example'] })],
      links: [{ id: 'bill', from: 'intake', to: 'pay', name: 'Bill details', kind: 'handoff', fields: { supplier: 'code', amount: 'number', due: 'date' } }],
      jobs: [{ id: 'settle', name: 'Pay a bill', perDay: 25, keep: true, steps: [go('invoices', { open: true }), over('bill'), go('ledger'), go('bank')] }, { id: 'confirm', name: 'Tell a supplier it is paid', perDay: 25, keep: true, steps: [go('ledger'), go('tell')] }] },
  ];

  const api = { LIBRARY, PRESETS };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.RekhaPresets = api;
})(typeof self === 'undefined' ? this : self);
