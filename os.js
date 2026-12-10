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
  const m = path.match(/^\/api\/admin\/cc\/(summary|feed|find|send-email|activities|contracts|staff|prospects|invoices|expenses)(?:\/([^/]+))?(?:\/(delete))?$/);
  if (!m) return null;
  const [, name, id, action] = m;
  if (name === 'summary' && method === 'GET') return summary(env, url);
  if (name === 'feed' && method === 'GET') return feed(env, url);
  if (name === 'find' && method === 'POST') return find(request, env);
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
let status = {};
async function feed(env, url) {
  const cfg = { linkedin: !!(env.LINKEDIN_ACCESS_TOKEN && env.LINKEDIN_ORG_ID), instagram: !!(env.IG_USER_ID && env.IG_ACCESS_TOKEN), facebook: !!(env.FB_PAGE_ID && env.FB_PAGE_TOKEN), messaging: !!(env.META_VERIFY_TOKEN && env.META_APP_SECRET), discovery: !!env.APOLLO_API_KEY };
  const last = (await env.DB.prepare("SELECT MAX(fetched_at) AS t FROM feed_items WHERE kind = 'post'").all()).results[0]?.t;
  if (!last || Date.now() - new Date(last).getTime() > 5 * 60 * 1000 || url.searchParams.get('refresh') === '1') {
    const g = (u) => fetch(u).then(async (r) => ({ ok: r.ok, code: r.status, j: r.ok ? await r.json() : null })).catch(() => ({ ok: false, code: 0 }));
    const T = encodeURIComponent;
    if (cfg.facebook) {
      const r = await g(`https://graph.facebook.com/v21.0/${env.FB_PAGE_ID}/posts?fields=id,message,created_time,permalink_url,shares,reactions.summary(true).limit(0),comments.summary(true).limit(0)&limit=25&access_token=${T(env.FB_PAGE_TOKEN)}`);
      if (!r.ok) status.facebook = `Facebook refused the request (${r.code}). Check the page token.`;
      else { for (const p of r.j.data || []) await upsertItem(env, { platform: 'facebook', ref: p.id, author: 'Your page', text: p.message || '(media post)', url: p.permalink_url, likes: p.reactions?.summary?.total_count, comments: p.comments?.summary?.total_count, shares: p.shares?.count, occurred_at: iso(p.created_time) }); status.facebook = 'ok'; }
    }
    if (cfg.instagram) {
      const r = await g(`https://graph.facebook.com/v21.0/${env.IG_USER_ID}/media?fields=id,caption,timestamp,permalink,like_count,comments_count&limit=25&access_token=${T(env.IG_ACCESS_TOKEN)}`);
      if (!r.ok) status.instagram = `Instagram refused the request (${r.code}). Check the token.`;
      else { for (const m of r.j.data || []) await upsertItem(env, { platform: 'instagram', ref: 'post:' + m.id, author: 'Your account', text: m.caption || '(media post)', url: m.permalink, likes: m.like_count, comments: m.comments_count, occurred_at: iso(m.timestamp) }); status.instagram = 'ok'; }
    }
    if (cfg.linkedin) {
      try {
        const r = await fetch(`https://api.linkedin.com/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${T('urn:li:organization:' + env.LINKEDIN_ORG_ID)}`, { headers: { Authorization: `Bearer ${env.LINKEDIN_ACCESS_TOKEN}`, 'LinkedIn-Version': '202411', 'X-Restli-Protocol-Version': '2.0.0' } });
        if (!r.ok) status.linkedin = `LinkedIn refused the request (${r.status}). Check the token and permissions.`;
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
  if (!env.APOLLO_API_KEY) return bad('Client discovery is not connected. Add APOLLO_API_KEY in Railway.', 503);
  let b; try { b = await request.json(); } catch { return bad('Invalid JSON.'); }
  const list = (x) => String(x || '').split(',').map((v) => v.trim()).filter(Boolean).slice(0, 10);
  const body = { per_page: 25, page: 1 };
  if (list(b.titles).length) body.person_titles = list(b.titles);
  if (String(b.keywords || '').trim()) body.q_keywords = String(b.keywords).slice(0, 200);
  if (String(b.country || '').trim()) body.person_locations = [String(b.country).slice(0, 80)];
  if (String(b.size || '').trim()) body.organization_num_employees_ranges = [String(b.size).slice(0, 20)];
  const r = await fetch('https://api.apollo.io/api/v1/mixed_people/api_search', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': env.APOLLO_API_KEY }, body: JSON.stringify(body) }).catch(() => null);
  if (!r || !r.ok) return bad(`The discovery provider refused the request (${r ? r.status : 'no connection'}). Check the key and plan.`, 502);
  const yf = Number(b.yearFrom) || 0, yt = Number(b.yearTo) || 9999;
  const rows = ((await r.json()).people || []).map((p) => ({ name: [p.first_name, p.last_name || p.last_name_obfuscated].filter(Boolean).join(' '), role: p.title || '', company: p.organization?.name || '', founded: p.organization?.founded_year || '', website: p.organization?.website_url || '', linkedin: p.linkedin_url || '' }))
    .filter((p) => p.name && (!p.founded || (p.founded >= yf && p.founded <= yt)));
  return out({ rows });
}
const hmac = async (secret, data) => { const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']); return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)))].map((x) => x.toString(16).padStart(2, '0')).join(''); };
export async function handleMeta(request, env) {
  const url = new URL(request.url);
  if (request.method === 'GET') {
    if (env.META_VERIFY_TOKEN && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === env.META_VERIFY_TOKEN) return new Response(url.searchParams.get('hub.challenge') || '', { status: 200 });
    return new Response('Forbidden', { status: 403 });
  }
  if (!env.META_APP_SECRET) return new Response('Not configured', { status: 503 });
  const raw = await request.text();
  if (raw.length > 1000000) return new Response('Too large', { status: 413 });
  const want = 'sha256=' + await hmac(env.META_APP_SECRET, raw), got = request.headers.get('x-hub-signature-256') || '';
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
