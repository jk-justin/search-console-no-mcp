#!/usr/bin/env node
// Read-only Google Search Console CLI. No dependencies, Node 18.3+.
// Run without arguments for help. Credentials live in ~/.config/gsc/, never in the project.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, writeFile, mkdir, chmod, readdir, realpath, rename, stat, rm } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

const HELP = `Read-only Google Search Console CLI

  login                      Sign in with Google (read-only scope), sets up "protect" first
  protect                    Block Claude Code from opening the credential files
  sites                      List properties, or show one with --site
  query                      Performance data for one period
  compare                    Two periods: losers, winners, new and lost rows
  switches                   Queries whose leading page changed between two periods
  briefing                   Totals of all properties, latest days against the days before
  sitemaps                   Sitemaps with errors, warnings and last download
  inspect <url> [url ...]    Index status of single URLs (quota: 2,000 per day and property)

Periods
  --start 2026-12-01 --end 2026-12-25        query
  --before START:END --after START:END       compare, switches
  --last 7                                   Last N final days (compare: against the N days before)

Data
  --site sc-domain:example.com               Exactly as printed by "sites"
  --dimensions query,page                    query page date hour country device searchAppearance
                                             brandedClassification, or "total" for one summary row
  --filter "query contains shoes"            Repeatable, all must match. Operators: equals contains
                                             notEquals notContains includingRegex excludingRegex
  --type web                                 web image video news discover googleNews webMultimodal
  --scope overall                            overall | generativeAi (AI Overviews, AI Mode; since 2026-05-18)
  --state final                              final | all (fresh, may change) | hourly_all
  --aggregation auto                         auto | byPage | byProperty | byNewsShowcasePanel

Output
  --sort clicks                              query: clicks impressions ctr position date
  --by position                              compare: position clicks impressions
  --show losers,winners                      compare: losers winners new lost
  --min 10                                   Minimum impressions (compare, switches: in both periods)
  --position 8-20                            Only rows in this position range (compare: after)
  --limit 25                                 Rows per list
  --json                                     JSON instead of tab-separated text
  --profile name                             Separate sign-in for another Google account
  --no-open                                  login: print the link instead of opening the browser
`;

const DIR = join(homedir(), '.config', 'gsc');
const CLIENT = join(DIR, 'client.json');
const SETTINGS = join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'settings.json');
const DENY = ['Read(~/.config/gsc/**)', 'Edit(~/.config/gsc/**)'];
const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const API = 'https://searchconsole.googleapis.com';
const PAGE_SIZE = 25000;
const MAX_ROWS = 100000;

// Search queries and API messages are outside text: no control or bidi characters in the output.
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (message) => { throw new Error(message); };
const text = (value) => ({ type: 'string', ...(value !== undefined && { default: value }) });
const flag = { type: 'boolean' };

let o; // parsed options
let tokenFile;

// ---------- Auth ----------

async function readJson(file, hint) {
  let raw;
  try { raw = await readFile(file, 'utf8'); } catch { fail(`${file} is missing. ${hint}`); }
  try { return JSON.parse(raw); } catch { fail(`${file} is not valid JSON.`); }
}

// Writes a complete file next to the target, then swaps it in. A crash never leaves half a file.
async function replaceFile(file, content, mode) {
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    await writeFile(temp, content, { mode, flag: 'wx' });
    await chmod(temp, mode);
    await rename(temp, file);
  } finally { await rm(temp, { force: true }); }
}

