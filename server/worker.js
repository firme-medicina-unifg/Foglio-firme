/* =====================================================================
 *  SCRIPT · SERVER CLOUDFLARE (firme)
 * =====================================================================
 * Prende le firme degli studenti in meno di un secondo, senza il limite delle 30 esecuzioni di Google.
 * NON è la fonte della verità: ogni minuto il foglio Google (attivatore «sincronizzaCloudflare»)
 *   1) manda qui lo stato (lezioni di oggi, elenchi, chi ha già firmato, tolti dal professore, chiave del sito)
 *   2) si porta via le firme arrivate, le ricontrolla tutte e le scrive nel foglio.
 * Regola d'oro: qui si accetta una firma SOLO quando tutto è normale e sicuro. Per qualunque caso strano
 * (account senza matricola, matricola cambiata, gruppo sbagliato, nome che non torna, tessera da rinnovare,
 * stato vecchio…) si risponde codice CF_GOOGLE e la pagina rifà la stessa richiesta a Google come prima.
 * Le uniche risposte «definitive» date da qui sono: firma registrata, e «hai già firmato» (che Google non può ancora sapere).
 */

const VERSIONE = 'cf1';
const STATO_MAX_MS = 3 * 60000;      // se il foglio non si fa sentire da 3 minuti, si passa tutto a Google
const PASS_VALIDO_SEC = 1200;        // come PASS_VALIDO_SEC del foglio
const MAX_FIRMA = 49000;
const DOMINIO = /^[a-z0-9._%+\-]+@([a-z0-9\-]+\.)*unifg\.it$/i;

const enc = new TextEncoder(), dec = new TextDecoder();
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, x-chiave', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
function risposta(o, stato) { return new Response(JSON.stringify(o), { status: stato || 200, headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, CORS) }); }
function aGoogle(perche) { return { err: 'Passo a Google', codice: 'CF_GOOGLE', perche: perche || '' }; }

/* ---------------- database ---------------- */
let PRONTO = false;
async function prepara(db) {
  if (PRONTO) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)'),
    db.prepare('CREATE TABLE IF NOT EXISTS firme (id TEXT PRIMARY KEY, lez TEXT NOT NULL, email TEXT NOT NULL, ec TEXT NOT NULL, mat TEXT NOT NULL, disp TEXT, imp TEXT, nome TEXT, cognome TEXT, uscita TEXT, firma TEXT, ora INTEGER, t TEXT, d TEXT, idem TEXT, stato INTEGER DEFAULT 0, preso INTEGER DEFAULT 0, motivo TEXT)'),
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS firme_email ON firme (lez, ec)'),
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS firme_mat ON firme (lez, mat)'),
    db.prepare('CREATE INDEX IF NOT EXISTS firme_stato ON firme (stato, ora)')
  ]);
  PRONTO = true;
}
/* configurazione in memoria per qualche secondo (ogni lettura costa righe del piano gratuito) */
let CONF = null, CONF_T = 0;
async function conf(db, fresca) {
  if (!fresca && CONF && Date.now() - CONF_T < 5000) return CONF;
  const r = await db.prepare("SELECT k, v FROM conf WHERE k IN ('chiave','segreto','stato','stud')").all();
  const o = {};
  (r.results || []).forEach(x => { o[x.k] = x.v; });
  CONF = { chiave: o.chiave || '', segreto: o.segreto || '', stato: o.stato ? JSON.parse(o.stato) : null, stud: o.stud ? JSON.parse(o.stud) : null };
  CONF_T = Date.now();
  return CONF;
}
async function salvaConf(db, k, v) { await db.prepare('INSERT INTO conf (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, v).run(); CONF = null; }

/* ---------------- firme HMAC (identiche a firmaHmac_ del foglio) ---------------- */
let CHIAVE_HMAC = null, CHIAVE_DI = '';
async function hmac(segreto, testo, n) {
  if (!CHIAVE_HMAC || CHIAVE_DI !== segreto) {
    CHIAVE_HMAC = await crypto.subtle.importKey('raw', enc.encode(segreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    CHIAVE_DI = segreto;
  }
  const s = new Uint8Array(await crypto.subtle.sign('HMAC', CHIAVE_HMAC, enc.encode(testo)));
  return b64url(s).slice(0, n);
}
function b64url(u8) { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function daB64url(t) { let b = String(t).replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '='; const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return dec.decode(u); }
function uguali(a, b) { a = String(a); b = String(b); if (a.length !== b.length) return false; let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i); return x === 0; }

/* ---------------- piccole regole copiate dal foglio ---------------- */
function lettere(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, ''); }
function parole(s) { return String(s || '').split(/[\s\-]+/).map(lettere).filter(Boolean); }
function alias(st, m) { m = String(m || '').replace(/\s+/g, '').toUpperCase(); return (st.alias && st.alias[m]) || m; }
function matricolaDaEmail(st, email) { const m = String(email || '').match(/[._](\d{4,8})@/); return m ? alias(st, m[1]) : ''; }
function emailCanonica(st, email) { return String(email || '').trim().toLowerCase().replace(/([._])(\d{4,8})@/, (x, sep, m) => sep + alias(st, m) + '@'); }
function roma(ts) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ts));
  const g = t => (p.find(x => x.type === t) || {}).value;
  return { data: g('year') + '-' + g('month') + '-' + g('day'), ora: g('hour') + ':' + g('minute') };
}
function minuti(hhmm) { const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '')); return m ? +m[1] * 60 + +m[2] : -1; }
function nomeTorna(st, nome, cognome) {   // stessa regola di controllaStudente_
  const tutto = lettere(cognome + nome) === lettere(st[0] + st[1]);
  const pN = parole(nome), pU = parole(st[1]);
  const primi = lettere(cognome) === lettere(st[0]) && pN.length > 0 && pN[0] === pU[0] && pN.every(w => pU.indexOf(w) !== -1);
  return tutto || primi;
}

