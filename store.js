// Natalie Portmantown data layer, on Supabase.
// Everything that talks to the database lives in this file. The page sees the same shapes it always has:
//   names:   [{id, placeId, place, lat, lng, tier, text, celeb, hl, img, wiki, credit, note, by, at(ms), approved}]
//   votes:   {voterId: {placeId: nameId}}
//   reports: {reporterId: {nameId: time}}   (visitors get only their own; admins get everyone's)
// Visitors sign in anonymously (a random id kept in the browser). Admins sign in by email link.
// The real rules (who may edit, the hourly limit, the word filter) are enforced by the database: see supabase/schema.sql.
window.Store = (() => {
  const cfg = window.NPT_CONFIG || {};
  let sb = null, uid = null, admin = false;
  let myVotes = {}, myReports = {};
  // Phones drop the live connection when the tab is in the background: catch up on anything missed when it comes back
  const reloads = [];
  const catchUp = () => { if (document.visibilityState === 'visible') reloads.forEach(r => r()); };
  document.addEventListener('visibilitychange', catchUp); addEventListener('online', catchUp); addEventListener('pageshow', e => e.persisted && catchUp());

  const toName = r => ({ id: r.id, placeId: r.place_id, place: r.place, lat: r.lat, lng: r.lng, tier: r.tier, text: r.text,
    celeb: r.celeb, hl: r.hl, img: r.img, wiki: r.wiki, credit: r.credit, note: r.note, by: r.by,
    at: Date.parse(r.at), approved: r.approved });
  const fromName = d => {
    const map = { placeId: 'place_id' }, row = {};
    for (const [k, v] of Object.entries(d)) if (!['id', 'by', 'at'].includes(k)) row[map[k] || k] = v;
    return row;
  };
  const err = e => { const x = new Error(e?.message || 'failed'); x.code = e?.message || e?.code; return x; };
  const ok = ({ data, error }) => { if (error) throw err(error); return data; };

  // Load a whole table, then reload it (at most every 400 ms) whenever it changes.
  function live(table, load, cb, onErr) {
    let t = null, busy = false, again = false;
    const run = async () => {
      if (busy) { again = true; return; }
      busy = true;
      try { cb(await load(), true); } catch (e) { onErr?.(e); }
      busy = false; if (again) { again = false; run(); }
    };
    run(); reloads.push(run);
    sb.channel('npt-' + table).on('postgres_changes', { event: '*', schema: 'public', table },
      () => { clearTimeout(t); t = setTimeout(run, 400); }).subscribe();
  }
  async function all(table, cols) { // past the 1000-row page limit
    const out = [];
    for (let from = 0; ; from += 1000) {
      const rows = ok(await sb.from(table).select(cols).range(from, from + 999));
      out.push(...rows); if (rows.length < 1000) return out;
    }
  }

  return {
    // -> {ok, uid, canWrite, isAdmin, email}
    async init() {
      if (!window.supabase || !cfg.url || !cfg.anonKey) return { ok: false };
      sb = window.supabase.createClient(cfg.url, cfg.anonKey, { auth: { persistSession: true, detectSessionInUrl: true } });
      let { data: { session } } = await sb.auth.getSession();
      if (!session) {
        const r = await sb.auth.signInAnonymously();
        session = r.data?.session || null;
      }
      uid = session?.user?.id || null;
      if (uid) { const r = await sb.rpc('is_admin'); admin = !r.error && !!r.data; }
      if (uid && !admin) this.logVisit();
      return { ok: true, uid, canWrite: !!uid, isAdmin: admin, email: session?.user?.email || '' };
    },
    // Admin sign-in: emails a link that comes back to this page.
    async sendSignInLink(email) {
      ok(await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } }));
    },
    // Admin sign-in with a password: no email needed.
    async signInWithPassword(email, password) {
      ok(await sb.auth.signInWithPassword({ email, password }));
      location.reload();
    },
    // one row per visitor per day, for the admin's stats (no IP, device or page details)
    async logVisit() {
      const day = new Date().toISOString().slice(0, 10);
      try { if (localStorage.getItem('npt-visit') === day) return; } catch {}
      const { error } = await sb.from('visits').insert({});
      if (!error || /duplicate/i.test(error.message)) try { localStorage.setItem('npt-visit', day); } catch {}
    },
    // admin only: visits of the last `days` days, and the all-time count of distinct visitors
    async visits(days = 30) {
      const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
      const rows = ok(await sb.from('visits').select('day,visitor').gte('day', since).range(0, 49999));
      const every = await all('visits', 'visitor');
      return { rows, everyone: new Set(every.map(r => r.visitor)).size };
    },
    async signOut() { await sb.auth.signOut(); location.reload(); },

    onNames(cb, onErr) { live('names', async () => (await all('names', '*')).map(toName), cb, onErr); },
    onVotes(cb, onErr) {
      live('votes', async () => {
        const v = {};
        for (const r of await all('votes', 'voter,place_id,name_id')) (v[r.voter] ||= {})[r.place_id] = r.name_id;
        myVotes = { ...(v[uid] || {}) };
        return v;
      }, cb, onErr);
    },
    onReports(cb, onErr) {
      live('reports', async () => {
        const v = {};
        for (const r of await all('reports', 'reporter,name_id,at')) (v[r.reporter] ||= {})[r.name_id] = Date.parse(r.at);
        myReports = { ...(v[uid] || {}) };
        return v;
      }, cb, onErr);
    },

    async addName(d) { ok(await sb.from('names').insert(fromName(d))); },
    async updateName(id, d) { ok(await sb.from('names').update(fromName(d)).eq('id', id)); },
    async deleteName(id) { ok(await sb.from('names').delete().eq('id', id)); },

    // picks: this person's whole ballot {placeId: nameId}; only what changed is sent
    async setMyVotes(picks) {
      const gone = Object.keys(myVotes).filter(p => !(p in picks));
      const set = Object.entries(picks).filter(([p, n]) => myVotes[p] !== n).map(([place_id, name_id]) => ({ voter: uid, place_id, name_id }));
      if (gone.length) ok(await sb.from('votes').delete().eq('voter', uid).in('place_id', gone));
      if (set.length) ok(await sb.from('votes').upsert(set));
      myVotes = { ...picks };
    },
    async setMyReports(names) {
      const gone = Object.keys(myReports).filter(n => !(n in names));
      const add = Object.keys(names).filter(n => !(n in myReports)).map(name_id => ({ reporter: uid, name_id }));
      if (gone.length) ok(await sb.from('reports').delete().eq('reporter', uid).in('name_id', gone));
      if (add.length) ok(await sb.from('reports').insert(add));
      myReports = { ...names };
    },
    // admin: clear one name's reports from everyone
    async clearReports(nameId) { ok(await sb.from('reports').delete().eq('name_id', nameId)); },
  };
})();