// Claude Code settings plus the deny rules that are still missing there.
async function protection() {
  let raw = '{}';
  try { raw = await readFile(SETTINGS, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  let settings;
  try { settings = JSON.parse(raw.trim() || '{}'); } catch { fail(`${SETTINGS} is not valid JSON. Nothing was changed. Fix the file, then try again.`); }
  if (!isObject(settings) || !isObject(settings.permissions ?? {})) fail(`${SETTINGS} has an unexpected structure. Nothing was changed.`);
  const deny = settings.permissions?.deny ?? [];
  if (!Array.isArray(deny)) fail(`"permissions.deny" in ${SETTINGS} is not a list. Nothing was changed.`);
  return { settings, deny, missing: DENY.filter((rule) => !deny.includes(rule)) };
}

// Adds the rules to the user's settings and keeps everything else. Runs before a token exists.
async function protect() {
  const { settings, deny, missing } = await protection();
  if (missing.length) {
    settings.permissions = { ...settings.permissions, deny: [...deny, ...missing] };
    await mkdir(dirname(SETTINGS), { recursive: true });
    // Keep a symlinked settings file (dotfiles) and its permissions.
    const target = await realpath(SETTINGS).catch(() => SETTINGS);
    const mode = await stat(target).then((f) => f.mode & 0o777, () => 0o600);
    await replaceFile(target, `${JSON.stringify(settings, null, 2)}\n`, mode);
    console.log(`Added to ${SETTINGS}: ${missing.join(', ')}`);
  }
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  await chmod(DIR, 0o700);
  for (const name of await readdir(DIR)) if (name.endsWith('.json')) await chmod(join(DIR, name), 0o600);
  console.log('Claude Code is blocked from opening the credential files.');
}

async function client() {
  const data = await readJson(CLIENT, 'Create an OAuth client of type "Desktop app" and save its JSON there.');
  return data.installed ?? fail(`${CLIENT} is not an OAuth client of type "Desktop app".`);
}

async function saveToken(token) {
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  await replaceFile(tokenFile, JSON.stringify(token), 0o600);
}

async function requestToken(params) {
  const { client_id, client_secret } = await client();
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id, client_secret, ...params }),
    redirect: 'error', signal: AbortSignal.timeout(60_000),
  });
  const data = await res.json();
  if (!res.ok) {
    fail(`Google rejected the sign-in (${data.error}). Apps in testing mode expire after 7 days. The user has to run "login" again.`);
  }
  return { ...data, expires_at: Date.now() + ((data.expires_in ?? 3600) - 60) * 1000 };
}

