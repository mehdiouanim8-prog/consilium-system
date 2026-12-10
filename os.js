// Consilium Command Center API. Mounted inside the authenticated /api/admin/ namespace (session + origin already verified).
const T = {
  prospects: { cols: ['name','company','role','email','phone','country','linkedin','source','stage','value_mad','notes'], req: 'name', order: "CASE WHEN stage IN ('LOST','NOT_INTERESTED') THEN 1 ELSE 0 END, updated_at DESC", del: false },
  invoices: { cols: ['client','number','amount_mad','status','issued_at','due_at','paid_at','notes'], req: 'client', order: 'issued_at DESC', del: true },
  expenses: { cols: ['label','category','amount_mad','spent_at'], req: 'label', order: 'spent_at DESC', del: true }
  ,activities: { cols: ['prospect_id','kind','body'], req: 'body', order: 'created_at DESC', del: false },
  contracts: { cols: ['title','party','value_mad','status','start_at','end_at','notes'], req: 'title', order: 'created_at DESC', del: true },
  staff: { cols: ['name','role','email','phone','salary_mad','status','start_at','notes'], req: 'name', order: 'created_at DESC', del: true }
};
const BUCKETS = new Set(['minute', 'hour', 'day', 'week', 'month']);
const out = (data, status = 200) => new Response(JSON.stringify({ ok: true, ...data }), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
const bad = (message, status = 400) => new Response(JSON.stringify({ ok: false, code: 'BAD_REQUEST', message }), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0; };

export async function handleCommand(request, env, url, path, method) {
  const m = path.match(/^\/api\/admin\/cc\/(summary|feed|find|connections|connect|disconnect|app-creds|meta-page|send-email|activities|contracts|staff|prospects|invoices|expenses)(?:\/([^/]+))?(?:\/(delete))?$/);
  if (!m) return null;
  const [, name, id, action] = m;
  if (name === 'summary' && method === 'GET') return summary(env, url);
  if (name === 'feed' && method === 'GET') return feed(env, url);
  if (name === 'find' && method === 'POST') return find(request, env);
  if (name === 'connections' && method === 'GET') return connections(env);
  if (['connect', 'disconnect', 'app-creds', 'meta-page'].includes(name) && method === 'POST') return connAction(request, env, name);
  if (name === 'send-email' && method === 'POST') return sendEmail(request, env);
  const t = T[name];
  if (!t) return null;
  const q = (sql, ...p) => env.DB.prepare(sql).bind(...p);
  if (method === 'GET' && !id) {
    const pid = url.searchParams.get('pid');
    const rows = (pid && name === 'activities'
      ? await q(`SELECT * FROM activities WHERE prospect_id = ? ORDER BY created_at DESC LIMIT 200`, pid).all()
      : await q(`SELECT * FROM ${name} ORDER BY ${t.order} LIMIT 1000`).all()).results;
    return out({ rows });
  }
  if (method !== 'POST') return bad('Unsupported method.', 405);
  if (action === 'delete') {
    if (!t.del) return bad('Prospects are never deleted; change their stage instead.', 403);
    await q(`DELETE FROM ${name} WHERE id = ?`, id).run();
    return out({});
  }
  let body;
  try { body = await request.json(); } catch { return bad('Invalid JSON.'); }
  const rows = Array.isArray(body.rows) ? body.rows.slice(0, 1000) : [body];
  const now = new Date().toISOString();
  let saved = 0;
  for (const r of rows) {
    if (!r || !String(r[t.req] || '').trim()) continue;
    const vals = t.cols.map((c) => (c.endsWith('_mad') ? num(r[c]) : String(r[c] ?? '').slice(0, 5000)));
    if (name === 'prospects' && !vals[8]) vals[8] = 'NEW';
    if (name === 'invoices' && !vals[3]) vals[3] = 'DRAFT';
    if (name === 'invoices' && !vals[4]) vals[4] = now;
    if (name === 'expenses' && !vals[3]) vals[3] = now;
    try {
      if (id && rows.length === 1) {
        const sets = t.cols.map((c) => `${c} = ?`).join(', ') + (name === 'prospects' ? ', updated_at = ?' : '');
        await q(`UPDATE ${name} SET ${sets} WHERE id = ?`, ...vals, ...(name === 'prospects' ? [now] : []), id).run();
      } else {
        const extra = name === 'prospects' ? [now, now] : [now];
        const cols = t.cols.concat(name === 'prospects' ? ['created_at', 'updated_at'] : ['created_at']);
        await q(`INSERT INTO ${name} (id, ${cols.join(', ')}) VALUES (?${', ?'.repeat(cols.length)})`, crypto.randomUUID(), ...vals, ...extra).run();
      }
      saved++;
    } catch { return bad('A value was rejected (check stage/status spelling).', 422); }
  }
  return out({ saved });
}

async function sendEmail(request, env) {
  let b; try { b = await request.json(); } catch { return bad('Invalid JSON.'); }
  const to = String(b.to || '').trim(), subject = String(b.subject || '').trim().slice(0, 300), html = String(b.html || '').slice(0, 50000);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to) || !subject || !html) return bad('Recipient, subject and message are required.');
  const text = html.replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, '');
  let res;
  if (env.BREVO_API_KEY && env.BREVO_FROM_EMAIL) {
    res = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ sender: { email: env.BREVO_FROM_EMAIL, name: env.BREVO_FROM_NAME || 'Consilium' }, to: [{ email: to }], subject, htmlContent: html, textContent: text }) });
  } else if (env.RESEND_API_KEY && env.RESEND_FROM_EMAIL) {
    res = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: env.RESEND_FROM_EMAIL, to: [to], subject, html, text }) });
  } else return bad('No email provider is configured on the server.', 503);
  if (!res.ok) return bad(`The email provider rejected the message (${res.status}).`, 502);
  const now = new Date().toISOString();
  if (b.prospect_id) {
    await env.DB.prepare('INSERT INTO activities (id, prospect_id, kind, body, created_at) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), String(b.prospect_id), 'EMAIL', `Sent: ${subject}`, now).run();
    await env.DB.prepare("UPDATE prospects SET stage = 'CONTACTED', updated_at = ? WHERE id = ? AND stage = 'NEW'").bind(now, String(b.prospect_id)).run();
  }
  return out({ sent: true });
}


