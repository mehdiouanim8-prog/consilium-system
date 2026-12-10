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
  const m = path.match(/^\/api\/admin\/cc\/(summary|send-email|activities|contracts|staff|prospects|invoices|expenses)(?:\/([^/]+))?(?:\/(delete))?$/);
  if (!m) return null;
  const [, name, id, action] = m;
  if (name === 'summary' && method === 'GET') return summary(env, url);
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

async function summary(env, url) {
  const bucket = BUCKETS.has(url.searchParams.get('bucket')) ? url.searchParams.get('bucket') : 'month';
  const from = url.searchParams.get('from') || '1970-01-01T00:00:00Z';
  const to = url.searchParams.get('to') || '2999-01-01T00:00:00Z';
  const all = async (sql, ...p) => (await env.DB.prepare(sql).bind(...p).all()).results;
  const [stages, sources, revenue, spend, apps, invoices, series, spendSeries] = await Promise.all([
    all(`SELECT stage, COUNT(*) AS n, COALESCE(SUM(value_mad),0) AS value FROM prospects WHERE created_at >= ? AND created_at <= ? GROUP BY stage`, from, to),
    all(`SELECT source, COUNT(*) AS leads, COUNT(*) FILTER (WHERE stage='WON') AS won, COALESCE(SUM(value_mad) FILTER (WHERE stage='WON'),0) AS won_value FROM prospects WHERE created_at >= ? AND created_at <= ? GROUP BY source ORDER BY leads DESC`, from, to),
    all(`SELECT COALESCE(SUM(amount_mad),0) AS v FROM invoices WHERE status='PAID' AND paid_at >= ? AND paid_at <= ?`, from, to),
    all(`SELECT category, COALESCE(SUM(amount_mad),0) AS v FROM expenses WHERE spent_at >= ? AND spent_at <= ? GROUP BY category`, from, to),
    all(`SELECT status, COUNT(*) AS n FROM applications WHERE created_at >= ? AND created_at <= ? GROUP BY status`, from, to),
    all(`SELECT status, COUNT(*) AS n, COALESCE(SUM(amount_mad),0) AS v FROM invoices WHERE issued_at >= ? AND issued_at <= ? GROUP BY status`, from, to),
    all(`SELECT date_trunc('${bucket}', paid_at::timestamptz) AS t, SUM(amount_mad) AS v FROM invoices WHERE status='PAID' AND paid_at <> '' AND paid_at >= ? AND paid_at <= ? GROUP BY 1 ORDER BY 1`, from, to),
    all(`SELECT date_trunc('${bucket}', spent_at::timestamptz) AS t, SUM(amount_mad) AS v FROM expenses WHERE spent_at >= ? AND spent_at <= ? GROUP BY 1 ORDER BY 1`, from, to)
  ]);
  return out({ bucket, stages, sources, revenue: Number(revenue[0].v), spend, apps, invoices, series, spendSeries });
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