async function login() {
  await protect();
  const { client_id } = await client();
  const verifier = randomBytes(48).toString('base64url');
  const state = randomBytes(16).toString('base64url');
  const server = createServer();
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const redirect_uri = `http://127.0.0.1:${server.address().port}`;
  const url = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id, redirect_uri, state, scope: SCOPE, response_type: 'code',
    access_type: 'offline', prompt: 'select_account consent', code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  })}`;
  if (process.platform === 'darwin' && !o['no-open']) {
    console.log('Opening the browser. Choose the account and confirm read access.');
    execFile('open', [url]);
  } else console.log(`Open this link and confirm read access:\n${url}`);
  const code = await new Promise((ok, no) => {
    const timer = setTimeout(() => no(new Error('No sign-in within 15 minutes.')), 900_000);
    server.on('request', (req, res) => {
      let q;
      try { q = new URL(req.url, redirect_uri).searchParams; } catch { return res.writeHead(400).end(); }
      // Only Google knows the state. Everything else is ignored, the sign-in keeps waiting.
      if (q.get('state') !== state || !(q.has('code') || q.has('error'))) return res.writeHead(400).end();
      const valid = q.has('code');
      res.writeHead(valid ? 200 : 400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(valid ? 'Connected. You can close this window.' : 'Sign-in failed.');
      clearTimeout(timer);
      if (valid) ok(q.get('code'));
      else no(new Error(`Sign-in stopped: ${q.get('error')}`));
    });
  }).finally(() => { server.close(); server.closeAllConnections?.(); });
  await saveToken(await requestToken({ code, redirect_uri, code_verifier: verifier, grant_type: 'authorization_code' }));
  console.log('Connected to Google Search Console (read-only).');
}

let tokenPromise;
const accessToken = () => (tokenPromise ??= (async () => {
  if ((await protection()).missing.length) fail('The credential files are not protected yet. The user has to run "protect" once.');
  let token = await readJson(tokenFile, 'The user has to run "login" first.');
  if (Date.now() > token.expires_at) {
    token = { ...token, ...(await requestToken({ refresh_token: token.refresh_token, grant_type: 'refresh_token' })) };
    await saveToken(token);
  }
  return token.access_token;
})());

// ---------- API ----------

async function api(path, body, attempt = 1) {
  const res = await fetch(API + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(120_000),
  });
  if (res.status >= 500 && attempt < 3) {
    await new Promise((ok) => setTimeout(ok, attempt * 1500));
    return api(path, body, attempt + 1);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) fail(`Search Console API ${res.status}: ${data.error?.message ?? res.statusText}`);
  return data;
}

const site = () => o.site ?? fail('--site is missing. "sites" lists all properties.');
const sitePath = (s) => `/webmasters/v3/sites/${encodeURIComponent(s)}`;
const dims = (list = o.dimensions) => (list === 'total' ? [] : list.split(','));

function filterGroups() {
  const filters = (o.filter ?? []).map((f) => {
    const m = f.match(/^(\w+) (equals|contains|notEquals|notContains|includingRegex|excludingRegex) (.+)$/s)
      ?? fail(`Cannot read --filter "${f}". Example: "query contains shoes"`);
    return { dimension: m[1], operator: m[2], expression: m[3] };
  });
  return filters.length ? [{ filters }] : undefined;
}

// Loads all rows of one period. "raw" skips the user's filters.
async function load(s, [startDate, endDate], dimensions, { raw = false } = {}) {
  const base = {
    startDate, endDate, dimensions, type: o.type, scope: o.scope, dataState: o.state,
    aggregationType: o.aggregation, dimensionFilterGroups: raw ? undefined : filterGroups(), rowLimit: PAGE_SIZE,
  };
  const rows = [];
  let page;
  do {
    page = (await api(`${sitePath(s)}/searchAnalytics/query`, { ...base, startRow: rows.length })).rows ?? [];
    rows.push(...page);
  } while (page.length === PAGE_SIZE && rows.length < MAX_ROWS);
  if (page.length === PAGE_SIZE) note(`stopped at ${rows.length} rows, narrow the period or add --filter`);
  return rows;
}

// ---------- Periods ----------

const shift = (date, days) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

async function lastFinalDay(s) {
  const today = new Date().toISOString().slice(0, 10);
  const body = { startDate: shift(today, -14), endDate: today, dimensions: ['date'], type: o.type, dataState: 'final' };
  const { rows = [] } = await api(`${sitePath(s)}/searchAnalytics/query`, body);
  return rows.map((r) => r.keys[0]).sort().at(-1);
}

function range(value, name) {
  const m = value?.match(/^(\d{4}-\d\d-\d\d):(\d{4}-\d\d-\d\d)$/) ?? fail(`--${name} needs START:END, e.g. 2026-12-01:2026-12-07`);
  return [m[1], m[2]];
}

const lastDays = () => (/^[1-9]\d*$/.test(o.last) ? +o.last : fail('--last needs a whole number of days.'));

async function onePeriod() {
  if (!o.last) return [o.start ?? fail('--start is missing (or use --last 28).'), o.end ?? fail('--end is missing.')];
  const end = await lastFinalDay(site()) ?? fail('No final data in the last 14 days.');
  return [shift(end, 1 - lastDays()), end];
}

async function twoPeriods() {
  if (!o.last) return [range(o.before, 'before'), range(o.after, 'after')];
  const after = await onePeriod();
  return [[shift(after[0], -lastDays()), shift(after[0], -1)], after];
}

const length = ([a, b]) => (Date.parse(b) - Date.parse(a)) / 86_400_000 + 1;

function describe(before, after) {
  note(`before ${before.join(' to ')}, after ${after.join(' to ')}`);
  if (length(before) !== length(after)) note('WARNING: periods differ in length, clicks and impressions are not comparable');
  else if (length(before) % 7) note('WARNING: periods are not full weeks, weekdays may distort the result');
}

// ---------- Output ----------

const notes = [];
const note = (line) => notes.push(line);
const round = (n, digits = 1) => (n === undefined ? null : Number(n.toFixed(digits)));
const clean = (v) => (v === null || v === undefined ? '-' : String(v).replace(UNSAFE, ' '));

function print(lists) {
  if (o.json) return console.log(JSON.stringify({ notes, ...lists }, (_, v) => (typeof v === 'string' ? clean(v) : v), 1));
  notes.forEach((n) => console.log(`# ${clean(n)}`));
  for (const [name, rows] of Object.entries(lists)) {
    console.log(`\n${name} (${rows.length})`);
    if (rows.length) console.log([Object.keys(rows[0]), ...rows.map(Object.values)].map((r) => r.map(clean).join('\t')).join('\n'));
  }
}