/* ---------------- la tessera (come tesseraVerifica_, senza il registro dei telefoni: lo ricontrolla il foglio) ---------------- */
async function tessera(c, t, dev) {
  const m = /^([A-Za-z0-9_\-]{10,400})\.([A-Za-z0-9_\-]{22})$/.exec(String(t || ''));
  if (!m) return null;
  let corpo = '';
  try { corpo = daB64url(m[1]); } catch (e) { return null; }
  if (!uguali(await hmac(c.segreto, 'tess|' + corpo, 22), m[2])) return null;
  const p = corpo.split('|');
  if (p.length !== 5 || p[0] !== 'v1') return null;
  const email = p[1], scade = parseInt(p[4], 36) * 1000;
  if (!DOMINIO.test(email)) return null;
  if (p[3] !== String(c.stato.gen || '0')) return null;
  if (!(scade > Date.now())) return null;
  if (scade - Date.now() < (c.stato.rinnovaGiorni || 15) * 86400000) return null;   // la tessera nuova la dà Google
  if (!/^[A-Za-z0-9_\-]{16,48}$/.test(String(dev || ''))) return null;
  return { email: email.toLowerCase() };
}
async function passValido(c, id, email, pass) {
  const m = /^([0-9a-z]{1,10})-([A-Za-z0-9_\-]{16})$/.exec(String(pass || ''));
  if (!m || !email) return false;
  const eta = Math.floor(Date.now() / 1000) - parseInt(m[1], 36);
  if (eta < -60 || eta > PASS_VALIDO_SEC) return false;
  return uguali(await hmac(c.segreto, 'p|' + id + '|' + emailCanonica(c.stato, email) + '|' + m[1], 16), m[2]);
}