const iso = (x) => { try { const d = new Date(x); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); } catch { return ''; } };
async function upsertItem(env, i) {
  await env.DB.prepare(`INSERT INTO feed_items (platform, ref, kind, author, text, url, impressions, clicks, likes, comments, shares, occurred_at, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (platform, ref) DO UPDATE SET text = excluded.text, impressions = excluded.impressions, clicks = excluded.clicks, likes = excluded.likes, comments = excluded.comments, shares = excluded.shares, fetched_at = excluded.fetched_at`)
    .bind(i.platform, String(i.ref), i.kind || 'post', String(i.author || '').slice(0, 120), String(i.text || '').slice(0, 2000), /^https:\/\//.test(i.url || '') ? i.url : '', num(i.impressions), num(i.clicks), num(i.likes), num(i.comments), num(i.shares), i.occurred_at || '', new Date().toISOString()).run();
}

const EU = encodeURIComponent;
const metaVersion = (env) => { const v = String(env.META_GRAPH_VERSION || 'v27.0').trim().replace(/^v/i, ''); return /^\d+\.\d+$/.test(v) ? `v${v}` : 'v27.0'; };
const linkedinVersion = (env) => { const v = String(env.LINKEDIN_VERSION || '202611').replace(/[^0-9]/g, ''); return /^\d{6}$/.test(v) ? v : '202611'; };
const keyOf = async (env) => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode('cc-vault:' + (env.CC_SECRET || env.ADMIN_PASSWORD || ''))), 'AES-GCM', false, ['encrypt', 'decrypt']);
const seal = async (env, o) => { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(env), new TextEncoder().encode(JSON.stringify(o)))); return btoa(String.fromCharCode(...iv, ...ct)); };
const unseal = async (env, s) => { try { const b = Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, await keyOf(env), b.slice(12)))); } catch { return null; } };
const getC = async (env, k) => { const r = (await env.DB.prepare('SELECT data FROM connections WHERE key = ?').bind(k).all()).results[0]; return r ? unseal(env, r.data) : null; };
const setC = async (env, k, o) => { await env.DB.prepare('INSERT INTO connections (key, data, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').bind(k, await seal(env, o), new Date().toISOString()).run(); };
async function appCreds(env, p) {
  const d = (await getC(env, 'app:' + p)) || {};
  if (p === 'meta') return { id: d.id || env.META_APP_ID, secret: d.secret || env.META_APP_SECRET };
  if (p === 'linkedin') return { id: d.id || env.LINKEDIN_CLIENT_ID, secret: d.secret || env.LINKEDIN_CLIENT_SECRET };
  return { key: d.key || env.APOLLO_API_KEY };
}
async function webhookToken(env) {
  if (env.META_VERIFY_TOKEN) return env.META_VERIFY_TOKEN;
  let w = await getC(env, 'webhook');
  if (!w) { w = { token: [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('') }; await setC(env, 'webhook', w); }
  return w.token;
}
const b64u = (s) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const stateKey = (env) => (env.CC_SECRET || env.ADMIN_PASSWORD || '') + ':state';
const signState = async (env, o) => { const p = b64u(JSON.stringify(o)); return p + '.' + await hmac(stateKey(env), p); };
async function readState(env, s) {
  const [p, sig] = String(s || '').split('.');
  if (!p || !sig || sig !== await hmac(stateKey(env), p)) return null;
  try { const o = JSON.parse(atob(p.replace(/-/g, '+').replace(/_/g, '/'))); const age = Date.now() - Number(o.t); return Number.isFinite(age) && age >= -30000 && age < 600000 ? o : null; } catch { return null; }
}
async function connections(env) {
  const [meta, li, tok, am, al, ap] = await Promise.all([getC(env, 'conn:meta'), getC(env, 'conn:linkedin'), webhookToken(env), appCreds(env, 'meta'), appCreds(env, 'linkedin'), appCreds(env, 'apollo')]);
  return out({ meta: { app: !!(am.id && am.secret), connected: !!meta, pages: (meta?.pages || []).map((p) => ({ id: p.id, name: p.name, ig: p.ig_user || '' })), active: meta?.active || '' },
    linkedin: { app: !!(al.id && al.secret), connected: !!li, orgs: li?.orgs || [], active: li?.active || '', expires: li?.expires_at || '' }, apollo: { ready: !!ap.key }, webhook: { token: tok } });
}
async function connAction(request, env, action) {
  let b; try { b = await request.json(); } catch { return bad('Invalid JSON.'); }
  const p = String(b.platform || '');
  if (action === 'meta-page') {
    const m = await getC(env, 'conn:meta');
    if (!m || !m.pages.some((x) => x.id === b.id)) return bad('Unknown page.');
    m.active = b.id; await setC(env, 'conn:meta', m);
    await env.DB.prepare("DELETE FROM feed_items WHERE platform IN ('facebook','instagram','messenger')").run();
    return out({});
  }
  if (!['meta', 'linkedin', 'apollo'].includes(p)) return bad('Unknown platform.');
  if (action === 'app-creds') {
    const rec = p === 'apollo' ? { key: String(b.key || '').trim() } : { id: String(b.id || '').trim(), secret: String(b.secret || '').trim() };
    if (!Object.values(rec).every(Boolean)) return bad('All fields are required.');
    await setC(env, 'app:' + p, rec); return out({});
  }
  if (action === 'disconnect') { await env.DB.prepare('DELETE FROM connections WHERE key = ?').bind(p === 'apollo' ? 'app:apollo' : 'conn:' + p).run(); return out({}); }
  const origin = request.headers.get('Origin') || '', app = await appCreds(env, p);
  if (!origin) return bad('Missing origin.');
  if (!app.id || !app.secret) return bad('Save the app credentials first.');
  const state = await signState(env, { p, o: origin, t: Date.now() }), redirect = `${origin}/api/oauth/${p}/callback`;
  const url = p === 'meta'
    ? `https://www.facebook.com/${metaVersion(env)}/dialog/oauth?client_id=${EU(app.id)}&redirect_uri=${EU(redirect)}&state=${EU(state)}&response_type=code&scope=${EU('pages_show_list,pages_read_engagement,pages_messaging,pages_manage_metadata,instagram_basic,instagram_manage_messages,instagram_manage_insights')}`
    : `https://www.linkedin.com/oauth/v2/authorization?response_type=code&client_id=${EU(app.id)}&redirect_uri=${EU(redirect)}&state=${EU(state)}&scope=${EU('r_organization_social rw_organization_admin')}`;
  return out({ url });
}
export async function handleOAuth(request, env, p) {
  const q = new URL(request.url).searchParams;
  const st = await readState(env, q.get('state'));
  if (!st || st.p !== p || !/^https:\/\//i.test(st.o || '')) {
    return new Response('Invalid or expired connection request. Start again from Connections.', { status: 400 });
  }
  const back = (m) => new Response(null, { status: 302, headers: { Location: st.o + '/COMMAND.html#' + m, 'Cache-Control': 'no-store' } });
  const code = q.get('code');
  if (q.get('error') || !code) return back('error-denied');
  const app = await appCreds(env, p), redirect = `${st.o}/api/oauth/${p}/callback`;
  try {
    if (!app.id || !app.secret) throw new Error('app_credentials_missing');
    if (p === 'meta') {
      const version = metaVersion(env);
      const j = async (u, o) => {
        const r = await fetch(u, o);
        const data = await r.json().catch(() => ({}));
        if (!r.ok || data.error) {
          const e = new Error('meta_api_rejected'); e.providerStatus = r.status; e.providerCode = data.error?.code; throw e;
        }
        return data;
      };
      const short = await j(`https://graph.facebook.com/${version}/oauth/access_token?client_id=${EU(app.id)}&redirect_uri=${EU(redirect)}&client_secret=${EU(app.secret)}&code=${EU(code)}`);
      if (!short.access_token) throw new Error('meta_short_token_missing');
      const long = await j(`https://graph.facebook.com/${version}/oauth/access_token?grant_type=fb_exchange_token&client_id=${EU(app.id)}&client_secret=${EU(app.secret)}&fb_exchange_token=${EU(short.access_token)}`);
      const pg = await j(`https://graph.facebook.com/${version}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=25&access_token=${EU(long.access_token || short.access_token)}`);
      const pages = (pg.data || []).filter((x) => x.id && x.access_token).map((x) => ({ id: String(x.id), name: x.name || 'Facebook Page', token: x.access_token, ig_id: x.instagram_business_account?.id || '', ig_user: x.instagram_business_account?.username || '' }));
      if (!pages.length) return back('error-nopages');
      await setC(env, 'conn:meta', { pages, active: pages[0].id });
      for (const x of pages) {
        const r = await fetch(`https://graph.facebook.com/${version}/${x.id}/subscribed_apps`, {
          method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `subscribed_fields=messages,messaging_postbacks&access_token=${EU(x.token)}`
        }).catch(() => null);
        if (!r || !r.ok) console.warn('Meta Page webhook subscription failed:', x.id, r ? r.status : 'network_error');
      }
    } else {
      const r = await fetch('https://www.linkedin.com/oauth/v2/accessToken', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: app.id, client_secret: app.secret }).toString()
      });
      const t = await r.json().catch(() => ({}));
      if (!r.ok || !t.access_token) {
        const e = new Error('linkedin_token_exchange_failed'); e.providerStatus = r.status; throw e;
      }
      const H = { Authorization: `Bearer ${t.access_token}`, 'LinkedIn-Version': linkedinVersion(env), 'X-Restli-Protocol-Version': '2.0.0', Accept: 'application/json' };
      const aclResponse = await fetch('https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&start=0&count=100', { headers: H });
      const acl = await aclResponse.json().catch(() => ({}));
      if (!aclResponse.ok) {
        const e = new Error('linkedin_organization_lookup_failed'); e.providerStatus = aclResponse.status; throw e;
      }
      const orgs = [];
      for (const e of (acl.elements || []).slice(0, 20)) {
        const id = String(e.organizationTarget || e.organization || '').split(':').pop();
        if (!/^\d+$/.test(id)) continue;
        const orgResponse = await fetch(`https://api.linkedin.com/rest/organizations/${EU(id)}`, { headers: H });
        const o = await orgResponse.json().catch(() => ({}));
        if (orgResponse.ok) orgs.push({ id, name: o.localizedName || o.name?.localized?.en_US || 'Organization ' + id });
      }
      if (!orgs.length) return back('error-noorgs');
      await setC(env, 'conn:linkedin', { token: t.access_token, expires_at: new Date(Date.now() + (t.expires_in || 5184000) * 1000).toISOString(), orgs, active: orgs[0].id });
    }
  } catch (error) {
    console.warn('OAuth callback failed:', p, error?.message || 'unknown_error', error?.providerStatus || '');
    return back('error-' + p);
  }
  return back('connected');
}
let status = {};
async function feed(env, url) {
  const meta = await getC(env, 'conn:meta'), li = await getC(env, 'conn:linkedin'), mapp = await appCreds(env, 'meta');
  const page = meta ? (meta.pages.find((x) => x.id === meta.active) || meta.pages[0]) : (env.FB_PAGE_ID && env.FB_PAGE_TOKEN ? { id: env.FB_PAGE_ID, token: env.FB_PAGE_TOKEN, ig_id: env.IG_USER_ID || '' } : null);
  const org = li ? { id: li.active, token: li.token } : (env.LINKEDIN_ORG_ID && env.LINKEDIN_ACCESS_TOKEN ? { id: env.LINKEDIN_ORG_ID, token: env.LINKEDIN_ACCESS_TOKEN } : null);
  const cfg = { facebook: !!page, messenger: !!page, instagram: !!(page && page.ig_id), linkedin: !!org, messaging: !!mapp.secret, discovery: !!(await appCreds(env, 'apollo')).key };
  const last = (await env.DB.prepare("SELECT MAX(fetched_at) AS t FROM feed_items WHERE kind = 'post'").all()).results[0]?.t;
  if (!last || Date.now() - new Date(last).getTime() > 5 * 60 * 1000 || url.searchParams.get('refresh') === '1') {
    const g = (u) => fetch(u).then(async (r) => ({ ok: r.ok, code: r.status, j: r.ok ? await r.json() : null })).catch(() => ({ ok: false, code: 0 }));
    if (page) {
      const r = await g(`https://graph.facebook.com/${metaVersion(env)}/${page.id}/posts?fields=id,message,created_time,permalink_url,shares,reactions.summary(true).limit(0),comments.summary(true).limit(0)&limit=25&access_token=${EU(page.token)}`);
      if (!r.ok) status.facebook = `Facebook refused the request (${r.code}). Reconnect in Connections.`;
      else { for (const x of r.j.data || []) await upsertItem(env, { platform: 'facebook', ref: x.id, author: 'Your page', text: x.message || '(media post)', url: x.permalink_url, likes: x.reactions?.summary?.total_count, comments: x.comments?.summary?.total_count, shares: x.shares?.count, occurred_at: iso(x.created_time) }); status.facebook = 'ok'; }
      for (const pl of page.ig_id ? ['messenger', 'instagram'] : ['messenger']) {
        const conversationOwner = pl === 'instagram' ? page.ig_id : page.id;
        const c = await g(`https://graph.facebook.com/${metaVersion(env)}/${conversationOwner}/conversations?platform=${pl}&fields=messages.limit(5){id,message,from,created_time}&limit=15&access_token=${EU(page.token)}`);
        if (!c.ok) { if (pl === 'messenger') status.messenger = `Messenger refused the request (${c.code}). Messaging permission may need approval.`; continue; }
        if (pl === 'messenger') status.messenger = 'ok';
        for (const cv of c.j.data || []) for (const m of cv.messages?.data || []) if (m.message) await upsertItem(env, { platform: pl, ref: 'msg:' + m.id, kind: 'message', author: m.from?.name || m.from?.username || 'Contact', text: m.message, occurred_at: iso(m.created_time) });
      }
      if (page.ig_id) {
        const r2 = await g(`https://graph.facebook.com/${metaVersion(env)}/${page.ig_id}/media?fields=id,caption,timestamp,permalink,like_count,comments_count&limit=25&access_token=${EU(page.token)}`);
        if (!r2.ok) status.instagram = `Instagram refused the request (${r2.code}). Reconnect in Connections.`;
        else { for (const m of r2.j.data || []) await upsertItem(env, { platform: 'instagram', ref: 'post:' + m.id, author: 'Your account', text: m.caption || '(media post)', url: m.permalink, likes: m.like_count, comments: m.comments_count, occurred_at: iso(m.timestamp) }); status.instagram = 'ok'; }
      }
    }
    if (org) {
      try {
        const r = await fetch(`https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${EU('urn:li:organization:' + org.id)}`, { headers: { Authorization: `Bearer ${org.token}`, 'LinkedIn-Version': linkedinVersion(env), 'X-Restli-Protocol-Version': '2.0.0' } });
        if (!r.ok) status.linkedin = `LinkedIn refused the request (${r.status}). Reconnect in Connections.`;
        else { const s = ((await r.json()).elements || [])[0]?.totalShareStatistics || {}; await upsertItem(env, { platform: 'linkedin', ref: 'account', author: 'Company page', text: 'All company posts, lifetime totals', impressions: s.impressionCount, clicks: s.clickCount, likes: s.likeCount, comments: s.commentCount, shares: s.shareCount, occurred_at: new Date().toISOString() }); status.linkedin = 'ok'; }
      } catch { status.linkedin = 'Could not reach LinkedIn.'; }
    }
  }
  const items = (await env.DB.prepare("SELECT * FROM feed_items WHERE occurred_at <> '' ORDER BY occurred_at DESC LIMIT 200").all()).results;
  const counts = (await env.DB.prepare('SELECT platform, kind, COUNT(*) AS n, MAX(occurred_at) AS last FROM feed_items GROUP BY platform, kind').all()).results;
  return out({ items, counts, cfg, status });
}
async function summary(env, url) {
  const bucket = BUCKETS.has(url.searchParams.get('bucket')) ? url.searchParams.get('bucket') : 'day';
  const from = url.searchParams.get('from') || '1970-01-01T00:00:00Z', to = url.searchParams.get('to') || '2999-01-01T00:00:00Z';
  const all = async (sql, ...p) => (await env.DB.prepare(sql).bind(...p).all()).results;
  const [stages, sources, apps, feedSeries, prospectSeries, plat, msg] = await Promise.all([
    all('SELECT stage, COUNT(*) AS n, COALESCE(SUM(value_mad),0) AS value FROM prospects WHERE created_at >= ? AND created_at <= ? GROUP BY stage', from, to),
    all('SELECT source, COUNT(*) AS n FROM prospects WHERE created_at >= ? AND created_at <= ? GROUP BY source ORDER BY n DESC', from, to),
    all('SELECT status, COUNT(*) AS n FROM applications WHERE created_at >= ? AND created_at <= ? GROUP BY status', from, to),
    all(`SELECT date_trunc('${bucket}', occurred_at::timestamptz) AS t, COUNT(*) AS v FROM feed_items WHERE occurred_at <> '' AND occurred_at >= ? AND occurred_at <= ? GROUP BY 1 ORDER BY 1`, from, to),
    all(`SELECT date_trunc('${bucket}', created_at::timestamptz) AS t, COUNT(*) AS v FROM prospects WHERE created_at >= ? AND created_at <= ? GROUP BY 1 ORDER BY 1`, from, to),
    all('SELECT platform, kind, COUNT(*) AS n, COALESCE(SUM(likes+comments+shares),0) AS eng, COALESCE(SUM(impressions),0) AS imp FROM feed_items GROUP BY platform, kind'),
    all("SELECT COUNT(*) AS n FROM feed_items WHERE kind = 'message' AND occurred_at >= ?", new Date(Date.now() - 864e5).toISOString())
  ]);
  return out({ bucket, stages, sources, apps, feedSeries, prospectSeries, plat, msg24: Number(msg[0].n) });
}
async function find(request, env) {
  const key = (await appCreds(env, 'apollo')).key;
  if (!key) return bad('Client discovery is not connected. Add the provider key in Connections.', 503);
  let b; try { b = await request.json(); } catch { return bad('Invalid JSON.'); }
  const arr = (x) => (Array.isArray(x) ? x.map((v) => String(v).slice(0, 60)).slice(0, 12) : []);
  const body = { per_page: 25, page: 1 };
  if (arr(b.titles).length) body.person_titles = arr(b.titles);
  if (arr(b.industries).length) body.q_organization_keyword_tags = arr(b.industries).map((x) => x.toLowerCase());
  if (String(b.country || '').trim()) body.person_locations = [String(b.country).slice(0, 80)];
  if (String(b.size || '').trim()) body.organization_num_employees_ranges = [String(b.size).slice(0, 20)];
  const r = await fetch('https://api.apollo.io/api/v1/mixed_people/api_search', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key }, body: JSON.stringify(body) }).catch(() => null);
  if (!r || !r.ok) return bad(`The discovery provider refused the request (${r ? r.status : 'no connection'}). Check the key and plan.`, 502);
  const yf = Number(b.yearFrom) || 0, yt = Number(b.yearTo) || 9999;
  const rows = ((await r.json()).people || []).map((p) => ({ name: [p.first_name, p.last_name || p.last_name_obfuscated].filter(Boolean).join(' '), role: p.title || '', company: p.organization?.name || '', founded: p.organization?.founded_year || '', website: p.organization?.website_url || '', linkedin: p.linkedin_url || '' }))
    .filter((p) => p.name && (!p.founded || (p.founded >= yf && p.founded <= yt)));
  return out({ rows });
}
const hmac = async (secret, data) => { const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)))].map((x) => x.toString(16).padStart(2, '0')).join(''); };
export async function handleMeta(request, env) {
  const url = new URL(request.url), secret = (await appCreds(env, 'meta')).secret;
  if (request.method === 'GET') {
    if (url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === await webhookToken(env)) return new Response(url.searchParams.get('hub.challenge') || '', { status: 200 });
    return new Response('Forbidden', { status: 403 });
  }
  if (!secret) return new Response('Not configured', { status: 503 });
  const raw = await request.text();
  if (raw.length > 1000000) return new Response('Too large', { status: 413 });
  const want = 'sha256=' + await hmac(secret, raw), got = request.headers.get('x-hub-signature-256') || '';
  let diff = want.length ^ got.length; for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (got.charCodeAt(i) || 0);
  if (diff) return new Response('Bad signature', { status: 401 });
  let body; try { body = JSON.parse(raw); } catch { return new Response('Bad JSON', { status: 400 }); }
  for (const e of body.entry || []) {
    if (body.object === 'whatsapp_business_account') {
      for (const c of e.changes || []) {
        const v = c.value || {}, names = Object.fromEntries((v.contacts || []).map((x) => [x.wa_id, x.profile?.name]));
        for (const m of v.messages || []) await upsertItem(env, { platform: 'whatsapp', ref: m.id, kind: 'message', author: names[m.from] || m.from, text: m.text?.body || `[${m.type}]`, occurred_at: iso(Number(m.timestamp) * 1000) });
      }
    } else for (const m of e.messaging || []) {
      if (!m.message || m.message.is_echo) continue;
      await upsertItem(env, { platform: body.object === 'instagram' ? 'instagram' : 'messenger', ref: 'msg:' + m.message.mid, kind: 'message', author: 'Contact …' + String(m.sender?.id || '').slice(-4), text: m.message.text || '[attachment]', occurred_at: iso(Number(m.timestamp) || Date.now()) });
    }
  }
  return new Response('ok', { status: 200 });
}