const limit = () => (/^[1-9]\d*$/.test(o.limit) ? +o.limit : fail('--limit needs a whole number.'));
const oneOf = (value, allowed, name) => (allowed.includes(value) ? value : fail(`--${name}: ${allowed.join(', ')}`));
const named = (dimensions, keys = []) => Object.fromEntries(dimensions.map((d, i) => [d, keys[i]]));

function inPosition(row) {
  if (!o.position) return true;
  const m = o.position.match(/^(\d+)-(\d+)$/) ?? fail('--position needs a range, e.g. 8-20');
  return row.position >= +m[1] && row.position <= +m[2];
}

// Runs jobs with at most four requests at the same time.
async function pool(items, job) {
  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < items.length) { const i = next++; results[i] = await job(items[i]); }
  }));
  return results;
}

// ---------- Commands ----------

const commands = {
  login,
  protect,

  async sites() {
    const list = o.site ? [await api(sitePath(o.site))] : (await api('/webmasters/v3/sites')).siteEntry ?? [];
    print({ properties: list.map((s) => ({ property: s.siteUrl, permission: s.permissionLevel, platform: s.platformProperty?.platform })) });
  },

  async query() {
    const dimensions = dims();
    const sort = oneOf(o.sort, ['clicks', 'impressions', 'ctr', 'position', 'date'], 'sort');
    if (sort === 'date' && !dimensions.includes('date')) fail('--sort date needs the dimension date.');
    const period = await onePeriod();
    const all = (await load(site(), period, dimensions)).filter((r) => r.impressions >= +(o.min ?? 0) && inPosition(r));
    note(`${period.join(' to ')}, ${all.length} rows, sorted by ${sort}`);
    const rows = all.map((r) => ({
      ...named(dimensions, r.keys), clicks: r.clicks, impressions: r.impressions,
      ctr: round(r.ctr * 100, 2), position: round(r.position),
    }));
    rows.sort((a, b) => (sort === 'date' ? a.date.localeCompare(b.date) : sort === 'position' ? a.position - b.position : b[sort] - a[sort]));
    print({ rows: rows.slice(0, limit()) });
  },

  async compare() {
    const dimensions = dims();
    if (dimensions.some((d) => d === 'date' || d === 'hour')) fail('compare does not work with the dimensions date and hour.');
    const noPosition = o.scope === 'generativeAi' || ['discover', 'googleNews'].includes(o.type);
    const by = oneOf(o.by ?? (noPosition ? 'impressions' : 'position'), ['position', 'clicks', 'impressions'], 'by');
    if (by === 'position' && noPosition) fail('Google returns no position for this scope or type. Use --by impressions.');
    const show = o.show.split(',').map((s) => oneOf(s, ['losers', 'winners', 'new', 'lost'], 'show'));
    const min = +(o.min ?? 10);
    const [before, after] = await twoPeriods();
    const [a, b] = await Promise.all([before, after].map((p) => load(site(), p, dimensions)));
    describe(before, after);
    note(`by ${by}, at least ${min} impressions`);
    const key = (r) => (r.keys ?? []).join('\t');
    const old = new Map(a.map((r) => [key(r), r]));
    const now = new Map(b.map((r) => [key(r), r]));
    const both = [];
    for (const [k, y] of now) {
      const x = old.get(k);
      if (!x || x.impressions < min || y.impressions < min || !inPosition(y)) continue;
      // change > 0 always means "better"
      const change = by === 'position' ? x.position - y.position : y[by] - x[by];
      both.push({ change, row: {
        ...named(dimensions, y.keys), change: round(change),
        position_before: round(x.position), position_after: round(y.position),
        clicks_before: x.clicks, clicks_after: y.clicks,
        impressions_before: x.impressions, impressions_after: y.impressions,
      } });
    }
    note(`${both.length} rows are comparable. change > 0 means better`);
    const only = (from, other, visible) => [...from].filter(([k, r]) => !other.has(k) && r.impressions >= min && (!visible || inPosition(r)))
      .map(([, r]) => r).sort((x, y) => y.impressions - x.impressions)
      .map((r) => ({ ...named(dimensions, r.keys), clicks: r.clicks, impressions: r.impressions, position: round(r.position) }));
    const lists = {
      losers: () => both.filter((r) => r.change < 0).sort((x, y) => x.change - y.change).map((r) => r.row),
      winners: () => both.filter((r) => r.change > 0).sort((x, y) => y.change - x.change).map((r) => r.row),
      new: () => only(now, old, true),
      lost: () => only(old, now, false),
    };
    print(Object.fromEntries(show.map((s) => [s, lists[s]().slice(0, limit())])));
  },

  async switches() {
    const min = +(o.min ?? 10);
    const [before, after] = await twoPeriods();
    const [a, b] = await Promise.all([before, after].map((p) => load(site(), p, ['query', 'page'])));
    describe(before, after);
    note(`leading page = most impressions, query has at least ${min} impressions in both periods`);
    const group = (rows) => {
      const map = new Map();
      for (const r of rows) {
        const g = map.get(r.keys[0]) ?? { impressions: 0, pages: new Map() };
        g.impressions += r.impressions;
        g.pages.set(r.keys[1], r);
        if (!g.lead || r.impressions > g.lead.impressions) g.lead = r;
        map.set(r.keys[0], g);
      }
      return map;
    };
    const [x, y] = [group(a), group(b)];
    const rows = [];
    for (const [query, g] of y) {
      const old = x.get(query);
      if (!old || old.impressions < min || g.impressions < min || old.lead.keys[1] === g.lead.keys[1]) continue;
      const [from, to] = [old.lead.keys[1], g.lead.keys[1]];
      rows.push({
        query, old_page: from, new_page: to,
        old_page_position: `${round(old.lead.position)} > ${clean(round(g.pages.get(from)?.position))}`,
        new_page_position: `${clean(round(old.pages.get(to)?.position))} > ${round(g.lead.position)}`,
        impressions_before: old.impressions, impressions_after: g.impressions,
      });
    }
    rows.sort((p, q) => q.impressions_after - p.impressions_after);
    print({ switches: rows.slice(0, limit()) });
  },

  async briefing() {
    o.last ??= '7';
    const n = lastDays();
    const list = ((await api('/webmasters/v3/sites')).siteEntry ?? []).filter((s) => s.permissionLevel !== 'siteUnverifiedUser');
    const rows = await pool(list, async ({ siteUrl }) => {
      try {
        const end = await lastFinalDay(siteUrl);
        if (!end) return { property: siteUrl, info: 'no recent data' };
        const after = [shift(end, 1 - n), end];
        const before = [shift(end, 1 - 2 * n), shift(end, -n)];
        const [[x], [y]] = await Promise.all([before, after].map((p) => load(siteUrl, p, [], { raw: true })));
        const pct = (m) => (x?.[m] ? round(((y?.[m] ?? 0) / x[m] - 1) * 100, 0) : null);
        return {
          property: siteUrl, until: end, clicks_before: x?.clicks ?? 0, clicks_after: y?.clicks ?? 0, clicks_pct: pct('clicks'),
          impressions_before: x?.impressions ?? 0, impressions_after: y?.impressions ?? 0, impressions_pct: pct('impressions'),
          position_before: round(x?.position), position_after: round(y?.position),
        };
      } catch (e) { return { property: siteUrl, info: e.message }; }
    });
    note(`last ${n} final days against the ${n} days before`);
    if (n % 7) note('WARNING: not full weeks, weekdays may distort the result');
    rows.filter((r) => r.info).forEach((r) => note(`${r.property}: ${r.info}`));
    print({ properties: rows.filter((r) => !r.info).sort((a, b) => b.impressions_after - a.impressions_after) });
  },

  async sitemaps() {
    const { sitemap = [] } = await api(`${sitePath(site())}/sitemaps`);
    print({ sitemaps: sitemap.map((s) => ({
      path: s.path, index: Boolean(s.isSitemapsIndex), pending: Boolean(s.isPending), errors: +(s.errors ?? 0), warnings: +(s.warnings ?? 0),
      submitted_urls: (s.contents ?? []).reduce((sum, c) => sum + +(c.submitted ?? 0), 0),
      last_submitted: s.lastSubmitted, last_downloaded: s.lastDownloaded,
    })) });
  },

  async inspect(urls) {
    if (!urls.length) fail('inspect needs at least one URL.');
    if (urls.length > 50) fail('inspect takes at most 50 URLs per call.');
    const rows = await pool(urls, async (inspectionUrl) => {
      try {
        const { inspectionResult: r } = await api('/v1/urlInspection/index:inspect', { inspectionUrl, siteUrl: site(), languageCode: 'en-US' });
        const i = r.indexStatusResult ?? {};
        return {
          url: inspectionUrl, verdict: i.verdict, coverage: i.coverageState, last_crawl: i.lastCrawlTime, crawled_as: i.crawledAs,
          fetch: i.pageFetchState, robots: i.robotsTxtState, indexing: i.indexingState,
          google_canonical: i.googleCanonical, user_canonical: i.userCanonical,
          canonical_differs: Boolean(i.googleCanonical && i.userCanonical && i.googleCanonical !== i.userCanonical),
          rich_results: r.richResultsResult?.detectedItems?.map((d) => d.richResultType).join(', '),
          rich_result_issues: r.richResultsResult?.detectedItems?.flatMap((d) => d.items ?? []).reduce((sum, x) => sum + (x.issues?.length ?? 0), 0),
        };
      } catch (e) { return { url: inspectionUrl, verdict: 'ERROR', coverage: e.message }; }
    });
    print({ urls: rows });
  },
};