/* ---------------- la firma ---------------- */
async function invia(env, c, tess, d, arrivo) {
  const st = c.stato;
  const lez = st.lez && st.lez[String(d.l || '')];
  if (!lez) return aGoogle('lezione');
  const ora = Date.now();
  if (!lez.flag || (lez.fino && ora >= lez.fino) || lez.sp) return aGoogle('chiusa');   // il messaggio giusto lo dà Google
  const email = tess.email;
  if (lez.soloQr && !(await passValido(c, lez.id, email, d.pass))) return aGoogle('qr');
  if (d.priv === true) return aGoogle('incognito');
  const matricola = alias(st, d.matricola);
  if (!/^[A-Z0-9]{3,20}$/.test(matricola)) return aGoogle('matricola');
  const mEmail = matricolaDaEmail(st, email);
  if (!mEmail || mEmail !== matricola) return aGoogle('matricola-email');
  const ce = emailCanonica(st, email);
  if ((st.tolti || {})[lez.id + '|' + matricola] || (st.tolti || {})[lez.id + '|' + ce]) return aGoogle('tolto');
  const gruppi = lez.gruppo === 'Entrambi' ? ['Pari', 'Dispari'] : [lez.gruppo];
  let uff = null;
  for (const g of gruppi) { const x = c.stud && c.stud[g] && c.stud[g][matricola]; if (x) { uff = x; break; } }
  if (!uff) return aGoogle('elenco');
  if (!nomeTorna(uff, d.nome, d.cognome)) return aGoogle('nome');
  let uscita = String(d.uscita || '').trim().replace('.', ':');
  if (uscita) {
    const mu = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(uscita);
    if (!mu) return aGoogle('uscita');
    uscita = ('0' + mu[1]).slice(-2) + ':' + mu[2];
    const r = roma(ora);
    if (lez.data !== r.data || minuti(uscita) < minuti(r.ora) - 1) return aGoogle('uscita');
  }
  const firma = String(d.firma || '');
  if (!/^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(firma) || firma.length > MAX_FIRMA) return aGoogle('firma');
  const disp = /^[A-Za-z0-9_-]{16,48}$/.test(String(d.disp || '')) ? String(d.disp) : '';
  const imp = /^[a-z0-9]{6,24}$/.test(String(d.imp || '')) ? String(d.imp) : '';
  const idem = /^[A-Za-z0-9]{10,40}$/.test(String(d.idem || '')) ? String(d.idem) : '';
  const esito = { nome: uff[1], email: email, mail: false, limite: true, cf: 1, t: { prima: Date.now() - arrivo, fila: 0, foglio: 0, tot: 0 } };

  // già firmato? (nel foglio, secondo l'ultimo giro, oppure qui)
  const fm = (st.firmati || {})[lez.id] || {};
  const giaQui = await env.DB.prepare('SELECT ec, mat, idem, disp FROM firme WHERE lez = ? AND (ec = ? OR mat = ? OR (disp <> \'\' AND disp = ?))').bind(lez.id, ce, matricola, disp || '-').all();
  const righe = giaQui.results || [];
  const mia = righe.find(r => r.ec === ce);
  if (mia && idem && mia.idem === idem) { esito.t.tot = Date.now() - arrivo; return { ok: esito }; }   // stessa firma rimandata
  if (mia || (fm.e || {})[ce] || (fm.e || {})[email]) return { err: 'Con questa email hai già firmato per questa lezione.' };
  if (righe.some(r => r.mat === matricola) || (fm.m || {})[matricola]) return { err: 'La matricola ' + matricola + ' ha già firmato per questa lezione.' };
  if (disp && (righe.some(r => r.disp === disp && r.ec !== ce) || ((fm.d || {})[disp] && fm.d[disp] !== ce))) return aGoogle('stesso-telefono');

  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  try {
    await env.DB.prepare('INSERT INTO firme (id, lez, email, ec, mat, disp, imp, nome, cognome, uscita, firma, ora, t, d, idem) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, lez.id, email, ce, matricola, disp, imp, uff[1], uff[0], uscita, firma, ora, String(d._t || ''), String(d._d || ''), idem).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e && e.message))) return { err: 'Con questa email hai già firmato per questa lezione.' };
    throw e;
  }
  esito.t.tot = Date.now() - arrivo;
  return { ok: esito };
}

/* ---------------- richieste della pagina (stessa forma di doPost del foglio) ---------------- */
async function pagina(req, env) {
  const arrivo = Date.now();
  let q = null;
  try { q = JSON.parse(await req.text()); } catch (e) {}
  if (!q || typeof q !== 'object' || typeof q.fn !== 'string') return { err: 'Richiesta non valida.' };
  await prepara(env.DB);
  const c = await conf(env.DB);
  if (!c.segreto || !c.stato || !c.stud || Date.now() - (c.stato.ts || 0) > STATO_MAX_MS || !c.stato.attivo) return aGoogle('stato');
  const tess = await tessera(c, q.t, q.d);
  if (!tess) return aGoogle('tessera');
  if (q.fn === 'invia') {
    const d = Object.assign({}, (Array.isArray(q.a) && q.a[0]) || {});
    d._t = q.t; d._d = q.d;
    return invia(env, c, tess, d, arrivo);
  }
  return aGoogle('funzione');
}

/* ---------------- il foglio Google (attivatore ogni minuto) ---------------- */
async function sync(req, env) {
  await prepara(env.DB);
  let q = null;
  try { q = JSON.parse(await req.text()); } catch (e) {}
  if (!q || typeof q !== 'object') return { err: 'Richiesta non valida.' };
  const c = await conf(env.DB, true);
  const chiave = req.headers.get('x-chiave') || '';
  if (q.op === 'init') {   // la prima volta il foglio sceglie la chiave; poi resta quella
    if (!/^[A-Za-z0-9_\-]{32,200}$/.test(chiave)) return { err: 'chiave non valida' };
    if (c.chiave && !uguali(c.chiave, chiave)) return { err: 'già collegato a un altro foglio' };
    if (!c.chiave) await salvaConf(env.DB, 'chiave', chiave);
    return { ok: true, versione: VERSIONE };
  }
  if (!c.chiave || !uguali(c.chiave, chiave)) return { err: 'non autorizzato' };
  if (q.op === 'giro') {
    if (q.segreto) await salvaConf(env.DB, 'segreto', String(q.segreto));
    if (q.stud) await salvaConf(env.DB, 'stud', JSON.stringify(q.stud));
    if (q.stato) { q.stato.ts = Date.now(); await salvaConf(env.DB, 'stato', JSON.stringify(q.stato)); }
    // firme rimaste «prese» da più di 5 minuti senza risposta: si riprendono
    await env.DB.prepare('UPDATE firme SET stato = 0 WHERE stato = 1 AND preso < ?').bind(Date.now() - 300000).run();
    const max = Math.max(1, Math.min(400, +q.max || 200));
    const r = await env.DB.prepare('SELECT id, lez, email, mat, disp, imp, nome, cognome, uscita, firma, ora, t, d FROM firme WHERE stato = 0 ORDER BY ora LIMIT ?').bind(max).all();
    const firme = r.results || [];
    if (firme.length) {
      const adesso = Date.now();
      await env.DB.batch(firme.map(f => env.DB.prepare('UPDATE firme SET stato = 1, preso = ? WHERE id = ?').bind(adesso, f.id)));
    }
    const c2 = await conf(env.DB, true);
    return { ok: true, versione: VERSIONE, firme: firme, haSegreto: !!c2.segreto, studH: (c2.stud && c2.stud._h) || '' };
  }
  if (q.op === 'fatto') {
    const ok = (q.ok || []).map(String), ko = (q.ko || []).filter(x => Array.isArray(x)), ancora = (q.ancora || []).map(String);
    const st = [];
    ancora.forEach(id => st.push(env.DB.prepare('UPDATE firme SET stato = 0 WHERE id = ? AND stato = 1').bind(id)));
    ok.forEach(id => st.push(env.DB.prepare("UPDATE firme SET stato = 2, firma = '', t = '', d = '' WHERE id = ?").bind(id)));
    ko.forEach(x => st.push(env.DB.prepare("UPDATE firme SET stato = 3, firma = '', t = '', d = '', motivo = ? WHERE id = ?").bind(String(x[1] || '').slice(0, 300), String(x[0]))));
    // dopo 2 giorni non serve più niente (servivano solo a dire «hai già firmato» prima del giro)
    st.push(env.DB.prepare('DELETE FROM firme WHERE stato >= 2 AND ora < ?').bind(Date.now() - 2 * 86400000));
    if (st.length) await env.DB.batch(st);
    return { ok: true };
  }
  if (q.op === 'esiti') {   // per l'area riservata: firme rifiutate al giro
    const r = await env.DB.prepare('SELECT lez, email, mat, ora, motivo FROM firme WHERE stato = 3 ORDER BY ora DESC LIMIT 100').all();
    return { ok: true, rifiutate: r.results || [] };
  }
  return { err: 'operazione sconosciuta' };
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    try {
      if (url.pathname === '/sync' && req.method === 'POST') return risposta(await sync(req, env));
      if (url.pathname === '/' && req.method === 'POST') return risposta(await pagina(req, env));
      if (url.pathname === '/salute') return risposta({ ok: true, versione: VERSIONE });
      return risposta({ err: 'Non trovato.' }, 404);
    } catch (e) {
      console.log('errore: ' + (e && e.stack || e));
      return risposta(aGoogle('errore'));
    }
  }
};
