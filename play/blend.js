// Portmantown ideas from a person and a place (plain letter matching, no AI).
// Joins the start of one name to the end of the other where they share letters:
// Brad Pitt + Pittsburgh -> Brad Pittsburgh, Cincinnati + Natalie Portman -> Cincinnatalie Portman.
function blends(celeb, place, max = 4){
  const clean = s => String(s||'').replace(/\s*\(.*?\)\s*/g,' ').split(',')[0].replace(/\s+/g,' ').trim();
  const A = clean(celeb), B = clean(place);
  if (A.length < 2 || B.length < 2) return [];
  const isL = c => /[\p{L}]/u.test(c);
  const fold = s => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
  const out = new Map();
  for (const [x, y] of [[A, B], [B, A]]){
    const xl = fold(x), yl = fold(y);
    if (xl.length !== x.length || yl.length !== y.length) continue;   // unusual letters: skip rather than misalign
    for (let i = 2; i < x.length; i++){
      for (let j = 0; j < y.length - 1; j++){
        let L = 0;
        while (i + L < x.length && j + L < y.length && xl[i+L] === yl[j+L] && isL(xl[i+L])) L++;
        if (L < 2) continue;
        if (y.length - j < 3) continue;
        const lost = (x.length - i - L) + j;           // letters dropped from both names
        const score = 3*L - 1.5*lost;
        if (score < 0) continue;
        const tail = isL(x[i-1]) ? y[j].toLowerCase() + y.slice(j+1) : y.slice(j);   // mid-word join: Cincinnatalie, not CincinNatalie
        let t = x.slice(0, i) + tail;
        t = t.replace(/\s+/g,' ').trim();
        t = t[0].toUpperCase() + t.slice(1);
        const k = fold(t);
        if (k === fold(A) || k === fold(B) || fold(A).includes(k) || fold(B).includes(k)) continue;
        if (!out.has(k) || out.get(k).score < score) out.set(k, {t, score});
      }
    }
  }
  return [...out.values()].sort((a,b)=>b.score-a.score || a.t.length-b.t.length).slice(0, max).map(o=>o.t);
}
if (typeof module !== 'undefined') module.exports = blends;