try {
  const { values, positionals: [name, ...rest] } = parseArgs({ allowPositionals: true, options: {
    site: text(), start: text(), end: text(), before: text(), after: text(), last: text(),
    dimensions: text('query'), filter: { type: 'string', multiple: true }, type: text('web'), scope: text('overall'),
    state: text('final'), aggregation: text('auto'), sort: text('clicks'), by: text(), show: text('losers,winners'),
    min: text(), position: text(), limit: text('25'), profile: text(), json: flag, 'no-open': flag, help: flag,
  } });
  o = values;
  if (!name || o.help) console.log(HELP);
  else {
    if (o.profile && !/^[\w-]+$/.test(o.profile)) fail('--profile: letters, digits, - and _ only.');
    if (o.min && !/^\d+$/.test(o.min)) fail('--min needs a whole number.');
    tokenFile = join(DIR, o.profile ? `token-${o.profile}.json` : 'token.json');
    const run = Object.hasOwn(commands, name) ? commands[name] : fail(`Unknown command "${name}". Run without arguments for help.`);
    if (rest.length && name !== 'inspect') fail(`Unexpected argument "${rest[0]}".`);
    await run(rest);
  }
} catch (e) {
  console.error(`Error: ${e.message.replace(UNSAFE, ' ')}`);
  process.exitCode = 1;
}
