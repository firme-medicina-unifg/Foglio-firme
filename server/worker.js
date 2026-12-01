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
 * Da cf2 anche l'apertura della pagina («apri», con il QR) e «verificaStudente», sempre e solo nei casi normali.
 */

const VERSIONE = 'cf6';
const STATO_MAX_MS = 3 * 60000;      // se il foglio non si fa sentire da 3 minuti, si passa tutto a Google
const PASS_VALIDO_SEC = 1200;        // come PASS_VALIDO_SEC del foglio
const MAX_FIRMA = 49000;
const QR_PASSO_MS = 5000, QR_TOLLERANZA_MS = 4000;   // come il foglio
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
    // cf6: niente indice sullo stato (ogni indice è una scrittura in più per firma); la tabella tiene solo le firme in attesa
    db.prepare('DROP INDEX IF EXISTS firme_stato'),
    // le rifirme del contrappello (n = 1 o 2): stessa vita delle firme
    db.prepare('CREATE TABLE IF NOT EXISTS rifirme (id TEXT PRIMARY KEY, lez TEXT NOT NULL, n INTEGER NOT NULL, email TEXT NOT NULL, ec TEXT NOT NULL, mat TEXT NOT NULL, disp TEXT, imp TEXT, nome TEXT, cognome TEXT, firma TEXT, ora INTEGER, t TEXT, d TEXT, idem TEXT, stato INTEGER DEFAULT 0, preso INTEGER DEFAULT 0, motivo TEXT)'),
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS rifirme_email ON rifirme (lez, n, ec)'),
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS rifirme_mat ON rifirme (lez, n, mat)'),
    db.prepare('DROP INDEX IF EXISTS rifirme_stato')
  ]);
  PRONTO = true;
}
/* configurazione in memoria per qualche secondo (ogni lettura costa righe del piano gratuito) */
let CONF = null, CONF_T = 0;
async function conf(db, fresca) {
  if (!fresca && CONF && Date.now() - CONF_T < 5000) return CONF;
  const r = await db.prepare("SELECT k, v FROM conf WHERE k IN ('chiave','segreto','stato','stud','glob')").all();
  const o = {};
  (r.results || []).forEach(x => { o[x.k] = x.v; });
  CONF = { chiave: o.chiave || '', segreto: o.segreto || '', stato: o.stato ? JSON.parse(o.stato) : null, stud: o.stud ? JSON.parse(o.stud) : null, glob: o.glob ? JSON.parse(o.glob) : null };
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

/* ---------------- i controlli comuni (stesso ordine di verificaStudente/invia del foglio) ---------------- */
function lezAperta(st, l) {
  const lez = st.lez && st.lez[String(l || '')];
  if (!lez) return null;
  const ora = Date.now();
  if (!lez.flag || (lez.fino && ora >= lez.fino) || lez.sp) return null;   // chiusa, scaduta, area del professore: il messaggio giusto lo dà Google
  return lez;
}
async function controlli(env, c, tess, d) {
  const st = c.stato;
  const lez = lezAperta(st, d.l);
  if (!lez) return { g: 'lezione' };
  if (d.priv === true) return { g: 'incognito' };   // Google lo scrive nel registro di sicurezza
  const email = tess.email;
  if (lez.soloQr && !(await passValido(c, lez.id, email, d.pass))) return { g: 'qr' };
  const matricola = alias(st, d.matricola);
  if (!/^[A-Z0-9]{3,20}$/.test(matricola)) return { g: 'matricola' };
  const mEmail = matricolaDaEmail(st, email);
  if (!mEmail || mEmail !== matricola) return { g: 'matricola-email' };
  const ce = emailCanonica(st, email);
  if ((st.tolti || {})[lez.id + '|' + matricola] || (st.tolti || {})[lez.id + '|' + ce]) return { g: 'tolto' };
  const gruppi = lez.gruppo === 'Entrambi' ? ['Pari', 'Dispari'] : [lez.gruppo];
  let uff = null;
  for (const g of gruppi) { const x = c.stud && c.stud[g] && c.stud[g][matricola]; if (x) { uff = x; break; } }
  if (!uff) return { g: 'elenco' };
  if (!nomeTorna(uff, d.nome, d.cognome)) return { g: 'nome' };
  const disp = /^[A-Za-z0-9_-]{16,48}$/.test(String(d.disp || '')) ? String(d.disp) : '';
  const fm = (st.firmati || {})[lez.id] || {};
  const r = await env.DB.prepare('SELECT ec, mat, idem, disp FROM firme WHERE lez = ? AND (ec = ? OR mat = ? OR (disp <> \'\' AND disp = ?))').bind(lez.id, ce, matricola, disp || '-').all();
  const righe = r.results || [];
  return { lez: lez, email: email, ce: ce, matricola: matricola, uff: uff, disp: disp, fm: fm, righe: righe };
}
const GIA_EMAIL = 'Con questa email hai già firmato per questa lezione.';
function giaFirmato(x, idem) {   // null = si può firmare; {ok:true} = la stessa firma rimandata; {err}; {g}
  const mia = x.righe.find(r => r.ec === x.ce);
  if (mia && idem && mia.idem === idem) return { stessa: true };
  if (mia || (x.fm.e || {})[x.ce] || (x.fm.e || {})[x.email]) return { err: GIA_EMAIL };
  if (x.righe.some(r => r.mat === x.matricola) || (x.fm.m || {})[x.matricola]) return { err: 'La matricola ' + x.matricola + ' ha già firmato per questa lezione.' };
  if (x.disp && (x.righe.some(r => r.disp === x.disp && r.ec !== x.ce) || ((x.fm.d || {})[x.disp] && x.fm.d[x.disp] !== x.ce))) return { g: 'stesso-telefono' };
  return null;
}

/* ---------------- verificaStudente: «i dati tornano?» prima di firmare ---------------- */
async function verifica(env, c, tess, d) {
  if (d.cp) return verificaCp(env, c, tess, d);
  const x = await controlli(env, c, tess, d);
  if (x.g) return aGoogle(x.g);
  const gia = giaFirmato(x, '');
  if (gia && gia.err) return { err: gia.err };
  if (gia) return aGoogle(gia.g || 'gia');
  return { ok: { nome: x.uff[1], cognome: x.uff[0], matricola: x.matricola } };
}

/* ---------------- la firma ---------------- */
async function invia(env, c, tess, d, arrivo) {
  const x = await controlli(env, c, tess, d);
  if (x.g) return aGoogle(x.g);
  const { lez, email, ce, matricola, uff, disp } = x;
  let uscita = String(d.uscita || '').trim().replace('.', ':');
  const ora = Date.now();
  if (uscita) {
    const mu = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(uscita);
    if (!mu) return aGoogle('uscita');
    uscita = ('0' + mu[1]).slice(-2) + ':' + mu[2];
    const r = roma(ora);
    if (lez.data !== r.data || minuti(uscita) < minuti(r.ora) - 1) return aGoogle('uscita');
  }
  const firma = String(d.firma || '');
  if (!/^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(firma) || firma.length > MAX_FIRMA) return aGoogle('firma');
  const imp = /^[a-z0-9]{6,24}$/.test(String(d.imp || '')) ? String(d.imp) : '';
  const idem = /^[A-Za-z0-9]{10,40}$/.test(String(d.idem || '')) ? String(d.idem) : '';
  const esito = { nome: uff[1], email: email, mail: false, limite: true, cf: 1, t: { prima: Date.now() - arrivo, fila: 0, foglio: 0, tot: 0 } };
  const gia = giaFirmato(x, idem);
  if (gia && gia.stessa) { esito.t.tot = Date.now() - arrivo; return { ok: esito }; }   // stessa firma rimandata
  if (gia && gia.err) return { err: gia.err };
  if (gia) return aGoogle(gia.g);
  const id = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  try {
    await env.DB.prepare('INSERT INTO firme (id, lez, email, ec, mat, disp, imp, nome, cognome, uscita, firma, ora, t, d, idem) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, lez.id, email, ce, matricola, disp, imp, uff[1], uff[0], uscita, firma, ora, String(d._t || ''), String(d._d || ''), idem).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e && e.message))) return { err: GIA_EMAIL };
    throw e;
  }
  esito.t.tot = Date.now() - arrivo;
  return { ok: esito };
}

/* ---------------- contrappello (come cpAperto_, cpFirmabile_, giaInListaCp_, verificaCp_, inviaContrappello del foglio) ---------------- */
const CP_DURATA_MAX_MS = 15 * 60000;
function cpVoce(st, lezId, n) { return ((st.cp || {})[lezId] || []).find(x => x.n === +n) || null; }
function cpAperto(c) { return !!c && !c.fine && Date.now() - c.inizio < CP_DURATA_MAX_MS; }
function cpFirmabile(c) { return !!c && Date.now() < (c.fine || (c.inizio + CP_DURATA_MAX_MS)) + 3 * 60000; }
/** La firma «normale» di questa persona per la lezione (foglio, dall'ultimo giro, oppure qui): {uscita} o null. */
async function firmaNormale(env, st, lezId, ce, email, mat) {
  const fm = (st.firmati || {})[lezId] || {};
  const r = await env.DB.prepare('SELECT uscita FROM firme WHERE lez = ? AND (ec = ? OR mat = ?) LIMIT 1').bind(lezId, ce, mat || '-').all();
  const qui = (r.results || [])[0];
  if (qui) return { uscita: String(qui.uscita || '') };
  if ((fm.e || {})[ce] || (fm.e || {})[email] || (mat && (fm.m || {})[mat])) return { uscita: String((fm.u || {})[ce] || '') };
  return null;
}
function giaInLista(c, uscita) {   // uscita indicata prima del contrappello (+ margine): è già nella lista, non deve rifirmare
  if (!uscita) return false;
  const limite = minuti(roma(c.inizio).ora) + (typeof c.m === 'number' && c.m >= 0 ? c.m : 2);
  return minuti(uscita) <= limite;
}
/** Tutti i controlli della rifirma; {g} = a Google, {err} = risposta definitiva, altrimenti i dati. */
async function controlliCp(env, c, tess, d) {
  const st = c.stato;
  const n = /^[12]$/.test(String(d.cp)) ? +d.cp : 0;
  if (!n) return { g: 'contrappello' };
  if (d.priv === true) return { g: 'incognito' };
  const lez = st.lez && st.lez[String(d.l || '')];
  if (!lez || lez.sp) return { g: 'lezione' };
  const cp = cpVoce(st, lez.id, n);
  if (!cp) return { g: 'contrappello' };
  const email = tess.email;
  if (!(await passValido(c, lez.id + '~c' + n, email, d.pass))) return { g: 'qr' };
  const ce = emailCanonica(st, email);
  const mEmail = matricolaDaEmail(st, email);
  const mia = await firmaNormale(env, st, lez.id, ce, email, mEmail);
  if (mia && giaInLista(cp, mia.uscita)) return { g: 'gia-in-lista' };
  if (!cpFirmabile(cp)) return { g: 'chiuso' };
  const matricola = alias(st, d.matricola);
  if (!/^[A-Z0-9]{3,20}$/.test(matricola)) return { g: 'matricola' };
  if (!mEmail || mEmail !== matricola) return { g: 'matricola-email' };
  if ((st.tolti || {})[lez.id + '|' + matricola] || (st.tolti || {})[lez.id + '|' + ce]) return { g: 'tolto' };
  const gruppi = lez.gruppo === 'Entrambi' ? ['Pari', 'Dispari'] : [lez.gruppo];
  let uff = null;
  for (const g of gruppi) { const x = c.stud && c.stud[g] && c.stud[g][matricola]; if (x) { uff = x; break; } }
  if (!uff) return { g: 'elenco' };
  if (!nomeTorna(uff, d.nome, d.cognome)) return { g: 'nome' };
  if (!mia) return { g: 'senza-firma' };   // il contrappello conferma una presenza: lo dice (e lo registra) Google
  const disp = /^[A-Za-z0-9_-]{16,48}$/.test(String(d.disp || '')) ? String(d.disp) : '';
  const cf = (((st.cpF || {})[lez.id] || {})[n]) || {};
  const r = await env.DB.prepare('SELECT ec, mat, idem, disp FROM rifirme WHERE lez = ? AND n = ? AND (ec = ? OR mat = ? OR (disp <> \'\' AND disp = ?))').bind(lez.id, n, ce, matricola, disp || '-').all();
  const righe = r.results || [];
  return { lez, n, email, ce, matricola, uff, disp, cf, righe };
}
const GIA_CP = 'Hai già firmato questo contrappello.';
function giaRifirmato(x, idem) {
  const mia = x.righe.find(r => r.ec === x.ce);
  if (mia && idem && mia.idem === idem) return { stessa: true };
  if (mia || x.righe.some(r => r.mat === x.matricola) || (x.cf.e || {})[x.ce] || (x.cf.e || {})[x.email] || (x.cf.m || {})[x.matricola]) return { err: GIA_CP };
  if (x.disp && (x.righe.some(r => r.disp === x.disp && r.ec !== x.ce) || ((x.cf.d || {})[x.disp] && x.cf.d[x.disp] !== x.ce))) return { g: 'stesso-telefono' };
  return null;
}
async function verificaCp(env, c, tess, d) {
  const x = await controlliCp(env, c, tess, d);
  if (x.g) return aGoogle(x.g);
  const gia = giaRifirmato(x, '');
  if (gia && gia.err) return { err: gia.err };
  if (gia) return aGoogle(gia.g || 'gia');
  return { ok: { nome: x.uff[1], cognome: x.uff[0], matricola: x.matricola, n: x.n } };
}
async function inviaCp(env, c, tess, d) {
  const x = await controlliCp(env, c, tess, d);
  if (x.g) return aGoogle(x.g);
  const firma = String(d.firma || '');
  if (!/^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(firma) || firma.length > MAX_FIRMA) return aGoogle('firma');
  const imp = /^[a-z0-9]{6,24}$/.test(String(d.imp || '')) ? String(d.imp) : '';
  const idem = /^[A-Za-z0-9]{10,40}$/.test(String(d.idem || '')) ? String(d.idem) : '';
  const esito = { nome: x.uff[1], n: x.n, email: x.email, cf: 1 };
  const gia = giaRifirmato(x, idem);
  if (gia && gia.stessa) return { ok: esito };
  if (gia && gia.err) return { err: gia.err };
  if (gia) return aGoogle(gia.g);
  const id = 'r' + crypto.randomUUID().replace(/-/g, '').slice(0, 19);
  try {
    await env.DB.prepare('INSERT INTO rifirme (id, lez, n, email, ec, mat, disp, imp, nome, cognome, firma, ora, t, d, idem) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, x.lez.id, x.n, x.email, x.ce, x.matricola, x.disp, imp, x.uff[1], x.uff[0], firma, Date.now(), String(d._t || ''), String(d._d || ''), idem).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e && e.message))) return { err: GIA_CP };
    throw e;
  }
  return { ok: esito };
}

/* ---------------- apri: il «timbro» all'apertura del link (come apriVeloce_ + infoLezione del foglio) ---------------- */
async function codiceQr(c, id, passo) { return passo.toString(36) + '-' + (await hmac(c.segreto, 'q|' + id + '|' + passo, 12)); }
async function qrOk(c, id, q, quando) {   // come verificaQr_: true solo se «ok»
  const m = /^([0-9a-z]{1,12})-([A-Za-z0-9_\-]{12})$/.exec(String(q || ''));
  if (!m) return false;
  const passo = parseInt(m[1], 36);
  if (!ugualI(await codiceQr(c, id, passo), String(q))) return false;
  const ora = Math.floor(quando / QR_PASSO_MS), dentro = quando % QR_PASSO_MS;
  if (passo === ora) return true;
  if (passo < ora && quando - (passo + 1) * QR_PASSO_MS < QR_TOLLERANZA_MS) return true;
  if (passo === ora + 1 && dentro > QR_PASSO_MS - 1000) return true;
  return false;
}
function ugualI(a, b) { return uguali(a, b); }
async function passCrea(c, id, email) {
  const t = Math.floor(Date.now() / 1000).toString(36);
  return t + '-' + (await hmac(c.segreto, 'p|' + id + '|' + emailCanonica(c.stato, email) + '|' + t, 16));
}
async function hashB64(alg, testo, n) {
  const d = new Uint8Array(await crypto.subtle.digest(alg, enc.encode(testo)));
  return b64url(d).slice(0, n);   // come Utilities.base64EncodeWebSafe(...).slice(0, n)
}
async function apri(env, c, tess, a, arrivo, origine) {
  const st = c.stato, gl = c.glob;
  if (!gl) return aGoogle('glob');
  const l = /^[A-Za-z0-9_\-]{1,40}$/.test(String(a.l || '')) ? String(a.l) : '';
  if (!l) return aGoogle('link');
  if (a.t) return aGoogle('invito');
  if (a.c) return apriCp(env, c, tess, a, l, arrivo, origine);
  const email = tess.email, q = String(a.q || '').slice(0, 40);
  // ha già firmato? la pagina «hai già firmato» (con l'orario di uscita) subito, anche a firme chiuse, come infoLezione
  const lez0 = st.lez && st.lez[l];
  if (lez0 && !lez0.sp) {
    const ce0 = emailCanonica(st, email), mt0 = matricolaDaEmail(st, email);
    const gia = await firmaNormale(env, st, lez0.id, ce0, email, mt0);
    if (gia) {
      const info = await infoPagina(c, lez0, email, ce0, mt0, '', '');
      if (!info) return aGoogle('profilo');
      info.firmato = { uscita: gia.uscita || '', nome: info._uff[1] };
      delete info._uff;
      return { ok: { l: l, q: q, cp: '', inv: '', pass: '', qrEsito: '', admin: info.admin ? '1' : '', home: c.glob.home || '', pre: JSON.stringify(info), cf: origine, ms: { cf: Date.now() - arrivo } } };
    }
  }
  const lez = lezAperta(st, l);
  if (!lez) return aGoogle('lezione');
  let pass = '', esito = '';
  if (lez.soloQr) {
    if (!q || !(await qrOk(c, lez.id, q, arrivo))) return aGoogle('qr');   // QR mancante, falso o vecchio: lo scrive Google nel registro
    pass = await passCrea(c, lez.id, email); esito = 'ok';
  }
  const ce = emailCanonica(st, email), mt = matricolaDaEmail(st, email);
  const fm = (st.firmati || {})[lez.id] || {};
  if ((fm.e || {})[ce] || (fm.e || {})[email] || (mt && (fm.m || {})[mt])) return aGoogle('firmato');   // ha già firmato: la pagina col suo orario di uscita la dà Google
  const r = await env.DB.prepare('SELECT 1 AS x FROM firme WHERE lez = ? AND (ec = ? OR mat = ?) LIMIT 1').bind(lez.id, ce, mt || '-').all();
  if ((r.results || []).length) return aGoogle('firmato');
  const info = await infoPagina(c, lez, email, ce, mt, esito, pass);
  if (!info) return aGoogle('profilo');   // fuori dagli elenchi (o account senza matricola): saluto e omonimi li calcola Google
  delete info._uff;
  return { ok: { l: l, q: q, cp: '', inv: '', pass: pass, qrEsito: esito, admin: info.admin ? '1' : '', home: c.glob.home || '', pre: JSON.stringify(info), cf: origine, ms: { cf: Date.now() - arrivo } } };
}
/** I dati della pagina come infoLezione del foglio (null se la persona non è negli elenchi). */
async function infoPagina(c, lez, email, ce, mt, esito, pass) {
  const gl = c.glob;
  let uff = null;
  if (mt) for (const g of ['Pari', 'Dispari']) { const x = c.stud && c.stud[g] && c.stud[g][mt]; if (x) { uff = x; break; } }
  if (!uff) return null;
  const kt = 'TEMA_' + (await hashB64('MD5', ce, 16));
  const kn = 'NV_f_' + (await hashB64('SHA-256', ce, 16));
  const ora = Date.now(), r2 = roma(ora);
  const adm = !!email && (gl.adm || []).indexOf(email) !== -1 || (!!gl.owner && email === gl.owner);
  return {
    nome: lez.nome, data: lez.data, aperta: !!(lez.flag && (!lez.fino || ora < lez.fino)), scaduta: !!(lez.flag && lez.fino && ora >= lez.fino),
    linkMin: gl.linkMin, gruppo: lez.gruppo, soloQr: !!lez.soloQr, qr: esito, pass: pass,
    email: email, matricola: mt, admin: adm,
    contatto: gl.contatto, contatti: gl.contatti, whatsapp: gl.whatsapp,
    ai: true, oggi: r2.data === lez.data, ora: r2.ora,
    novita: { versione: gl.novita.versione, ultima: gl.novita.ultima, data: gl.novita.data, visto: (gl.nv || {})[kn] === gl.novita.ultima, conEmail: true, storia: gl.novita.storia },
    altroAccount: '', omonimi: false, nomeMio: String(uff[1] || '').split(' ')[0] || '', tema: (gl.temi || {})[kt] || null,
    _uff: uff
  };
}
/** Apertura del QR del contrappello (come apriVeloce_ con c=1|2 + infoLezione con cp). */
async function apriCp(env, c, tess, a, l, arrivo, origine) {
  const st = c.stato;
  const n = /^[12]$/.test(String(a.c || '')) ? +a.c : 0;
  if (!n) return aGoogle('contrappello');
  const lez = st.lez && st.lez[l];
  if (!lez || lez.sp) return aGoogle('lezione');
  const cp = cpVoce(st, lez.id, n);
  if (!cp) return aGoogle('contrappello');
  const email = tess.email, q = String(a.q || '').slice(0, 40), chiave = lez.id + '~c' + n;
  const ce = emailCanonica(st, email), mt = matricolaDaEmail(st, email);
  const mia = await firmaNormale(env, st, lez.id, ce, email, mt);
  if (!mia) return aGoogle('senza-firma');                   // il messaggio (e il registro) li dà Google
  if (giaInLista(cp, mia.uscita)) return aGoogle('gia-in-lista');
  const cf = (((st.cpF || {})[lez.id] || {})[n]) || {};
  const r = await env.DB.prepare('SELECT 1 AS x FROM rifirme WHERE lez = ? AND n = ? AND (ec = ? OR mat = ?) LIMIT 1').bind(lez.id, n, ce, mt || '-').all();
  if ((r.results || []).length || (cf.e || {})[ce] || (cf.e || {})[email] || (mt && (cf.m || {})[mt])) {   // ha già rifirmato: lo dice subito
    const info = await infoPagina(c, lez, email, ce, mt, '', '');
    if (!info) return aGoogle('profilo');
    delete info._uff;
    info.cp = n; info.cpAperto = cpAperto(cp); info.cpFatto = true;
    return { ok: { l: l, q: q, cp: String(n), inv: '', pass: '', qrEsito: '', admin: info.admin ? '1' : '', home: c.glob.home || '', pre: JSON.stringify(info), cf: origine, ms: { cf: Date.now() - arrivo } } };
  }
  if (!q || !cpAperto(cp) || !(await qrOk(c, chiave, q, arrivo))) return aGoogle('qr');
  const pass = await passCrea(c, chiave, email);
  const info = await infoPagina(c, lez, email, ce, mt, 'ok', pass);
  if (!info) return aGoogle('profilo');
  const uff = info._uff;
  delete info._uff;
  info.cp = n; info.cpAperto = true; info.precompila = { nome: uff[1], cognome: uff[0], matricola: mt }; info.cpFatto = false;
  return { ok: { l: l, q: q, cp: String(n), inv: '', pass: pass, qrEsito: 'ok', admin: info.admin ? '1' : '', home: c.glob.home || '', pre: JSON.stringify(info), cf: origine, ms: { cf: Date.now() - arrivo } } };
}

/* ---------------- richieste della pagina (stessa forma di doPost del foglio) ---------------- */
async function pagina(req, env) {
  const arrivo = Date.now();
  let q = null;
  try { q = JSON.parse(await req.text()); } catch (e) {}
  if (!q || typeof q !== 'object' || typeof q.fn !== 'string') return aGoogle('richiesta');
  await prepara(env.DB);
  const c = await conf(env.DB);
  if (!c.segreto || !c.stato || !c.stud || Date.now() - (c.stato.ts || 0) > STATO_MAX_MS || !c.stato.attivo) return aGoogle('stato');
  const tess = await tessera(c, q.t, q.d);
  if (!tess) return aGoogle('tessera');
  if (q.fn === 'apri') return apri(env, c, tess, (q.a && typeof q.a === 'object' && !Array.isArray(q.a)) ? q.a : {}, arrivo, new URL(req.url).origin);
  const d = Object.assign({}, (Array.isArray(q.a) && q.a[0] && typeof q.a[0] === 'object') ? q.a[0] : {});
  if (q.fn === 'verificaStudente') return verifica(env, c, tess, d);
  if (q.fn === 'invia') { d._t = q.t; d._d = q.d; return invia(env, c, tess, d, arrivo); }
  if (q.fn === 'inviaContrappello') { d._t = q.t; d._d = q.d; return inviaCp(env, c, tess, d); }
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
    if (q.glob) await salvaConf(env.DB, 'glob', JSON.stringify(q.glob));
    if (q.stato) { q.stato.ts = Date.now(); await salvaConf(env.DB, 'stato', JSON.stringify(q.stato)); }
    // cf6: le firme in attesa si mandano senza segnarle come «prese» (una scrittura in meno ciascuna): se il foglio non
    // risponde arrivano di nuovo al giro dopo, e il foglio le riconosce (stesso id / stessa email) senza scriverle due volte
    const max = Math.max(1, Math.min(400, +q.max || 200));
    const r = await env.DB.prepare('SELECT id, lez, email, mat, disp, imp, nome, cognome, uscita, firma, ora, t, d FROM firme WHERE stato IN (0, 1) ORDER BY ora LIMIT ?').bind(max).all();
    const firme = r.results || [];
    const r3 = await env.DB.prepare('SELECT id, lez, n, email, mat, disp, imp, nome, cognome, firma, ora, t, d FROM rifirme WHERE stato IN (0, 1) ORDER BY ora LIMIT ?').bind(max).all();
    const rifirme = r3.results || [];
    const c2 = await conf(env.DB, true);
    return { ok: true, versione: VERSIONE, firme: firme, rifirme: rifirme, haSegreto: !!c2.segreto, studH: (c2.stud && c2.stud._h) || '', globH: (c2.glob && c2.glob._h) || '' };
  }
  if (q.op === 'stato') {   // una lezione è appena cambiata (creata, aperta, chiusa, cancellata): solo lo stato, subito
    if (!q.stato || typeof q.stato !== 'object') return { err: 'stato mancante' };
    q.stato.ts = Date.now();
    await salvaConf(env.DB, 'stato', JSON.stringify(q.stato));
    return { ok: true };
  }
  if (q.op === 'fatto') {
    const ok = (q.ok || []).map(String), ko = (q.ko || []).filter(x => Array.isArray(x)), ancora = (q.ancora || []).map(String);
    // cf6: insieme alla conferma arriva lo stato rifatto DOPO la scrittura (chi ha firmato lo sa già il foglio):
    // così le firme scritte si cancellano subito, senza restare qui due giorni
    if (q.stato && typeof q.stato === 'object') { q.stato.ts = Date.now(); await salvaConf(env.DB, 'stato', JSON.stringify(q.stato)); }
    const st = [];
    ancora.forEach(id => st.push(env.DB.prepare('UPDATE firme SET stato = 0 WHERE id = ? AND stato = 1').bind(id)));
    ok.forEach(id => st.push(q.stato ? env.DB.prepare('DELETE FROM firme WHERE id = ?').bind(id) : env.DB.prepare("UPDATE firme SET stato = 2, firma = '', t = '', d = '' WHERE id = ?").bind(id)));
    ko.forEach(x => st.push(env.DB.prepare("UPDATE firme SET stato = 3, firma = '', t = '', d = '', motivo = ? WHERE id = ?").bind(String(x[1] || '').slice(0, 300), String(x[0]))));
    // dopo 2 giorni non serve più niente (servivano solo a dire «hai già firmato» prima del giro)
    st.push(env.DB.prepare('DELETE FROM firme WHERE stato >= 2 AND ora < ?').bind(Date.now() - 2 * 86400000));
    // le stesse risposte per le rifirme del contrappello (gli id iniziano con «r»)
    ancora.filter(id => id[0] === 'r').forEach(id => st.push(env.DB.prepare('UPDATE rifirme SET stato = 0 WHERE id = ? AND stato = 1').bind(id)));
    ok.filter(id => id[0] === 'r').forEach(id => st.push(q.stato ? env.DB.prepare('DELETE FROM rifirme WHERE id = ?').bind(id) : env.DB.prepare("UPDATE rifirme SET stato = 2, firma = '', t = '', d = '' WHERE id = ?").bind(id)));
    ko.filter(x => String(x[0])[0] === 'r').forEach(x => st.push(env.DB.prepare("UPDATE rifirme SET stato = 3, firma = '', t = '', d = '', motivo = ? WHERE id = ?").bind(String(x[1] || '').slice(0, 300), String(x[0]))));
    st.push(env.DB.prepare('DELETE FROM rifirme WHERE stato >= 2 AND ora < ?').bind(Date.now() - 2 * 86400000));
    if (st.length) await env.DB.batch(st);
    return { ok: true };
  }
  if (q.op === 'attesa') {   // per il professore: chi ha firmato (n = 0) o rifirmato (n = 1|2) qui e il foglio non l'ha ancora scritto
    const lez = String(q.lez || ''), n = +q.n || 0, noti = {};
    (Array.isArray(q.noti) ? q.noti : []).slice(0, 800).forEach(x => { noti[String(x)] = 1; });
    const r = n
      ? await env.DB.prepare('SELECT id, email, mat, nome, cognome, ora, ' + (q.firma ? 'firma' : "'' AS firma") + ' FROM rifirme WHERE lez = ? AND n = ? AND stato IN (0, 1) ORDER BY ora DESC LIMIT 800').bind(lez, n).all()
      : await env.DB.prepare('SELECT id, email, mat, nome, cognome, uscita, ora, ' + (q.firma ? 'firma' : "'' AS firma") + ' FROM firme WHERE lez = ? AND stato IN (0, 1) ORDER BY ora DESC LIMIT 800').bind(lez).all();
    const righe = (r.results || []).map(x => { if (noti[x.id]) x.firma = ''; return x; });
    return { ok: true, righe: righe, gen: righe.length ? righe.length + '.' + righe[0].ora : '' };
  }
  if (q.op === 'togli') {   // il professore ha tolto chi è ancora qui in attesa: non verrà scritto
    const id = String(q.id || '');
    await env.DB.batch([
      env.DB.prepare("UPDATE firme SET stato = 3, firma = '', motivo = 'tolto dal professore' WHERE id = ? AND stato IN (0, 1)").bind(id),
      env.DB.prepare("UPDATE rifirme SET stato = 3, firma = '', motivo = 'tolto dal professore' WHERE id = ? AND stato IN (0, 1)").bind(id)
    ]);
    if (q.lez && q.mat) await env.DB.prepare("UPDATE rifirme SET stato = 3, firma = '', motivo = 'tolto dal professore' WHERE lez = ? AND mat = ? AND stato IN (0, 1)").bind(String(q.lez), String(q.mat)).run();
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
      if (url.pathname === '/salute') { let md5 = false; try { md5 = (await hashB64('MD5', 'a', 16)) === 'DMF1ucDxtqgxw5ni'; } catch (e) {} return risposta({ ok: true, versione: VERSIONE, md5: md5 }); }
      return risposta({ err: 'Non trovato.' }, 404);
    } catch (e) {
      console.log('errore: ' + (e && e.stack || e));
      return risposta(aGoogle('errore'));
    }
  }
};
