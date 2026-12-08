// sync-shifts — pulls worked clinical shifts from the ShiftAdmin iCal feed into `shifts`
// for ONE window (the app sends last Monday → next Monday, local). Called by the app on
// load (at most every 6h) with the user's own JWT; RLS scopes every read/write.
// The feed URL lives only in the Edge Function secret SHIFTADMIN_ICS_URL.
// See .claude/rules/shifts.md.
import { createClient } from 'npm:@supabase/supabase-js@2';

// Not worked → never stored. Matched case-insensitively against SUMMARY. Edit here.
const EXCLUDE: RegExp[] = [
  /back ?up call/i,     // "OC/AOC W - 24hr Back up call"
  /^OC\/AOC/i,          // on-call / backup
  /\bon[- ]?call\b/i,   // administrator on call (2027 — exact name unknown yet)
  /^BD\b/i,             // benefit day
];
const MAX_WINDOW_DAYS = 16;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function unfold(txt: string): string[] {
  return txt.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}
function unescape(v: string) {
  return v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();
}
// ShiftAdmin sends UTC only (…Z). Anything else is skipped, not guessed.
function utc(v: string | undefined): string | null {
  const m = v?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}
type Ev = { uid?: string; summary?: string; start?: string; end?: string };
function parseIcs(txt: string): Ev[] {
  const out: Ev[] = []; let cur: Ev | null = null;
  for (const l of unfold(txt)) {
    if (l === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (l === 'END:VEVENT') { if (cur) out.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = l.indexOf(':'); if (i < 0) continue;
    const name = l.slice(0, i).split(';')[0].toUpperCase(), value = l.slice(i + 1);
    if (name === 'UID') cur.uid = value.trim();
    else if (name === 'SUMMARY') cur.summary = unescape(value);
    else if (name === 'DTSTART') cur.start = value.trim();
    else if (name === 'DTEND') cur.end = value.trim();
  }
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const auth = req.headers.get('Authorization');
    if (!auth) return json({ error: 'no auth' }, 401);
    const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: auth } },
    });
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return json({ error: 'not signed in' }, 401);

    const { from, to } = await req.json().catch(() => ({}));
    const f = Date.parse(from), t = Date.parse(to);
    if (!(f < t) || t - f > MAX_WINDOW_DAYS * 864e5) return json({ error: 'bad window' }, 400);

    const raw = Deno.env.get('SHIFTADMIN_ICS_URL');
    if (!raw) return json({ error: 'feed not configured' }, 500);
    const res = await fetch(raw.trim().replace(/^webcal:\/\//i, 'https://'));
    if (!res.ok) return json({ error: 'feed ' + res.status }, 502);
    const txt = new TextDecoder('iso-8859-1').decode(await res.arrayBuffer()); // feed is Latin-1
    const events = parseIcs(txt);
    // An empty or broken feed must never wipe what's stored.
    if (!txt.includes('BEGIN:VCALENDAR') || !events.length) return json({ error: 'empty feed' }, 502);

    const now = new Date().toISOString();
    let skipped = 0;
    const rows = new Map<string, Record<string, unknown>>();
    for (const e of events) {
      const s = utc(e.start), en = utc(e.end);
      if (!e.uid || !s || !en || Date.parse(en) <= Date.parse(s)) { skipped++; continue; }
      const st = Date.parse(s);
      if (st < f || st >= t) continue;                                   // outside the window
      if (EXCLUDE.some(rx => rx.test(e.summary || ''))) continue;          // not worked
      rows.set(e.uid, { id: e.uid, user_id: user.id, start_at: s, end_at: en, title: e.summary || '', synced_at: now });
    }

    const fromIso = new Date(f).toISOString(), toIso = new Date(t).toISOString();
    const { data: stored, error: se } = await sb.from('shifts').select('id')
      .eq('user_id', user.id).gte('start_at', fromIso).lt('start_at', toIso);
    if (se) throw se;
    if (rows.size) {
      const { error } = await sb.from('shifts').upsert([...rows.values()]);
      if (error) throw error;
    }
    // Shifts in this window that dropped out of the feed (schedule changed) go away.
    const stale = (stored || []).map(r => r.id).filter(id => !rows.has(id));
    if (stale.length) {
      const { error } = await sb.from('shifts').delete().eq('user_id', user.id).in('id', stale);
      if (error) throw error;
    }
    const { data: shifts, error: re } = await sb.from('shifts').select('id,start_at,end_at,title')
      .eq('user_id', user.id).gte('start_at', fromIso).lt('start_at', toIso);
    if (re) throw re;
    return json({ shifts, removed: stale.length, skipped });
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
