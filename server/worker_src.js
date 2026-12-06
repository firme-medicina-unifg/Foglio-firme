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

const VERSIONE = 'cf18';
// cf12 (6/12): area riservata sul Worker (POST /v2), in modalità ombra: solo il proprietario, sulla copia del database.
// cf11 (6/12): postino delle email. Il Worker mette le email in coda (tabella posta); il foglio, al giro di ogni minuto,
// le prende (op «posta»), le spedisce con il suo account e conferma (op «postaFatto»). Google non riceve mai chiamate da fuori.
// cf7 (5/12): le pagine (firme, area riservata, area professore) stanno QUI, e si entra con «Accedi con Google»:
// Google firma un biglietto con l'email, qui si controlla la firma di Google e si dà la tessera / il lasciapassare.
const GCID = '__GCID__';             // ID client OAuth (pubblico, non è un segreto)
const TESSERA_GIORNI = 60, PASS_ACC_GIORNI = 60;
const PAGINE = __PAGINE__;           // le pagine, messe qui quando si pubblica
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
/* ===== Spostamento completo su Cloudflare (dicembre 2026): tabelle «vere» che sostituiscono il foglio ===== */
const SCHEMA2 = ["CREATE TABLE IF NOT EXISTS lezioni (\n  id          TEXT PRIMARY KEY,\n  nome        TEXT NOT NULL,\n  data        TEXT NOT NULL,            \n  creata      INTEGER NOT NULL,         \n  aperta      INTEGER NOT NULL DEFAULT 0,   \n  gruppo      TEXT NOT NULL DEFAULT 'Entrambi',   \n  prof        TEXT NOT NULL DEFAULT '', \n  solo_qr     INTEGER NOT NULL DEFAULT 0,\n  fino        INTEGER,                  \n  riaperture  INTEGER NOT NULL DEFAULT 0,\n  cal         TEXT,                     \n  prof_fisso  TEXT                      \n)", "CREATE INDEX IF NOT EXISTS lezioni_data ON lezioni (data)", "CREATE TABLE IF NOT EXISTS registro (\n  id          TEXT PRIMARY KEY,\n  lez         TEXT NOT NULL,\n  ora         INTEGER NOT NULL,\n  email       TEXT NOT NULL DEFAULT '',\n  cognome     TEXT NOT NULL DEFAULT '',\n  nome        TEXT NOT NULL DEFAULT '',\n  matricola   TEXT NOT NULL,\n  firma       TEXT NOT NULL DEFAULT '', \n  uscita      TEXT NOT NULL DEFAULT '', \n  dispositivo TEXT NOT NULL DEFAULT '',\n  impronta    TEXT NOT NULL DEFAULT ''\n)", "CREATE UNIQUE INDEX IF NOT EXISTS registro_lez_mat ON registro (lez, matricola)", "CREATE INDEX IF NOT EXISTS registro_mat ON registro (matricola)", "CREATE TABLE IF NOT EXISTS contrappelli (\n  lez     TEXT NOT NULL,\n  n       INTEGER NOT NULL,\n  inizio  INTEGER NOT NULL,\n  fine    INTEGER,\n  margine INTEGER NOT NULL DEFAULT 0,\n  dati    TEXT,                          \n  PRIMARY KEY (lez, n)\n)", "CREATE TABLE IF NOT EXISTS rifirme_reg (\n  id          TEXT PRIMARY KEY,\n  lez         TEXT NOT NULL,\n  n           INTEGER NOT NULL,\n  ora         INTEGER NOT NULL,\n  email       TEXT NOT NULL DEFAULT '',\n  cognome     TEXT NOT NULL DEFAULT '',\n  nome        TEXT NOT NULL DEFAULT '',\n  matricola   TEXT NOT NULL,\n  firma       TEXT NOT NULL DEFAULT '',\n  dispositivo TEXT NOT NULL DEFAULT '',\n  impronta    TEXT NOT NULL DEFAULT ''\n)", "CREATE UNIQUE INDEX IF NOT EXISTS rifirme_reg_lez_n_mat ON rifirme_reg (lez, n, matricola)", "CREATE TABLE IF NOT EXISTS studenti (\n  matricola TEXT PRIMARY KEY,\n  cognome   TEXT NOT NULL,\n  nome      TEXT NOT NULL,\n  gruppo    TEXT NOT NULL CHECK (gruppo IN ('Pari', 'Dispari')),\n  ordine    INTEGER NOT NULL DEFAULT 0     \n)", "CREATE INDEX IF NOT EXISTS studenti_gruppo ON studenti (gruppo, ordine)", "CREATE TABLE IF NOT EXISTS richieste (\n  id        TEXT PRIMARY KEY,\n  lez       TEXT NOT NULL,\n  inviata   INTEGER NOT NULL,\n  email     TEXT NOT NULL DEFAULT '',\n  cognome   TEXT NOT NULL DEFAULT '',\n  nome      TEXT NOT NULL DEFAULT '',\n  matricola TEXT NOT NULL DEFAULT '',\n  motivo    TEXT NOT NULL DEFAULT '',\n  firma     TEXT NOT NULL DEFAULT '',\n  stato     TEXT NOT NULL DEFAULT '',\n  controllo TEXT NOT NULL DEFAULT '',\n  uscita    TEXT NOT NULL DEFAULT ''\n)", "CREATE INDEX IF NOT EXISTS richieste_lez ON richieste (lez)", "CREATE TABLE IF NOT EXISTS feedback (\n  id        TEXT PRIMARY KEY,\n  lez       TEXT NOT NULL DEFAULT '',\n  inviato   INTEGER NOT NULL,\n  tipo      TEXT NOT NULL DEFAULT '',\n  messaggio TEXT NOT NULL DEFAULT '',\n  email     TEXT NOT NULL DEFAULT '',\n  lezione   TEXT NOT NULL DEFAULT '',\n  stato     TEXT NOT NULL DEFAULT '',\n  voto      TEXT NOT NULL DEFAULT ''\n)", "CREATE TABLE IF NOT EXISTS alias (\n  vecchia     TEXT PRIMARY KEY,\n  nuova       TEXT NOT NULL,\n  nome        TEXT NOT NULL DEFAULT '',\n  aggiunta_da TEXT NOT NULL DEFAULT ''\n)", "CREATE TABLE IF NOT EXISTS rappresentanti (\n  email TEXT PRIMARY KEY,\n  nome  TEXT NOT NULL DEFAULT ''\n)", "CREATE TABLE IF NOT EXISTS archivio (\n  lez       TEXT PRIMARY KEY,\n  nome      TEXT NOT NULL,\n  data      TEXT NOT NULL,\n  gruppo    TEXT NOT NULL DEFAULT '',\n  presenze  TEXT NOT NULL DEFAULT '',   \n  archiviata INTEGER\n)", "CREATE TABLE IF NOT EXISTS sicurezza (\n  id       INTEGER PRIMARY KEY AUTOINCREMENT,\n  quando   INTEGER NOT NULL,\n  account  TEXT NOT NULL DEFAULT '',\n  evento   TEXT NOT NULL DEFAULT '',\n  dettaglio TEXT NOT NULL DEFAULT ''\n)", "CREATE INDEX IF NOT EXISTS sicurezza_quando ON sicurezza (quando)", "CREATE TABLE IF NOT EXISTS impara (\n  id          TEXT PRIMARY KEY,\n  creata      INTEGER NOT NULL,\n  fonte       TEXT NOT NULL DEFAULT '',\n  testo       TEXT NOT NULL DEFAULT '',\n  stato       TEXT NOT NULL DEFAULT '',\n  approvata_da TEXT NOT NULL DEFAULT ''\n)", "CREATE TABLE IF NOT EXISTS proprieta (\n  k TEXT PRIMARY KEY,\n  v TEXT NOT NULL\n)", "CREATE TABLE IF NOT EXISTS memoria (\n  k     TEXT PRIMARY KEY,\n  v     TEXT NOT NULL,\n  scade INTEGER NOT NULL\n)", "CREATE INDEX IF NOT EXISTS memoria_scade ON memoria (scade)", "CREATE TABLE IF NOT EXISTS posta (\n  id        TEXT PRIMARY KEY,\n  creata    INTEGER NOT NULL,\n  a         TEXT NOT NULL,        \n  oggetto   TEXT NOT NULL,\n  html      TEXT NOT NULL,\n  allegati  TEXT,                 \n  tentativi INTEGER NOT NULL DEFAULT 0,\n  stato     INTEGER NOT NULL DEFAULT 0,   \n  errore    TEXT\n)", "CREATE INDEX IF NOT EXISTS posta_stato ON posta (stato, creata)"];
let PRONTO2 = false;
async function prepara2(db) {
  if (PRONTO2) return;
  await db.batch(SCHEMA2.map(x => db.prepare(x)));
  // cf14: colonne nuove della posta (la tabella c'è già sul server): ALTER una volta sola, poi l'errore «duplicate column» si ignora
  for (const col of ['rispondi', 'ccn', 'nome']) { try { await db.prepare('ALTER TABLE posta ADD COLUMN ' + col + ' TEXT').run(); } catch (e) {} }
  for (const t of ['registro', 'rifirme_reg']) { try { await db.prepare('ALTER TABLE ' + t + ' ADD COLUMN idem TEXT').run(); } catch (e) {} }   // cf16: la stessa firma rimandata
  PRONTO2 = true;
}
const MIGRA = {
  lezioni: ['id', 'nome', 'data', 'creata', 'aperta', 'gruppo', 'prof', 'solo_qr', 'fino', 'riaperture', 'cal', 'prof_fisso'],
  registro: ['id', 'lez', 'ora', 'email', 'cognome', 'nome', 'matricola', 'firma', 'uscita', 'dispositivo', 'impronta'],
  rifirme_reg: ['id', 'lez', 'n', 'ora', 'email', 'cognome', 'nome', 'matricola', 'firma', 'dispositivo', 'impronta'],
  studenti: ['matricola', 'cognome', 'nome', 'gruppo', 'ordine'],
  richieste: ['id', 'lez', 'inviata', 'email', 'cognome', 'nome', 'matricola', 'motivo', 'firma', 'stato', 'controllo', 'uscita'],
  feedback: ['id', 'lez', 'inviato', 'tipo', 'messaggio', 'email', 'lezione', 'stato', 'voto'],
  alias: ['vecchia', 'nuova', 'nome', 'aggiunta_da'],
  rappresentanti: ['email', 'nome'],
  archivio: ['lez', 'nome', 'data', 'gruppo', 'presenze', 'archiviata'],
  sicurezza: ['quando', 'account', 'evento', 'dettaglio'],
  impara: ['id', 'creata', 'fonte', 'testo', 'stato', 'approvata_da'],
  proprieta: ['k', 'v']
};
/** Copia dal foglio: righe come array JSON (stringa), inserite con UNA istruzione (json_each). «pieno» = prima svuota. */
async function migra(env, q) {
  await prepara2(env.DB);
  const col = MIGRA[q.tab];
  if (!col) return { err: 'tabella sconosciuta' };
  const righe = String(q.righeJ || '[]');
  const sel = col.map((c, i) => "json_extract(value, '$[" + i + "]')").join(', ');
  const st = [];
  if (q.pieno) st.push(env.DB.prepare('DELETE FROM ' + q.tab));
  st.push(env.DB.prepare('INSERT OR REPLACE INTO ' + q.tab + ' (' + col.join(', ') + ') SELECT ' + sel + ' FROM json_each(?)').bind(righe));
  await env.DB.batch(st);
  return { ok: true };
}
async function migraConta(env) {
  await prepara2(env.DB);
  const t = Object.keys(MIGRA);
  const r = await env.DB.prepare('SELECT ' + t.map(x => '(SELECT COUNT(*) FROM ' + x + ') AS ' + x).join(', ')).first();
  return { ok: true, conta: r };
}
/* ===== Postino (cf11): coda delle email su D1, le spedisce il foglio Google al suo giro ===== */
const POSTA_TENTATIVI = 5;
const POSTA_MAX_BYTE = 20 * 1024 * 1024;   // limite di MailApp per messaggio (allegati compresi)
function soloUnifg(lista) {
  const a = (Array.isArray(lista) ? lista : String(lista || '').split(/[,;\s]+/)).map(x => String(x).trim().toLowerCase()).filter(Boolean);
  if (!a.length || a.length > 20) return null;
  for (const x of a) if (!DOMINIO.test(x)) return null;
  return Array.from(new Set(a)).join(',');
}
/** Mette in coda un'email. m = {a, oggetto, html, allegati:[{nome,tipo,b64}]}. Solo destinatari @unifg.it. */
async function accoda(env, m) {
  await prepara2(env.DB);
  const a = soloUnifg(m && m.a);
  if (!a) return { err: 'Destinatario non valido: si scrive solo a indirizzi @unifg.it.' };
  const oggetto = String(m.oggetto || '').replace(/[\r\n]+/g, ' ').slice(0, 250);
  const html = String(m.html || '');
  if (!oggetto || !html) return { err: 'Email vuota.' };
  let all = null;
  if (Array.isArray(m.allegati) && m.allegati.length) {
    const l = m.allegati.slice(0, 5).map(x => ({ nome: String(x.nome || 'allegato').replace(/[\\/:*?"<>|\r\n]+/g, '_').slice(0, 120), tipo: String(x.tipo || 'application/octet-stream').slice(0, 100), b64: String(x.b64 || '') }));
    for (const x of l) if (!/^[A-Za-z0-9+/=]*$/.test(x.b64)) return { err: 'Allegato non valido.' };
    all = JSON.stringify(l);
  }
  if (html.length + (all ? all.length * 0.75 : 0) > POSTA_MAX_BYTE) return { err: 'Email troppo grande.' };
  // cf14: «rispondi a», copia nascosta e nome del mittente (il PDF al professore parte a nome del rappresentante)
  const rispondi = m.rispondi ? soloUnifg(m.rispondi) : '', ccn = m.ccn ? soloUnifg(m.ccn) : '';
  if ((m.rispondi && !rispondi) || (m.ccn && !ccn)) return { err: 'Destinatario non valido: si scrive solo a indirizzi @unifg.it.' };
  const nome = String(m.nome || '').replace(/[\r\n<>"]+/g, ' ').trim().slice(0, 80);
  const id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  await env.DB.prepare('INSERT INTO posta (id, creata, a, oggetto, html, allegati, rispondi, ccn, nome) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, Date.now(), a, oggetto, html, all, rispondi || null, ccn || null, nome || null).run();
  return { ok: true, id: id };
}
async function postaDaMandare(env, max) {
  await prepara2(env.DB);
  // in coda, al massimo POSTA_TENTATIVI; dopo un errore si riprova al giro dopo (il foglio gira ogni minuto)
  const r = await env.DB.prepare('SELECT id, a, oggetto, html, allegati, tentativi, rispondi, ccn, nome FROM posta WHERE stato = 0 ORDER BY creata LIMIT ?').bind(Math.max(1, Math.min(20, +max || 10))).all();
  return { ok: true, posta: r.results || [] };
}
async function postaFatto(env, q) {
  await prepara2(env.DB);
  const st = [];
  (q.ok || []).map(String).forEach(id => st.push(env.DB.prepare('UPDATE posta SET stato = 1, html = \'\', allegati = NULL, errore = NULL WHERE id = ?').bind(id)));
  (q.ko || []).filter(x => Array.isArray(x)).forEach(x => st.push(env.DB.prepare('UPDATE posta SET tentativi = tentativi + 1, errore = ?, stato = CASE WHEN tentativi + 1 >= ? THEN 2 ELSE 0 END WHERE id = ?').bind(String(x[1] || '').slice(0, 300), POSTA_TENTATIVI, String(x[0]))));
  // le spedite si cancellano dopo 7 giorni, le non spedite dopo 30
  st.push(env.DB.prepare('DELETE FROM posta WHERE (stato = 1 AND creata < ?) OR (stato = 2 AND creata < ?)').bind(Date.now() - 7 * 86400000, Date.now() - 30 * 86400000));
  await env.DB.batch(st);
  return { ok: true };
}
/* configurazione in memoria per qualche secondo (ogni lettura costa righe del piano gratuito) */
let CONF = null, CONF_T = 0;
async function conf(db, fresca) {
  if (!fresca && CONF && Date.now() - CONF_T < 5000) return CONF;
  const r = await db.prepare("SELECT k, v FROM conf WHERE k IN ('chiave','segreto','stato','stud','glob','v2')").all();
  const o = {};
  (r.results || []).forEach(x => { o[x.k] = x.v; });
  CONF = { chiave: o.chiave || '', segreto: o.segreto || '', stato: o.stato ? JSON.parse(o.stato) : null, stud: o.stud ? JSON.parse(o.stud) : null, glob: o.glob ? JSON.parse(o.glob) : null, v2: o.v2 === '1' };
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
  if (p.length === 6 && p[0] === 'v2') {   // tessera fatta qui dopo «Accedi con Google»: vale solo sul telefono scritto dentro
    if (!/^[A-Za-z0-9_\-]{16,48}$/.test(String(dev || ''))) return null;
    if (!uguali(await hmac(c.segreto, 'dev|' + dev, 16), p[5])) return null;
  } else if (p.length !== 5 || p[0] !== 'v1') return null;
  const email = p[1], scade = parseInt(p[4], 36) * 1000;
  if (!DOMINIO.test(email)) return null;
  if (p[3] !== String(c.stato.gen || '0')) return null;
  if (!(scade > Date.now())) return null;
  if (!/^[A-Za-z0-9_\-]{16,48}$/.test(String(dev || ''))) return null;
  if (scade - Date.now() < (c.stato.rinnovaGiorni || 15) * 86400000) {
    if (p[0] !== 'v2') return null;   // tessera vecchia (v1, col registro): la nuova la dà Google
    // cf8: la tessera v2 si rinnova QUI (stesso tid, stesso telefono, altri 60 giorni): niente ressa su Google al 45° giorno
    const corpo2 = ['v2', email.toLowerCase(), p[2], p[3], Math.floor((Date.now() + TESSERA_GIORNI * 86400000) / 1000).toString(36), p[5]].join('|');
    return { email: email.toLowerCase(), nuova: b64url(enc.encode(corpo2)) + '.' + (await hmac(c.segreto, 'tess|' + corpo2, 22)) };
  }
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
  let uff = null, gs = '';
  if (mt) for (const g of ['Pari', 'Dispari']) { const x = c.stud && c.stud[g] && c.stud[g][mt]; if (x) { uff = x; gs = g; break; } }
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
    altroGruppo: ((lez.gruppo === 'Pari' || lez.gruppo === 'Dispari') && gs && gs !== lez.gruppo) ? gs : undefined,   // cf9: studente dell'altro gruppo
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
  if (c.segreto && c.v2) return paginaV2(env, c, q, req, arrivo);   // cf16: dopo lo scambio tutto qui, niente Google
  if (!c.segreto || !c.stato || !c.stud || Date.now() - (c.stato.ts || 0) > STATO_MAX_MS || !c.stato.attivo) return aGoogle('stato');
  const tess = await tessera(c, q.t, q.d);
  if (!tess) return aGoogle('tessera');
  const r = await paginaFn(env, c, tess, q, req, arrivo);
  if (tess.nuova && r && r.ok !== undefined) r.nt = tess.nuova;   // la pagina salva la tessera rinnovata
  return r;
}
async function paginaFn(env, c, tess, q, req, arrivo) {
  if (q.fn === 'apri') return apri(env, c, tess, (q.a && typeof q.a === 'object' && !Array.isArray(q.a)) ? q.a : {}, arrivo, new URL(req.url).origin);
  const d = Object.assign({}, (Array.isArray(q.a) && q.a[0] && typeof q.a[0] === 'object') ? q.a[0] : {});
  if (q.fn === 'verificaStudente') return verifica(env, c, tess, d);
  if (q.fn === 'invia') { d._t = q.t; d._d = q.d; return invia(env, c, tess, d, arrivo); }
  if (q.fn === 'inviaContrappello') { d._t = q.t; d._d = q.d; return inviaCp(env, c, tess, d); }
  return aGoogle('funzione');
}

/* ---------------- «Accedi con Google» ---------------- */
let JWKS = null, JWKS_T = 0;
async function chiaviGoogle(forza) {
  if (JWKS && !forza && Date.now() - JWKS_T < 3600000) return JWKS;
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  const j = await r.json(), k = {};
  for (const x of (j.keys || [])) { try { k[x.kid] = await crypto.subtle.importKey('jwk', { kty: x.kty, n: x.n, e: x.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']); } catch (e) {} }
  JWKS = k; JWKS_T = Date.now();
  return k;
}
function byteB64url(t) { let b = String(t).replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '='; const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; }
/** Il biglietto di Google (ID token): firma RS256 di Google, per questa app, non scaduto, email verificata. Restituisce l'email o null. */
async function emailDaGoogle(cred) {
  const pz = String(cred || '').split('.');
  if (pz.length !== 3 || cred.length > 4000) return null;
  let h, p;
  try { h = JSON.parse(daB64url(pz[0])); p = JSON.parse(daB64url(pz[1])); } catch (e) { return null; }
  if (!h || h.alg !== 'RS256' || !h.kid || !p) return null;
  let k = (await chiaviGoogle(false))[h.kid];
  if (!k) k = (await chiaviGoogle(true))[h.kid];   // Google ha appena cambiato chiave
  if (!k) return null;
  if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', k, byteB64url(pz[2]), enc.encode(pz[0] + '.' + pz[1])))) return null;
  if (p.aud !== GCID) return null;
  if (p.iss !== 'accounts.google.com' && p.iss !== 'https://accounts.google.com') return null;
  const ora = Date.now() / 1000;
  if (!(+p.exp > ora) || (+p.iat && +p.iat > ora + 300)) return null;
  if (p.email_verified !== true && p.email_verified !== 'true') return null;
  return String(p.email || '').trim().toLowerCase() || null;
}
async function tesseraCrea(c, email, dev) {
  const tid = [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
  const corpo = ['v2', email, tid, String(c.stato.gen || '0'), Math.floor((Date.now() + TESSERA_GIORNI * 86400000) / 1000).toString(36), await hmac(c.segreto, 'dev|' + dev, 16)].join('|');
  return b64url(enc.encode(corpo)) + '.' + (await hmac(c.segreto, 'tess|' + corpo, 22));
}
async function passCreaAcc(c, email) {   // come passAccCrea_ del foglio
  const corpo = ['a1', email, Math.floor((Date.now() + PASS_ACC_GIORNI * 86400000) / 1000).toString(36), String(c.stato.pgen || '0')].join('|');
  return b64url(enc.encode(corpo)) + '.' + (await hmac(c.segreto, 'pacc|' + corpo, 22));
}
async function accedi(req, env) {
  let q = null;
  try { q = JSON.parse(await req.text()); } catch (e) {}
  if (!q || typeof q !== 'object') return { err: 'Richiesta non valida.' };
  if (GCID.indexOf('__') === 0) return { err: 'L\'accesso con Google non è ancora attivo.' };
  await prepara(env.DB);
  const c = await conf(env.DB);
  if (!c.segreto || !c.stato) return { err: 'Il sito si sta aggiornando: riprova tra un minuto.' };
  const email = await emailDaGoogle(q.cred);
  if (!email) return { err: 'Google non ha confermato il tuo account: riprova.' };
  if (!DOMINIO.test(email)) return { err: 'Hai scelto ' + email + ': entra con il tuo account dell\'università (quello che finisce con @unifg.it).', codice: 'DOMINIO' };
  if (q.s === 'a') return { ok: { p: await passCreaAcc(c, email), email: email } };   // area riservata / professore: chi sei; i permessi li controlla il foglio
  // firma: matricola nell'email e negli elenchi (come attivaFirmaVeloce)
  const dev = String(q.d || '');
  if (!/^[A-Za-z0-9_\-]{16,48}$/.test(dev)) return { err: 'Questo browser non permette di salvare l\'accesso (navigazione privata?): apri il link con il browser normale.' };
  if (c.v2) { await prepara2(env.DB); return accediFirmaV2(env, c, email, dev); }   // cf16: dopo lo scambio
  if (!c.stud) return { err: 'Il sito si sta aggiornando: riprova tra un minuto.' };
  const mat = matricolaDaEmail(c.stato, email);
  if (!mat) return { err: 'L\'indirizzo ' + email + ' non contiene la matricola, quindi non so chi sei: scrivi ai rappresentanti.' };
  if (!(c.stud.Pari || {})[mat] && !(c.stud.Dispari || {})[mat]) return { err: 'La matricola ' + mat + ' non è negli elenchi di questa classe: scrivi ai rappresentanti.', codice: 'ELENCO' };
  return { ok: { t: await tesseraCrea(c, email, dev), p: await passCreaAcc(c, email), email: email } };
}

/* =====================================================================================================================
 *  AREA RISERVATA SUL WORKER (v2, dicembre 2026) — pezzo 4 dello spostamento.
 *  Stesse funzioni (stessi nomi, stessi argomenti, stesse risposte) di Codice.gs, ma sopra il database D1.
 *  FINCHÉ IL FOGLIO È ACCESO è in MODALITÀ OMBRA: risponde SOLO al proprietario e lavora sulla COPIA (migraVersoCloudflare),
 *  che allo scambio viene rimpiazzata per intero dai dati veri. Così nessuno scrive in due posti diversi.
 *  Interruttore: conf 'v2' = '' (ombra, solo proprietario) | '1' (tutti: scambio fatto).
 * ===================================================================================================================== */
const LINK_DURATA_MIN = 20, RIAPERTURA_MIN = 10, RIAPERTURE_MAX = 1, LEZIONE_DURATA_GIORNI = 30, ANNULLA_CAL_MIN = 5;
const PROF_OBBLIGATORIO_DA = Date.UTC(2026, 10, 4, 12, 0);
const MSG_CP_PARTITO = 'Il contrappello è già partito: le firme di questa lezione non si possono più riaprire.';
const MSG_NO_RIAPERTURA = 'Le firme di questa lezione sono già state riaperte una volta: non si possono riaprire più.';
const MSG_TROPPO_TARDI = 'Sono passati più di ' + RIAPERTURA_MIN + ' minuti dalla chiusura del link: le firme non si possono più riaprire.';
class Errore extends Error { constructor(m, codice) { super(m); this.codice = codice || ''; } }

function gruppoV2(v) {
  const t = String(v || '').trim();
  if (/^(e|entramb|pari\s*e\s*disp|comune|tutti|both)/i.test(t)) return 'Entrambi';
  return /^d/i.test(t) ? 'Dispari' : 'Pari';
}
function testoSicuro(v) {
  let t = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
  return t;
}
function maiuscole(s) { return String(s || '').trim().replace(/\s+/g, ' ').toLowerCase().replace(/(^|[\s'’\-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()); }
function gruppoMatricola(m) { const c = String(m || '').slice(-1); return /\d/.test(c) ? (Number(c) % 2 ? 'Dispari' : 'Pari') : ''; }
function nuovoIdV2() { const u = new Uint8Array(10); crypto.getRandomValues(u); return Array.from(u, b => b.toString(16).padStart(2, '0')).join(''); }
function oraRoma(ms, conData) { const p = roma(ms); return conData ? p.data.slice(8, 10) + '/' + p.data.slice(5, 7) + ' alle ' + p.ora : p.ora; }

/** La riga di «lezioni» come la dava lezioni_() del foglio. */
function lezDaRiga(r) {
  const ora = Date.now(), flag = !!r.aperta, fino = r.fino ? +r.fino : (r.creata ? +r.creata + LINK_DURATA_MIN * 60000 : 0);
  return { id: String(r.id), nome: String(r.nome), data: String(r.data), creata: +r.creata || 0, aperta: flag && (!fino || ora < fino), scaduta: flag && !!fino && ora >= fino,
           fino: fino || 0, riaperture: +r.riaperture || 0, gruppo: gruppoV2(r.gruppo), prof: String(r.prof || '').trim(), soloQr: !!r.solo_qr,
           cal: r.cal || '', profFisso: r.prof_fisso || '' };
}
async function lezioniV2(db) { const r = await db.prepare('SELECT * FROM lezioni').all(); return (r.results || []).map(lezDaRiga); }
async function trovaLezioneV2(db, id) {
  const r = await db.prepare('SELECT * FROM lezioni WHERE id = ?').bind(String(id || '').trim().slice(0, 40)).first();
  if (!r) throw new Errore('Questo link non è valido o la lezione è stata eliminata.');
  return lezDaRiga(r);
}
async function propV2(db, k) { const r = await db.prepare('SELECT v FROM proprieta WHERE k = ?').bind(k).first(); return r ? r.v : ''; }
async function propSalvaV2(db, k, v) {
  if (v === null || v === undefined) await db.prepare('DELETE FROM proprieta WHERE k = ?').bind(k).run();
  else await db.prepare('INSERT INTO proprieta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, String(v)).run();
}
async function cpListaV2(db, id) { try { return JSON.parse(await propV2(db, 'CP_' + id) || '[]'); } catch (e) { return []; } }
function limiteRiapertura(lez) { const base = lez.creata ? lez.creata + LINK_DURATA_MIN * 60000 : (lez.fino || Date.now()); return base + RIAPERTURA_MIN * 60000; }
function puoRiaprire(lez, cp) { return lez.aperta || (lez.riaperture < RIAPERTURE_MAX && Date.now() < limiteRiapertura(lez) && !cp.length); }
function serveProf(lez) { return !lez.soloQr && !lez.prof && lez.creata >= PROF_OBBLIGATORIO_DA; }
async function registraV2(db, chi, evento, dettaglio) {
  try { await db.prepare('INSERT INTO sicurezza (quando, account, evento, dettaglio) VALUES (?, ?, ?, ?)').bind(Date.now(), String(chi || ''), String(evento).slice(0, 100), String(dettaglio || '').slice(0, 900)).run(); } catch (e) {}
}
async function amministratoriV2(db) {
  const r = await db.prepare('SELECT email FROM rappresentanti').all();
  return (r.results || []).map(x => String(x.email || '').trim().toLowerCase()).filter(e => DOMINIO.test(e));
}
async function studentiV2(db, gruppo) {
  const g = gruppoV2(gruppo);
  const r = g === 'Entrambi'
    ? await db.prepare('SELECT matricola, cognome, nome, gruppo FROM studenti ORDER BY gruppo DESC, ordine').all()
    : await db.prepare('SELECT matricola, cognome, nome, gruppo FROM studenti WHERE gruppo = ? ORDER BY ordine').bind(g).all();
  return (r.results || []).map(x => ({ cognome: maiuscole(x.cognome), nome: maiuscole(x.nome), matricola: String(x.matricola).toUpperCase(), gruppo: x.gruppo }));
}
function lezPagina(lez, cp) {
  return { id: lez.id, cal: !!lez.cal, nome: lez.nome, data: lez.data, aperta: lez.aperta, fino: lez.fino, scaduta: lez.scaduta, riaperture: lez.riaperture,
           puoRiaprire: puoRiaprire(lez, cp), finoRiapertura: limiteRiapertura(lez), gruppo: lez.gruppo, prof: lez.prof, profFisso: !!lez.profFisso, soloQr: lez.soloQr };
}
function linkFirmaV2(origine, lezId) { return origine + '/?f=' + ID_FOGLIO + '&l=' + lezId; }
const ID_FOGLIO = 'AKfycbyMDpKsNIQHZ7FkmWdZuUFmAM0nVY86Nu1LbCH1PC0gcWp-Ks4Hh7GDWhcgrWWxZx1J-A';

/** Chi sei: il lasciapassare dell'area (lo stesso che controlla passAccEmail_ del foglio). */
async function passAccEmail(c, t) {
  const m = /^([A-Za-z0-9_\-]{10,400})\.([A-Za-z0-9_\-]{22})$/.exec(String(t || ''));
  if (!m) return '';
  let corpo = '';
  try { corpo = daB64url(m[1]); } catch (e) { return ''; }
  if (!corpo || !uguali(await hmac(c.segreto, 'pacc|' + corpo, 22), m[2])) return '';
  const x = corpo.split('|');
  if (x.length !== 4 || x[0] !== 'a1' || !DOMINIO.test(x[1])) return '';
  if (!(parseInt(x[2], 36) * 1000 > Date.now())) return '';
  if (x[3] !== String((c.stato && c.stato.pgen) || '0')) return '';
  return x[1];
}

/* ---------------- le funzioni dell'area riservata ---------------- */
const AREA_V2 = {
  async adminDati(x) {
    const db = x.db;
    const [tutte, contaR, attR, fbR, iscR, amm] = await Promise.all([
      lezioniV2(db),
      db.prepare('SELECT lez, COUNT(*) AS n FROM registro GROUP BY lez').all(),
      db.prepare("SELECT lez, COUNT(*) AS n FROM richieste WHERE stato = 'In attesa' GROUP BY lez").all(),
      db.prepare("SELECT COUNT(*) AS n FROM feedback WHERE stato <> 'Letto'").first(),
      db.prepare('SELECT gruppo, COUNT(*) AS n FROM studenti GROUP BY gruppo').all(),
      amministratoriV2(db)
    ]);
    const conta = {}, attesa = {}, isc = { Pari: 0, Dispari: 0 };
    (contaR.results || []).forEach(r => { conta[r.lez] = r.n; });
    (attR.results || []).forEach(r => { attesa[r.lez] = r.n; });
    (iscR.results || []).forEach(r => { isc[r.gruppo] = r.n; });
    const cpTutti = {};
    const cpR = await db.prepare("SELECT k, v FROM proprieta WHERE k LIKE 'CP\\_%' ESCAPE '\\'").all();
    (cpR.results || []).forEach(r => { try { cpTutti[r.k.slice(3)] = JSON.parse(r.v); } catch (e) {} });
    const lez = tutte.map(l => Object.assign(lezPagina(l, cpTutti[l.id] || []), { firme: conta[l.id] || 0, richieste: attesa[l.id] || 0, creata: l.creata }))
      .sort((a, b) => b.data.localeCompare(a.data) || b.creata - a.creata);
    const prof = [];
    tutte.forEach(l => { if (l.prof && prof.indexOf(l.prof) === -1) prof.push(l.prof); });
    const owner = x.owner, io = x.email;
    return {
      url: x.origine + '/riservata/?f=' + ID_FOGLIO, firma: x.origine + '/?f=' + ID_FOGLIO, veloce: { attiva: true }, lezioni: lez, ai: {}, whatsapp: await propV2(db, 'WHATSAPP'),
      prof: prof, proprietario: owner, io: io, sonoProprietario: io === owner, amministratori: amm, nomi: {},
      richiesteAttesa: Object.keys(attesa).reduce((t, k) => t + attesa[k], 0), feedbackNuovi: (fbR && fbR.n) || 0,
      iscritti: isc, emailRimaste: null, novita: null,
      mioGruppo: await mioGruppoV2(db, x.c, io),
      v2: true
    };
  },

  async creaLezione(x, nome, data, gruppo, soloQr, idProposto) {
    const db = x.db;
    nome = String(nome || '').trim().replace(/\s+/g, ' ');
    data = String(data || '').trim();
    if (!nome || nome.length > 80) throw new Errore('Scrivi il nome della lezione (massimo 80 caratteri).');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new Errore('Scegli una data valida.');
    gruppo = gruppoV2(gruppo);
    let id = nuovoIdV2();
    const prop = String(idProposto || '');
    if (/^[a-f0-9]{20}$/.test(prop)) {
      const gia = await db.prepare('SELECT * FROM lezioni WHERE id = ?').bind(prop).first();
      if (gia) {
        const g = lezDaRiga(gia);
        if (g.nome === testoSicuro(nome) && g.data === data)
          return { id: g.id, nome: g.nome, data: g.data, aperta: g.aperta, gruppo: g.gruppo, prof: g.prof, profSuggerito: '', soloQr: g.soloQr, firme: 0, richieste: 0, creata: Date.now(), serveProf: !g.prof };
      } else id = prop;
    }
    // le lezioni del calendario: non prima di 5 minuti dall'inizio; solo quella in corso o la prossima, mai una già finita
    const trovata = await richiediOrarioV2(db, nome, data, gruppo), cal = trovata.uguale;
    if (cal && trovata.fine && trovata.fine <= Date.now())
      throw new Errore('«' + cal + '» è già finita (' + (oggiRoma() === data ? 'alle ' : 'il ' + data.slice(8, 10) + '/' + data.slice(5, 7) + ' alle ') + roma(trovata.fine).ora +
        ', calendario): del calendario si può creare solo la lezione in corso o la prossima.');
    const ora = Date.now(), fino = Math.ceil((ora + LINK_DURATA_MIN * 60000) / 60000) * 60000;
    await db.prepare('INSERT INTO lezioni (id, nome, data, creata, aperta, gruppo, prof, solo_qr, fino, riaperture, cal, prof_fisso) VALUES (?, ?, ?, ?, 1, ?, \'\', 0, ?, 0, ?, NULL)')
      .bind(id, testoSicuro(nome), data, ora, gruppo, fino, cal || null).run();
    return { id: id, nome: nome, data: data, aperta: true, gruppo: gruppo, prof: '', profSuggerito: await profPerCorsoV2(db, nome), soloQr: false, firme: 0, richieste: 0, cal: !!cal,
             creata: ora, serveProf: true, fino: fino, linkMin: LINK_DURATA_MIN, riaperture: 0, puoRiaprire: true, finoRiapertura: ora + (LINK_DURATA_MIN + RIAPERTURA_MIN) * 60000 };
  },

  async impostaAperta(x, id, aperta) {
    const db = x.db;
    const lez = await trovaLezioneV2(db, id);
    if (aperta) await richiediOrarioV2(db, lez.nome, lez.data, lez.gruppo);   // riapertura: non prima di 5 minuti dall'inizio (calendario)
    await apriChiudiV2(db, lez, !!aperta);
    const l2 = await trovaLezioneV2(db, id), cp = await cpListaV2(db, l2.id);
    return { aperta: l2.aperta, fino: l2.fino || 0, riaperture: l2.riaperture, puoRiaprire: puoRiaprire(l2, cp), finoRiapertura: limiteRiapertura(l2), ora: Date.now() };
  },

  async impostaSoloQr(x, id, v) {
    if (v === true) throw new Errore('Le firme solo dal QR non ci sono più: si firma con il link.');
    const lez = await trovaLezioneV2(x.db, id);
    await x.db.prepare('UPDATE lezioni SET solo_qr = 0 WHERE id = ?').bind(lez.id).run();
    return false;
  },

  async firmeLezione(x, id) {
    const db = x.db;
    const lez = await trovaLezioneV2(db, id);
    const [fR, elenco, rR, cp] = await Promise.all([
      db.prepare('SELECT id, ora, email, cognome, nome, matricola, firma, uscita FROM registro WHERE lez = ? ORDER BY ora').bind(lez.id).all(),
      studentiV2(db, lez.gruppo),
      db.prepare("SELECT id, inviata, email, cognome, nome, matricola, motivo, firma, controllo, uscita FROM richieste WHERE lez = ? AND stato = 'In attesa' ORDER BY inviata").bind(lez.id).all(),
      cpListaV2(db, lez.id)
    ]);
    const gr = {};
    if (lez.gruppo === 'Entrambi') elenco.forEach(s => { gr[s.matricola] = s.gruppo; });
    const firme = (fR.results || []).map(r => ({ id: r.id, ora: r.ora, email: r.email, cognome: maiuscole(r.cognome), nome: maiuscole(r.nome), matricola: r.matricola, firma: r.firma,
      uscita: r.uscita || '', gr: lez.gruppo === 'Entrambi' ? (gr[String(r.matricola).toUpperCase()] || gruppoMatricola(r.matricola)) : lez.gruppo }));
    const firmate = {};
    firme.forEach(f => { firmate[String(f.matricola).toUpperCase()] = true; });
    return {
      lezione: Object.assign(lezPagina(lez, cp), { link: (lez.prof || !serveProf(lez)) ? linkFirmaV2(x.origine, lez.id) : '' }),
      firme: firme, iscritti: elenco.length,
      assenti: elenco.filter(s => !firmate[s.matricola]).map(s => ({ cognome: s.cognome, nome: s.nome, matricola: s.matricola, gr: s.gruppo || lez.gruppo })),
      richieste: (rR.results || []).map(r => ({ id: r.id, ora: r.inviata, email: r.email, cognome: maiuscole(r.cognome), nome: maiuscole(r.nome), matricola: r.matricola,
        motivo: r.motivo, firma: r.firma, controllo: r.controllo, uscita: r.uscita }))
    };
  },

  async eliminaFirma(x, id) {
    await x.db.prepare('DELETE FROM registro WHERE id = ?').bind(String(id || '')).run();
    return true;
  },

  async eliminaLezione(x, id) { return eliminaLezioneV2(x.db, id, false, x.email); },

  async richiesteTutte(x) {
    const r = await x.db.prepare("SELECT r.id, r.inviata, r.email, r.cognome, r.nome, r.matricola, r.motivo, r.firma, r.controllo, r.uscita, r.lez, l.nome AS lnome, l.data AS ldata, l.gruppo AS lgruppo FROM richieste r JOIN lezioni l ON l.id = r.lez WHERE r.stato = 'In attesa' ORDER BY r.inviata").all();
    return (r.results || []).map(q => ({ id: q.id, ora: q.inviata, email: q.email, cognome: maiuscole(q.cognome), nome: maiuscole(q.nome), matricola: q.matricola,
      motivo: q.motivo, firma: q.firma, controllo: q.controllo, uscita: q.uscita, lezione: { id: q.lez, nome: q.lnome, data: q.ldata, gruppo: gruppoV2(q.lgruppo) } }));
  }
};
/* --- cf12: feedback, richieste, impostazioni del proprietario --- */
function soloProprietario(x) { if (x.email !== x.owner) throw new Errore('Solo il proprietario può farlo.'); }
Object.assign(AREA_V2, {
  async feedbackElenco(x) {
    const r = await x.db.prepare('SELECT id, inviato, tipo, messaggio, email, lezione, stato, voto FROM feedback ORDER BY inviato DESC LIMIT 300').all();
    return (r.results || []).map(f => ({ id: f.id, ora: f.inviato, tipo: f.tipo, messaggio: f.messaggio, email: f.email, lezione: f.lezione, stato: f.stato || 'Nuovo',
      voto: Math.max(0, Math.min(5, parseInt(f.voto, 10) || 0)) }));
  },
  async segnaFeedback(x, id, letto) {
    const r = await x.db.prepare('UPDATE feedback SET stato = ? WHERE id = ?').bind(letto ? 'Letto' : 'Nuovo', String(id || '')).run();
    if (!r.meta || !r.meta.changes) throw new Errore('Messaggio non trovato: aggiorna la pagina.');
    return true;
  },
  async eliminaFeedback(x, id) { await x.db.prepare('DELETE FROM feedback WHERE id = ?').bind(String(id || '')).run(); return true; },
  async notificheAdmin(x) {
    const r = await x.db.prepare("SELECT (SELECT COUNT(*) FROM richieste WHERE stato = 'In attesa') AS req, (SELECT COUNT(*) FROM feedback WHERE stato <> 'Letto') AS fb").first();
    return { req: r.req, fb: r.fb };
  },
  async approvaRichiesta(x, id) {
    const db = x.db;
    const rq = await db.prepare('SELECT * FROM richieste WHERE id = ?').bind(String(id || '')).first();
    if (!rq) throw new Errore('Richiesta non trovata: aggiorna la pagina.');
    if (rq.stato !== 'In attesa') throw new Errore('Questa richiesta è già stata gestita (' + String(rq.stato).toLowerCase() + ').');
    const lez = await trovaLezioneV2(db, rq.lez);
    const mat = String(rq.matricola).replace(/\s+/g, '').toUpperCase();
    // nome e cognome come nell'elenco, se la matricola c'è (come controllaStudente_ del foglio)
    const st = await db.prepare('SELECT cognome, nome FROM studenti WHERE matricola = ?').bind(mat).first();
    const nome = st ? maiuscole(st.nome) : maiuscole(rq.nome), cognome = st ? maiuscole(st.cognome) : maiuscole(rq.cognome);
    // l'indice unico (lez, matricola) impedisce il doppione anche con due clic insieme
    const ins = await db.prepare('INSERT OR IGNORE INTO registro (id, lez, ora, email, cognome, nome, matricola, firma, uscita, dispositivo, impronta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, \'\', \'\')')
      .bind(nuovoIdV2(), lez.id, Date.now(), rq.email, cognome, nome, mat, rq.firma || '', rq.uscita || '').run();
    if (!ins.meta || !ins.meta.changes) {
      await db.prepare("UPDATE richieste SET stato = 'Già firmato' WHERE id = ?").bind(rq.id).run();
      throw new Errore('La matricola ' + mat + ' ha già firmato per questa lezione.');
    }
    await db.prepare("UPDATE richieste SET stato = 'Approvata' WHERE id = ?").bind(rq.id).run();
    return { mail: true };
  },
  async rifiutaRichiesta(x, id) {
    const r = await x.db.prepare('SELECT stato FROM richieste WHERE id = ?').bind(String(id || '')).first();
    if (!r) throw new Errore('Richiesta non trovata: aggiorna la pagina.');
    if (r.stato === 'In attesa') await x.db.prepare("UPDATE richieste SET stato = 'Rifiutata' WHERE id = ?").bind(String(id)).run();
    return true;
  },
  async salvaAmministratori(x, lista) {
    soloProprietario(x);
    const pulita = [];
    (Array.isArray(lista) ? lista : []).forEach(v => {
      const e = String(v || '').trim().toLowerCase();
      if (!e || e === x.owner || pulita.indexOf(e) !== -1) return;
      if (!DOMINIO.test(e)) throw new Errore('"' + e + '" non è un indirizzo @unifg.it.');
      pulita.push(e);
    });
    if (pulita.length > 30) throw new Errore('Massimo 30 persone con accesso.');
    const vecchi = {};
    ((await x.db.prepare('SELECT email, nome FROM rappresentanti').all()).results || []).forEach(r => { vecchi[r.email] = r.nome; });
    const nomeDa = e => e.split('@')[0].split('.').filter(p => !/\d/.test(p)).map(maiuscole).join(' ');
    await x.db.batch([x.db.prepare('DELETE FROM rappresentanti')].concat(pulita.map(e => x.db.prepare('INSERT INTO rappresentanti (email, nome) VALUES (?, ?)').bind(e, vecchi[e] || nomeDa(e)))));
    return pulita;
  },
  async salvaWhatsapp(x, numero) {
    soloProprietario(x);
    let n = String(numero || '').replace(/[\s\-().]/g, '');
    if (!n) { await propSalvaV2(x.db, 'WHATSAPP', null); return ''; }
    if (n.indexOf('00') === 0) n = n.slice(2);
    n = n.replace(/^\+/, '');
    if (/^3\d{8,9}$/.test(n)) n = '39' + n;
    if (!/^\d{8,15}$/.test(n)) throw new Errore('Numero non valido: scrivilo con il prefisso, per esempio +39 333 1234567.');
    await propSalvaV2(x.db, 'WHATSAPP', n);
    return n;
  },
  async registroSicurezza(x) {
    soloProprietario(x);
    const r = await x.db.prepare('SELECT quando, account, evento, dettaglio FROM sicurezza ORDER BY id DESC LIMIT 60').all();
    return (r.results || []).map(s => ({ ora: s.quando, chi: s.account, evento: s.evento, dettaglio: s.dettaglio }));
  }
});
/* --- cf13: il calendario (University Planner di Cineca) sul Worker: come upImpegni_/calendarioSettimana/suggerimentiLezione del foglio --- */
const UP_LINK_PREDEFINITO = 'https://unifg.prod.up.cineca.it/calendarioPubblico/linkCalendarioId=604a5c6d6a2747001c95a803';
const APRI_PRIMA_MIN = 5, UP_CACHE_SEC = 7200;
const PAROLE_GENERICHE = { lezione: 1, lezioni: 1, laboratorio: 1, esercitazione: 1, esercitazioni: 1, seminario: 1, attivita: 1, didattica: 1, integrativa: 1, modulo: 1, corso: 1 };
function stessaLezione(a, b) {
  const x = lettere(a), y = lettere(b);
  if (x.length >= 4 && y.length >= 4 && (x.indexOf(y) !== -1 || y.indexOf(x) !== -1)) return true;
  const w = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z]+/).filter(p => p.length >= 6 && !PAROLE_GENERICHE[p]);
  const pb = {}; w(b).forEach(p => { pb[p] = 1; });
  return w(a).some(p => pb[p]);
}
/** ms UTC dell'ora hh:mm di Roma in quel giorno ('yyyy-MM-dd'), ora legale compresa. */
function romaMs(data, hh, mm) {
  const p = data.split('-').map(Number), voluto = Date.UTC(p[0], p[1] - 1, p[2], hh || 0, mm || 0);
  let t = voluto;
  for (let i = 0; i < 3; i++) {
    const r = roma(t), q = r.data.split('-').map(Number), o = r.ora.split(':').map(Number);
    const d = Date.UTC(q[0], q[1] - 1, q[2], o[0], o[1]) - voluto;
    if (!d) break;
    t -= d;
  }
  return t;
}
function piuGiorni(data, n) { const p = data.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)); return d.toISOString().slice(0, 10); }
function luned(data) { const p = data.split('-').map(Number), g = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay(); return piuGiorni(data, -((g + 6) % 7)); }
function giorniTra(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }
function frase(t) {
  t = String(t || '').replace(/\s+/g, ' ').trim();
  if (!t || t !== t.toUpperCase()) return t;
  return t.toLowerCase().replace(/(^|[-–:(]\s*)(\S)/g, (m, a, b) => a + b.toUpperCase());
}
function nomeProprio(t) { return String(t || '').toLowerCase().replace(/(^|[\s'’\-])(\S)/g, (m, a, b) => a + b.toUpperCase()); }
function upInfo(link) {
  const m = /^https:\/\/([a-z0-9\-]+)\.prod\.up\.cineca\.it\/.*linkCalendarioId=([0-9a-f]{24})/i.exec(String(link || ''));
  if (!m) throw new Errore('Il link non sembra un calendario di University Planner (deve contenere "prod.up.cineca.it" e "linkCalendarioId=").');
  const host = m[1].toLowerCase() + '.prod.up.cineca.it';
  return { ateneo: m[1].toLowerCase(), host: host, api: 'https://' + host + '/api', id: m[2].toLowerCase(), link: link };
}
async function upLink(db) { return (await propV2(db, 'UP_LINK')) || UP_LINK_PREDEFINITO; }
async function upCliente(db, info, log) {
  const k = 'UP_CLIENTE_' + info.ateneo, s = await propV2(db, k);
  if (s) return s;
  let c = '';
  try {
    const res = await fetch(info.api + '/Clienti/cercaPerDominio?dominio=' + encodeURIComponent(info.host), { headers: { Accept: 'application/json' } });
    if (log) log.push('GET /Clienti/cercaPerDominio → ' + res.status);
    const j = await res.json(); c = String(j.id || j._id || j.clienteId || '');
  } catch (e) {}
  if (!/^[0-9a-f]{24}$/i.test(c)) return '';
  await propSalvaV2(db, k, c);
  return c;
}
function upMappa(lista) {
  return lista.filter(x => x && x.dataInizio && !x.indisponibilita).map(x => {
    const det = ((x.evento || {}).dettagliDidattici || [])[0] || {};
    const aule = [].concat(x.aule || [], (x.risorse || []).map(r => r && r.aula).filter(Boolean));
    const visti = {};
    const part = [].concat.apply([], (x.fattoreDiPartizione || []).map(f => (f.partizioni || []).map(p => String(p.codice || '') + ' ' + String(p.descrizione || ''))));
    const perDisp = part.some(p => /disp/i.test(p)), perPari = part.some(p => /\\pari|(^|[^s])pari/i.test(p) && !/disp/i.test(p));
    return {
      i: x.dataInizio, f: x.dataFine,
      n: frase(x.nome || det.nome || det.descrizione || 'Lezione'),
      ne: frase(x.nome_EN || ''),
      a: aule.map(y => String(y.descrizione || y.codice || '').trim()).filter(y => y && !visti[y] && (visti[y] = 1)).join(', '),
      d: (x.docenti || []).map(y => nomeProprio([y.nome, y.cognome].filter(Boolean).join(' '))).filter(Boolean).join(', '),
      g: perPari && perDisp ? 'Entrambi' : perDisp ? 'Dispari' : perPari ? 'Pari' : '',
      t: (x.tipoAttivita || {}).codice && (x.tipoAttivita || {}).codice !== 'LEZ' ? String((x.tipoAttivita || {}).descrizione || '') : '',
      x: x.annullato === true || x.attivo === false || /^(A|X)$|annull|cancel/i.test(String(x.stato || ''))
    };
  }).sort((p, q) => String(p.i).localeCompare(String(q.i)) || p.g.localeCompare(q.g));
}
const UP_ERR = 'Non riesco a leggere il calendario di University Planner in questo momento.';
/** Lezioni tra due istanti (ms), lette dal calendario ufficiale. */
async function upImpegni(db, da, a, log) {
  const info = upInfo(await upLink(db));
  let cliente = await upCliente(db, info, log);
  if (!cliente) throw new Errore(UP_ERR);
  const leggi = async () => {
    try {
      const res = await fetch(info.api + '/Impegni/getImpegniCalendarioPubblico', { method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8', Accept: 'application/json' },
        body: JSON.stringify({ mostraImpegniAnnullati: true, mostraIndisponibilitaTotali: false, linkCalendarioId: info.id, clienteId: cliente, pianificazioneTemplate: false,
          dataInizio: new Date(da).toISOString(), dataFine: new Date(a).toISOString() }) });
      if (log) log.push('POST /Impegni/getImpegniCalendarioPubblico → ' + res.status);
      if (res.status !== 200) return null;
      const j = await res.json();
      return Array.isArray(j) ? j : null;
    } catch (e) { return null; }
  };
  let lista = await leggi();
  if (!lista) {   // il codice ateneo salvato potrebbe essere cambiato: lo richiede una volta
    await propSalvaV2(db, 'UP_CLIENTE_' + info.ateneo, null);
    cliente = await upCliente(db, info, log);
    if (cliente) lista = await leggi();
  }
  if (!lista) throw new Errore(UP_ERR);
  return upMappa(lista);
}
async function memLeggi(db, k) { const r = await db.prepare('SELECT v FROM memoria WHERE k = ? AND scade > ?').bind(k, Date.now()).first(); return r ? r.v : null; }
async function memScrivi(db, k, v, sec) {
  await db.prepare('INSERT INTO memoria (k, v, scade) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, scade = excluded.scade').bind(k, v, Date.now() + sec * 1000).run();
}
async function memTogli(db, chiavi) { if (chiavi.length) await db.batch(chiavi.map(k => db.prepare('DELETE FROM memoria WHERE k = ?').bind(k))); }
function oggiRoma() { return roma(Date.now()).data; }
/** Settimana di lezioni (0 = questa, 1 = la prossima, -1 = la scorsa). Copia di 2 ore in «memoria» (fresca = senza copia). */
async function calSettimanaV2(db, offset, fresca) {
  offset = Math.max(-8, Math.min(20, parseInt(offset, 10) || 0));
  const lun = piuGiorni(luned(oggiRoma()), offset * 7), da = romaMs(lun, 0, 0), a = romaMs(piuGiorni(lun, 7), 0, 0) - 1;
  const k = 'up_sett_' + lun.replace(/-/g, '');
  if (!fresca) { const c = await memLeggi(db, k); if (c) { try { return JSON.parse(c); } catch (e) {} } }
  const out = { da: lun, offset: offset, eventi: await upImpegni(db, da, a), aggiornato: Date.now(), link: await upLink(db) };
  const t = JSON.stringify(out);
  if (t.length < 400000) await memScrivi(db, k, t, UP_CACHE_SEC);
  return out;
}
function offsetDi(data) { return Math.round(giorniTra(luned(oggiRoma()), luned(data)) / 7); }
/** La lezione del calendario a cui corrisponde: { prossima (la prima non finita) | null, uguale (nome della prima uguale), fine (dell'ultima) }. */
async function lezioneDaCalendarioV2(db, nome, data, gruppo) {
  const vuoto = { prossima: null, uguale: '', fine: 0 };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) return vuoto;
  const off = offsetDi(data);
  if (off < -8 || off > 20) return vuoto;
  let ev = [];
  try { ev = (await calSettimanaV2(db, off)).eventi || []; } catch (e) { return vuoto; }   // calendario non raggiungibile: non si blocca nessuno
  const ora = Date.now();
  const stessi = ev.filter(x => !x.x && x.i && x.f && roma(Date.parse(x.i)).data === data && stessaLezione(nome, x.n) &&
    (!gruppo || gruppo === 'Entrambi' || !x.g || x.g === 'Entrambi' || x.g === gruppo))
    .map(x => ({ nome: x.n, i: Date.parse(x.i), f: Date.parse(x.f) })).sort((p, q) => p.i - q.i);
  return { prossima: stessi.find(x => x.f > ora) || null, uguale: stessi.length ? stessi[0].nome : '', fine: stessi.length ? stessi[stessi.length - 1].f : 0 };
}
function giornoOra(ms, oggi) { const p = roma(ms); return oggi ? 'alle ' + p.ora : p.data.slice(8, 10) + '/' + p.data.slice(5, 7) + ' alle ' + p.ora; }
/** Errore se è troppo presto: prima di 5 minuti dall'inizio della lezione del calendario. Restituisce cosa ha trovato. */
async function richiediOrarioV2(db, nome, data, gruppo) {
  const c = await lezioneDaCalendarioV2(db, nome, data, gruppo);
  if (!c.prossima) return c;
  const da = c.prossima.i - APRI_PRIMA_MIN * 60000;
  if (Date.now() >= da) return c;
  const oggi = oggiRoma() === data;
  throw new Errore('Troppo presto: ' + c.prossima.nome + ' inizia ' + giornoOra(c.prossima.i, oggi) + ' (calendario). Potrai crearla o aprirla dalle ' + roma(da).ora + (oggi ? '' : ' di quel giorno') + ', ' + APRI_PRIMA_MIN + ' minuti prima.');
}
Object.assign(AREA_V2, {
  async calendarioSettimana(x, offset) { return calSettimanaV2(x.db, offset); },
  async suggerimentiLezione(x) {
    const ora = Date.now(), out = [], visti = {};
    let ev = [];
    for (const o of [0, 1]) { try { ev = ev.concat((await calSettimanaV2(x.db, o)).eventi || []); } catch (e) {} }
    const slot = {};
    ev.filter(e => !e.x && e.i && e.f && Date.parse(e.f) > ora).forEach(e => {
      const i = Date.parse(e.i), f = Date.parse(e.f), d = roma(i).data;
      const k = d + '|' + lettere(e.n) + '|' + (e.g || '');
      const s = slot[k];
      if (s && i <= s.f + 30 * 60000) { s.f = Math.max(s.f, f); return; }
      if (!s) slot[k] = { nome: e.n, data: d, gruppo: e.g || '', i: i, f: f, aula: e.a || '', docente: e.d || '', tipo: e.t || '' };
    });
    const perGruppo = {};
    Object.keys(slot).map(k => slot[k]).sort((a, b) => a.i - b.i).forEach(s => {
      const k = s.data + s.nome + s.gruppo, g = s.gruppo || '?';
      if (visti[k] || (perGruppo[g] || 0) >= 5) return;
      visti[k] = 1; perGruppo[g] = (perGruppo[g] || 0) + 1;
      out.push({ nome: String(s.nome).slice(0, 80), data: s.data, gruppo: s.gruppo, inizio: roma(s.i).ora, fine: roma(s.f).ora, inCorso: s.i <= ora, aula: s.aula, docente: s.docente, tipo: s.tipo });
    });
    return out;
  },
  async gruppoDaCalendario(x, nome, data) {
    if (lettere(nome).length < 4 || !/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) return { gruppo: '' };
    const off = offsetDi(data);
    if (off < -8 || off > 20) return { gruppo: '' };
    let ev = [];
    try { ev = (await calSettimanaV2(x.db, off)).eventi || []; } catch (e) { return { gruppo: '', errore: true }; }
    const stessi = ev.filter(e => !e.x && String(e.i).length && roma(Date.parse(e.i)).data === data && stessaLezione(nome, e.n));
    if (!stessi.length) return { gruppo: '' };
    const comune = stessi.find(e => e.g === 'Entrambi'), e = comune || stessi[0];
    return { gruppo: comune ? 'Entrambi' : (e.g || ''), nome: e.n, ora: roma(Date.parse(e.i)).ora, aula: e.a || '' };
  },
  async provaCalendario(x) {
    const log = [], db = x.db;
    let link = await upLink(db);
    try {
      const info = upInfo(link), lun = luned(oggiRoma());
      const ev = await upImpegni(db, romaMs(lun, 0, 0), romaMs(piuGiorni(lun, 14), 0, 0), log);
      await memTogli(db, [0, 1].map(o => 'up_sett_' + piuGiorni(lun, o * 7).replace(/-/g, '')));
      return { ok: true, link: info.link, predefinito: info.link === UP_LINK_PREDEFINITO, lezioni: ev.length, log: log };
    } catch (e) {
      return { ok: false, link: link, predefinito: link === UP_LINK_PREDEFINITO, errore: String(e.message || e), log: log };
    }
  },
  async salvaCalendario(x, link) {
    soloProprietario(x);
    link = String(link || '').trim();
    if (link) { upInfo(link); await propSalvaV2(x.db, 'UP_LINK', link.slice(0, 500)); } else await propSalvaV2(x.db, 'UP_LINK', null);
    // le copie delle settimane erano del calendario vecchio
    await x.db.prepare("DELETE FROM memoria WHERE k LIKE 'up\\_sett\\_%' ESCAPE '\\'").run();
    return AREA_V2.provaCalendario(x);
  }
});
/* --- cf14: email al professore (PDF e area) tramite il postino, link dell'area professore, revoca tessere, logo dei PDF --- */
const LOGO_MAX_CARATTERI = 150000;
async function limitaV2(db, nome, chi, max, sec) {
  const fin = Math.floor(Date.now() / 1000 / sec), k = 'rl_' + nome + '_' + String(chi).slice(0, 120) + '_' + fin;
  const r = await db.prepare('INSERT INTO memoria (k, v, scade) VALUES (?, \'1\', ?) ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1 RETURNING v').bind(k, (fin + 1) * sec * 1000 + 5000).first();
  if (+((r && r.v) || 0) > max) {
    if (+r.v === max + 1) await registraV2(db, chi, 'Limite superato', nome);
    throw new Errore('Troppe richieste in poco tempo: aspetta qualche minuto e riprova.');
  }
}
function escH(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function dataIt(key) {
  const mesi = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  const p = String(key).split('-').map(Number);
  return p.length === 3 ? p[2] + ' ' + mesi[p[1] - 1] + ' ' + p[0] : String(key);
}
function nomeGruppo(g) { g = gruppoV2(g); return g === 'Entrambi' ? 'pari e dispari' : g.toLowerCase(); }
function nomeProf(email) {
  return String(email || '').split('@')[0].split(/[._\-]+/).filter(p => p && !/^\d+$/.test(p) && !/^(prof|profssa|professore|professoressa|dott|dottssa|docente)$/i.test(p))
    .map(p => { p = p.replace(/\d+/g, ''); return p.length === 1 ? p.toUpperCase() + '.' : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase(); }).filter(Boolean).join(' ');
}
function emailProfOk(x, a) {
  a = String(a || '').trim().toLowerCase();
  if (!a) return false;
  if (x.owner && emailCanonica(x.c.stato || {}, a) === emailCanonica(x.c.stato || {}, x.owner)) return true;
  return DOMINIO.test(a) && !/[_0-9]/.test(a.split('@')[0]);
}
const ERR_EMAIL_PROF = 'Serve l\'email istituzionale di un professore (tipo nome.cognome@unifg.it, senza «_» e senza numeri): le email degli studenti non sono accettate.';
/** I docenti del calendario per questa lezione (stesso giorno, stesso nome, gruppo compatibile, non annullata). */
async function docentiCalendarioV2(db, nome, data, gruppo) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) return [];
  const off = offsetDi(data);
  if (off < -8 || off > 20) return [];
  let ev = [];
  try { ev = (await calSettimanaV2(db, off)).eventi || []; } catch (e) { return []; }
  const out = [];
  ev.filter(e => !e.x && e.i && e.d && roma(Date.parse(e.i)).data === data && stessaLezione(nome, e.n) && (!gruppo || gruppo === 'Entrambi' || !e.g || e.g === 'Entrambi' || e.g === gruppo))
    .forEach(e => String(e.d).split(/\s*[,;]\s*/).forEach(n => { n = n.trim(); if (n && out.indexOf(n) < 0) out.push(n); }));
  return out;
}
function emailDelDocente(email, docenti) {
  const loc = lettere(String(email || '').split('@')[0].replace(/\d+/g, ''));
  if (loc.length < 4) return false;
  return (docenti || []).some(n => {
    const w = String(n).split(/\s+/).map(lettere).filter(y => y && !/^(prof|profssa|professore|professoressa|dott|dottssa|dottoressa|dottore)$/.test(y));
    if (!w.length || w.length > 5) return false;
    const per = a => a.length <= 1 ? [a] : a.reduce((r, y, i) => r.concat(per(a.slice(0, i).concat(a.slice(i + 1))).map(q => [y].concat(q))), []);
    return per(w).some(q => q.join('') === loc);
  });
}
function linkProfV2(origine, lezId) { return origine + '/professore/?f=' + ID_FOGLIO + '&l=' + lezId; }
async function nomeVeroV2(db, c, email) {
  const m = matricolaDaEmail(c.stato || {}, email);
  if (m) { const s = await db.prepare('SELECT nome, cognome FROM studenti WHERE matricola = ?').bind(m).first(); if (s) return maiuscole(s.nome) + ' ' + maiuscole(s.cognome); }
  const t = /^([^.@]+)/.exec(String(email || ''));
  return t ? t[1].split(/[_\-]+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ') : '';
}
async function logoV2(db) { return propV2(db, 'LOGO_PDF'); }
/** Generazione delle tessere su Cloudflare (dopo lo scambio sostituisce stato.gen del foglio). */
async function genTessereV2(db) { return (await propV2(db, 'TESSERE_GEN')) || '0'; }
/** Revoca della singola persona: vale per le tessere nate prima della revoca (come tesseraVerificaV2_ del foglio). */
async function tesseraRevocataV2(db, c, email, scadeMs) {
  const r = String(await propV2(db, 'REVOCA_' + emailCanonica(c.stato || {}, email)) || '').split('|');
  return r[0] === 'R' && scadeMs - TESSERA_GIORNI * 86400000 < (+r[1] || 0);
}
Object.assign(AREA_V2, {
  async inviaPdfProfessore(x, d) {
    const db = x.db;
    d = d || {};
    const lez = await trovaLezioneV2(db, d.id);
    const a = String(d.a || '').trim().toLowerCase();
    if (!emailProfOk(x, a)) { await registraV2(db, x.email, 'Email professore rifiutata', 'PDF di ' + lez.nome + ' → ' + a.slice(0, 80)); throw new Errore(ERR_EMAIL_PROF); }
    await limitaV2(db, 'pdfprof', x.email, 20, 3600);
    const b64 = String(d.b64 || '');
    if (!b64 || b64.length > 18000000 || !/^[A-Za-z0-9+/=]+$/.test(b64)) throw new Errore('PDF mancante o troppo grande.');
    const nomeFile = String(d.nomeFile || 'firme.pdf').replace(/[\\/:*?"<>|\r\n]/g, '-').slice(0, 120);
    const oggetto = String(d.oggetto || '').trim().slice(0, 200) || ('Foglio firme ' + lez.nome + ' del ' + dataIt(lez.data));
    const testo = String(d.testo || '').trim().slice(0, 4000);
    const q = await accoda({ DB: db }, { a: a, oggetto: oggetto, allegati: [{ nome: nomeFile, tipo: 'application/pdf', b64: b64 }],
      html: '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5">' + escH(testo).replace(/\n/g, '<br>') + '</div>',
      rispondi: x.email, nome: (await nomeVeroV2(db, x.c, x.email)) || 'Foglio firme', ccn: d.copia ? x.email : '' });
    if (q.err) throw new Errore(q.err);
    if (!lez.profFisso) await db.prepare('UPDATE lezioni SET prof = ? WHERE id = ?').bind(testoSicuro(a), lez.id).run();   // professore del calendario bloccato: l'area resta sua
    return { ok: true, a: a, coda: true };
  },
  async inviaQrProfessore(x, d) {
    const db = x.db;
    d = d || {};
    const lez = await trovaLezioneV2(db, d.id);
    const a = String(d.email || '').trim().toLowerCase();
    if (!emailProfOk(x, a)) { await registraV2(db, x.email, 'Email professore rifiutata', lez.nome + ' → ' + a.slice(0, 80)); throw new Errore(ERR_EMAIL_PROF); }
    const st = x.c.stato || {}, fisso = lez.profFisso;
    if (fisso && emailCanonica(st, fisso) !== emailCanonica(st, a)) {
      await registraV2(db, x.email, 'Area professore: altro invio rifiutato', lez.nome + ' → ' + a.slice(0, 80) + ' (già di ' + fisso + ')');
      throw new Errore('L\'area professore di questa lezione è già stata mandata a ' + fisso + ', il professore del calendario: non si può più mandare a nessun altro.');
    }
    await limitaV2(db, 'qrprof', x.email, 20, 3600);
    const oraFisso = !!fisso || emailDelDocente(a, await docentiCalendarioV2(db, lez.nome, lez.data, lez.gruppo));
    const link = linkProfV2(x.origine, lez.id), quando = dataIt(lez.data), np = nomeProf(a);
    const q = await accoda({ DB: db }, { a: a, oggetto: 'La sua area per le presenze · ' + lez.nome + ' del ' + quando,
      html: '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#151923">' +
        '<p>' + escH('Gentile Prof./Prof.ssa' + (np ? ' ' + np : '') + ',') + '</p>' +
        '<p>per la lezione di <b>' + escH(lez.nome) + '</b> del ' + quando + ' (gruppo ' + nomeGruppo(lez.gruppo) + ') gli studenti firmano la presenza con il link della lezione.</p>' +
        '<p>A inizio lezione apra questo link dal computer collegato al proiettore, entrando con il suo account istituzionale <b>' + escH(a) + '</b>:</p>' +
        '<p style="margin:22px 0"><a href="' + link + '" style="background:#1d3a8a;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:10px;font-weight:bold;display:inline-block">Apri la sua area</a></p>' +
        '<p>Nella sua area trova:</p><ul>' +
        '<li><b>Chi ha firmato</b>, in tempo reale, con la firma;</li>' +
        '<li><b>Contrappello</b> (fino a 2 per lezione, disponibile 30 minuti dopo l\'inizio): un QR che cambia ogni 5 secondi per far rifirmare i presenti, poi l\'elenco con chi ha rifirmato e chi era già uscito, scaricabile in PDF;</li>' +
        '<li><b>Jarvis</b>, l\'assistente.</li></ul>' +
        '<p style="color:#596074;font-size:13px">La pagina si apre solo con il suo account istituzionale e il link vale solo il giorno della lezione (fino alle 23:59 del ' + quando + ').</p>' +
        '<p>Grazie,<br>Script<br><span style="color:#596074">Il foglio firme dei rappresentanti degli studenti</span></p>' +
        '<p style="color:#8a90a2;font-size:12px">Email automatica: non rispondere a questo messaggio.</p></div>' });
    if (q.err) throw new Errore(q.err);
    const st2 = [db.prepare('UPDATE lezioni SET prof = ? WHERE id = ?').bind(testoSicuro(a), lez.id)];
    if (oraFisso && !fisso) st2.push(db.prepare('UPDATE lezioni SET prof_fisso = ? WHERE id = ?').bind(a, lez.id));   // dal primo invio al professore del calendario: solo lui
    await db.batch(st2);
    await registraV2(db, x.email, 'QR inviato al professore', lez.nome + ' → ' + a + (oraFisso ? ' (professore del calendario: bloccato)' : ''));
    return { ok: true, email: a, profFisso: oraFisso };   // il link non torna indietro: lo riceve solo lui
  },
  async linkAreaProfProprietario(x, id) {
    if (x.email !== x.owner) { await registraV2(x.db, x.email, 'Accesso negato', 'contrappello libero'); throw new Errore('Solo il proprietario può farlo.'); }
    const lez = await trovaLezioneV2(x.db, id);
    await registraV2(x.db, x.email, 'Contrappello libero', 'il proprietario apre l\'area professore di ' + lez.nome);
    return linkProfV2(x.origine, lez.id);
  },
  async salvaPdfSuDrive() { throw new Errore('Su Cloudflare il PDF non va più su Drive: usa «Scarica PDF».'); },
  async revocaTessere(x) {
    soloProprietario(x);
    await propSalvaV2(x.db, 'TESSERE_GEN', Date.now().toString(36));
    await registraV2(x.db, x.email, 'Firma veloce', 'tutte le tessere revocate');
    return true;
  },
  async revocaTessera(x, email) {
    soloProprietario(x);
    email = String(email || '').trim().toLowerCase();
    if (!DOMINIO.test(email)) throw new Errore('Scrivi l\'email UNIFG dello studente.');
    await propSalvaV2(x.db, 'REVOCA_' + emailCanonica(x.c.stato || {}, email), 'R|' + Date.now());
    await registraV2(x.db, x.email, 'Firma veloce', 'tessera revocata: ' + email);
    return true;
  },
  async salvaLogoPdf(x, o) {
    soloProprietario(x);
    let t = '';
    if (o) {
      const d = String(o.d || ''), w = Math.round(Number(o.w)), h = Math.round(Number(o.h));
      if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+\/=]+$/.test(d)) throw new Errore('Il logo deve essere un\'immagine PNG o JPG.');
      if (!(w > 0 && h > 0 && w <= 2000 && h <= 2000)) throw new Errore('Dimensioni del logo non valide.');
      t = JSON.stringify({ w: w, h: h, d: d });
      if (t.length > LOGO_MAX_CARATTERI) throw new Errore('Il logo è troppo pesante: usa un\'immagine più piccola.');
    }
    await propSalvaV2(x.db, 'LOGO_PDF', t || null);
    await registraV2(x.db, x.email, 'Logo nei PDF', t ? 'logo caricato' : 'logo tolto');
    return t;
  },
  /** Apertura dell'area: come apriAdmin_ del foglio (logo e chi sei; la memoria veloce non serve più). */
  async apriArea(x) { return { versione: VERSIONE, logo: await logoV2(x.db), io: x.email, pre: null, vecchi: '' }; }
});
/* --- cf15: l'area del professore sul Worker (come profDati/profFirme/qrDati/contrappello/«Firma qui» del foglio) --- */
const CP_MAX = 1, CP_BLOCCO_MIN = 1, CP_MARGINE_MIN = 0, CP_MARGINE_VECCHIO = 2, CP_DOPO_MIN = 30, FIRME_A_RATE = 40, TOLTO_SEC = 21600;
const MSG_TOLTO = 'Il professore ti ha tolto dall\'elenco di questa lezione: per questa lezione risulti assente. Se è un errore, parlane con il professore o con i rappresentanti.';
function chiaveCp(id, n) { return String(id) + '~c' + String(n); }
function margineCp(c) { return (c && typeof c.m === 'number' && c.m >= 0) ? c.m : CP_MARGINE_VECCHIO; }
function profScaduto(lez) { return /^\d{4}-\d{2}-\d{2}$/.test(String(lez.data || '')) && String(lez.data) < oggiRoma(); }
function msgProfScaduto(lez) { return 'Il link dell\'area del professore valeva solo il giorno della lezione (' + dataIt(lez.data) + ') ed è scaduto a mezzanotte.'; }
function puoVedereProf(x, lez) {
  if (!x.email) return false;
  if (x.email === x.owner) return true;   // il proprietario apre l'area professore di ogni lezione
  if (profScaduto(lez)) return false;
  const st = x.c.stato || {};
  return !!lez.prof && emailProfOk(x, lez.prof) && emailCanonica(st, lez.prof) === emailCanonica(st, x.email);
}
async function richiediProfV2(x, id) {
  const lez = await trovaLezioneV2(x.db, id);
  if (!puoVedereProf(x, lez)) {
    await registraV2(x.db, x.email, 'Accesso negato', 'area del professore di ' + lez.nome);
    throw new Errore(profScaduto(lez) ? msgProfScaduto(lez) : 'Questa pagina è riservata al professore della lezione.', 'NON_PROF');
  }
  return lez;
}
/** Salva la lista dei contrappelli solo se nessuno l'ha cambiata nel frattempo (due clic insieme = un contrappello). */
async function cpSalvaV2(db, id, prima, lista) {
  const k = 'CP_' + id, v = JSON.stringify(lista);
  const r = prima.length
    ? await db.prepare('UPDATE proprieta SET v = ? WHERE k = ? AND v = ?').bind(v, k, JSON.stringify(prima)).run()
    : await db.prepare('INSERT OR IGNORE INTO proprieta (k, v) VALUES (?, ?)').bind(k, v).run();
  return !!(r.meta && r.meta.changes);
}
function cpApertoV2(c) { return !!c && !c.fine && Date.now() - c.inizio < CP_DURATA_MAX_MS; }
function baseQr(x, lezId, cp) { return linkFirmaV2(x.origine, lezId) + (cp ? '&c=' + cp : '') + '&q='; }
async function codiciV2(x, lezId, cp, da, a) {
  const chiave = cp ? chiaveCp(lezId, cp) : lezId, ora = Date.now(), n = Math.floor(ora / QR_PASSO_MS), codici = [];
  for (let s = n + da; s <= n + a; s++) codici.push([s, await codiceQr(x.c, chiave, s)]);
  return { ora: ora, passoMs: QR_PASSO_MS, base: baseQr(x, lezId, cp), codici: codici, cp: cp ? +cp : 0 };
}
async function contaV2(db, sql, ...a) { const r = await db.prepare(sql).bind(...a).first(); return r ? +r.n : 0; }
async function iscrittiV2(db, gruppo) {
  const g = gruppoV2(gruppo);
  return g === 'Entrambi' ? contaV2(db, 'SELECT COUNT(*) AS n FROM studenti') : contaV2(db, 'SELECT COUNT(*) AS n FROM studenti WHERE gruppo = ?', g);
}
async function mappaGruppiV2(db) { const m = {}; ((await db.prepare('SELECT matricola, gruppo FROM studenti').all()).results || []).forEach(r => { m[String(r.matricola).toUpperCase()] = r.gruppo; }); return m; }
function indirizzoProfV2(x, lez) {
  const p = String(lez.prof || '').trim().toLowerCase();
  if (emailProfOk(x, p)) return p;
  return DOMINIO.test(x.email) ? x.email : '';
}
/** Apre (riapertura: una volta, 10 minuti) o chiude le firme: le stesse regole dell'interruttore dell'area riservata. */
async function apriChiudiV2(db, lez, aperta) {
  if (aperta) {
    if (lez.aperta) return;
    if ((await cpListaV2(db, lez.id)).length) throw new Errore(MSG_CP_PARTITO);
    if (lez.riaperture >= RIAPERTURE_MAX) throw new Errore(MSG_NO_RIAPERTURA);
    if (Date.now() >= limiteRiapertura(lez)) throw new Errore(MSG_TROPPO_TARDI);
    const fino = Math.ceil((Date.now() + RIAPERTURA_MIN * 60000) / 60000) * 60000;
    const r = await db.prepare('UPDATE lezioni SET aperta = 1, fino = ?, riaperture = riaperture + 1 WHERE id = ? AND riaperture < ?').bind(fino, lez.id, RIAPERTURE_MAX).run();
    if (!r.meta || !r.meta.changes) throw new Errore(MSG_NO_RIAPERTURA);
  } else {
    if (lez.aperta && lez.fino && Date.now() < lez.fino)
      throw new Errore('Le firme sono bloccate aperte: si chiudono da sole alle ' + oraRoma(lez.fino) + '. Fino ad allora l\'interruttore non si può usare.');
    await db.prepare('UPDATE lezioni SET aperta = 0 WHERE id = ?').bind(lez.id).run();
  }
}
async function segnaToltoV2(db, lezId, matricola, email, c) {
  const l = String(lezId).slice(0, 40), k = [];
  if (matricola) k.push('tolto_' + l + '_' + String(matricola).toUpperCase().slice(0, 30));
  if (email) k.push('tolto_' + l + '_' + emailCanonica(c.stato || {}, email).slice(0, 120));
  for (const x of k) await memScrivi(db, x, '1', TOLTO_SEC);
}
/** Per la firma (pezzo 6): il professore l'ha tolto da questa lezione nelle ultime 6 ore? */
async function toltoV2(db, c, lezId, matricola, email) {
  const l = String(lezId).slice(0, 40);
  if (matricola && await memLeggi(db, 'tolto_' + l + '_' + String(matricola).toUpperCase().slice(0, 30))) return true;
  return !!(email && await memLeggi(db, 'tolto_' + l + '_' + emailCanonica(c.stato || {}, email).slice(0, 120)));
}
function normNomeP(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim(); }
function trovaPersonaV2(st, righe, a, perLink) {
  const fuori = perLink ? ' non risulta tra chi ha firmato questa lezione con il link: il contrappello conferma solo chi ha già firmato.' : ' non è in questo elenco.';
  const m = String(a.matricola || '').replace(/\D/g, '');
  if (m) {
    const mm = alias(st, m);
    const r = righe.find(y => String(y.matricola).toUpperCase() === mm || String(y.matricola) === m);
    if (r) return r;
    throw new Errore('La matricola ' + m + fuori);
  }
  const q = normNomeP(a.cognome_nome || ((a.cognome || '') + ' ' + (a.nome || '')));
  if (q.split(' ').length < 2) throw new Errore('Servono nome e cognome (oppure la matricola).');
  const p = q.split(' ');
  const c = righe.filter(y => { const t = ' ' + normNomeP(y.cognome + ' ' + y.nome) + ' '; return p.every(w => t.indexOf(' ' + w + ' ') >= 0); });
  if (c.length === 1) return c[0];
  if (c.length > 1) throw new Errore('Ci sono ' + c.length + ' persone con questo nome (' + c.map(y => y.cognome + ' ' + y.nome + ' ' + y.matricola).join(', ') + '): serve la matricola.');
  throw new Errore(q + fuori);
}
function orarioUscitaV2(v) {
  const t = String(v || '').trim().replace('.', ':');
  if (!t) return '';
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t);
  if (!m) throw new Errore('Orario di uscita non valido: usi il formato 11:30, oppure lo lasci vuoto.');
  return ('0' + m[1]).slice(-2) + ':' + m[2];
}
function firmaValida(f) {
  f = String(f || '');
  if (!/^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(f)) throw new Errore('Manca la firma: lo studente deve firmare nel riquadro.');
  if (f.length > MAX_FIRMA) throw new Errore('Firma troppo grande: la cancelli e la rifaccia più piccola.');
  return f;
}
async function righeLezV2(db, lezId) {
  return ((await db.prepare('SELECT id, ora, email, cognome, nome, matricola, uscita, dispositivo FROM registro WHERE lez = ?').bind(lezId).all()).results || [])
    .map(r => ({ id: r.id, ora: +r.ora, email: r.email, cognome: maiuscole(r.cognome), nome: maiuscole(r.nome), matricola: String(r.matricola), uscita: r.uscita || '', disp: r.dispositivo || '' }));
}
async function eliminaDaProfV2(x, lez, firmaId) {
  const db = x.db;
  const r = await db.prepare('SELECT id, email, cognome, nome, matricola FROM registro WHERE id = ? AND lez = ?').bind(String(firmaId), lez.id).first();
  if (!r) return { ok: true, gia: true };
  const m = String(r.matricola).toUpperCase(), ec = r.email ? emailCanonica(x.c.stato || {}, r.email) : '';
  const cp = ((await db.prepare('SELECT id, email, matricola FROM rifirme_reg WHERE lez = ?').bind(lez.id).all()).results || [])
    .filter(y => String(y.matricola).toUpperCase() === m || (ec && y.email && emailCanonica(x.c.stato || {}, y.email) === ec)).map(y => y.id);
  await db.batch([db.prepare('DELETE FROM registro WHERE id = ?').bind(r.id)].concat(cp.map(id => db.prepare('DELETE FROM rifirme_reg WHERE id = ?').bind(id))));
  await segnaToltoV2(db, lez.id, r.matricola, r.email, x.c);
  const nome = maiuscole(r.cognome) + ' ' + maiuscole(r.nome);
  await registraV2(db, x.email, 'Tolto dall\'elenco dal professore (assente)', lez.nome + ' · ' + nome + ' (' + r.matricola + ')');
  return { ok: true, studente: nome, matricola: r.matricola };
}
async function elencoCpV2(x, lez, n, leggero) {
  const db = x.db, c = (await cpListaV2(db, lez.id)).find(y => y.n === +n);
  if (!c) throw new Errore('Contrappello inesistente.');
  const oraCp = roma(c.inizio).ora, limite = minuti(oraCp) + margineCp(c);
  const gm = lez.gruppo === 'Entrambi' ? await mappaGruppiV2(db) : null;
  const gruppoDi = m => gm ? (gm[String(m).toUpperCase()] || gruppoMatricola(m)) : lez.gruppo;
  const rif = ((await db.prepare('SELECT id, ora, email, cognome, nome, matricola' + (leggero ? '' : ', firma') + ' FROM rifirme_reg WHERE lez = ? AND n = ?').bind(lez.id, c.n).all()).results || [])
    .map(r => ({ id: String(r.id), ora: +r.ora, cognome: maiuscole(r.cognome), nome: maiuscole(r.nome), matricola: String(r.matricola), firma: r.firma || '' }));
  const ord = (a, b) => a.cognome.localeCompare(b.cognome, 'it') || a.nome.localeCompare(b.nome, 'it');
  rif.sort(ord);
  const giaQui = {}; rif.forEach(r => { giaQui[r.matricola.toUpperCase()] = 1; });
  const righe = await righeLezV2(db, lez.id), uscitaDi = {};
  righe.forEach(r => { if (r.uscita) uscitaDi[r.matricola.toUpperCase()] = r.uscita; });
  const uscitiR = righe.filter(r => r.uscita && minuti(r.uscita) <= limite && !giaQui[r.matricola.toUpperCase()]);
  if (!leggero && uscitiR.length) {
    const f = {};
    for (let i = 0; i < uscitiR.length; i += 40) {
      const pezzo = uscitiR.slice(i, i + 40);
      ((await db.prepare('SELECT id, firma FROM registro WHERE id IN (' + pezzo.map(() => '?').join(',') + ')').bind(...pezzo.map(r => r.id)).all()).results || []).forEach(r => { f[r.id] = r.firma; });
    }
    uscitiR.forEach(r => { r.firma = f[r.id] || ''; });
  }
  return {
    n: c.n, inizio: c.inizio, fine: c.fine || 0, ora: oraCp, aperto: cpApertoV2(c), margine: margineCp(c), senzaFirme: !!leggero,
    lezione: lez.nome, data: lez.data, gruppo: lez.gruppo, iscritti: await iscrittiV2(db, lez.gruppo),
    firme: rif.map(r => ({ cognome: r.cognome, nome: r.nome, matricola: r.matricola, ora: roma(r.ora).ora, firma: r.firma, gr: gruppoDi(r.matricola),
      uscita: uscitaDi[r.matricola.toUpperCase()] || '', aggiunto: r.id.indexOf('PROF') === 0, pc: r.id.indexOf('PC') === 0, id: r.id })),
    usciti: uscitiR.sort((a, b) => minuti(a.uscita) - minuti(b.uscita) || a.cognome.localeCompare(b.cognome, 'it'))
      .map(r => ({ cognome: r.cognome, nome: r.nome, matricola: r.matricola, uscita: r.uscita, firma: r.firma || '', dopo: minuti(r.uscita) > minuti(oraCp), gr: gruppoDi(r.matricola) }))
  };
}
/** Funzioni dell'area professore: le può chiamare il professore della lezione (non serve essere rappresentante). */
const PROF_V2 = {
  async profDati(x, id) {
    const db = x.db;
    await limitaV2(db, 'prof', x.email, 200, 600);
    const lez = await richiediProfV2(x, id);
    const lista = await cpListaV2(db, lez.id), conta = {};
    if (lista.length) ((await db.prepare('SELECT n, COUNT(*) AS k FROM rifirme_reg WHERE lez = ? GROUP BY n').bind(lez.id).all()).results || []).forEach(r => { conta[r.n] = r.k; });
    const cps = lista.map(c => ({ n: c.n, inizio: c.inizio, fine: c.fine || 0, aperto: cpApertoV2(c), firme: conta[c.n] || 0 }));
    const ap = cps.find(c => c.aperto), nCp = ap ? ap.n : (cps.length < CP_MAX ? cps.length + 1 : 0), np = nomeProf(x.email);
    return {
      id: lez.id, nome: lez.nome, data: lez.data, gruppo: lez.gruppo, aperta: lez.aperta, fino: lez.fino || 0, soloQr: lez.soloQr, oggi: lez.data === oggiRoma(),
      puoRiaprire: puoRiaprire(lez, lista), finoRiapertura: limiteRiapertura(lez), riaperturaMin: RIAPERTURA_MIN,
      firme: await contaV2(db, 'SELECT COUNT(*) AS n FROM registro WHERE lez = ?', lez.id), iscritti: await iscrittiV2(db, lez.gruppo),
      prof: np, saluto: 'Gentile Prof./Prof.ssa' + (np ? ' ' + np : '') + ',', contrappelli: cps, restanti: Math.max(0, CP_MAX - cps.length),
      ai: true, versione: VERSIONE, ora: Date.now(), cpDa: x.email === x.owner ? 0 : (lez.creata ? lez.creata + CP_DOPO_MIN * 60000 : 0), cpDopoMin: CP_DOPO_MIN,
      invioA: indirizzoProfV2(x, lez),
      qrPronto: await codiciV2(x, lez.id, '', -1, 40),
      qrProntoCp: nCp ? await codiciV2(x, lez.id, String(nCp), -1, 40) : null
    };
  },
  async apriProf(x, id) {
    let lez = null;
    try { lez = await trovaLezioneV2(x.db, id); } catch (e) {}
    if (!lez || !puoVedereProf(x, lez)) {
      await registraV2(x.db, x.email, 'Area professore negata', (lez ? 'area del professore di ' + lez.nome : 'area del professore inesistente') + ' (Cloudflare)' + (lez && profScaduto(lez) ? ' · scaduta' : ''));
      throw new Errore(!lez ? 'Questa lezione non c\'è più: è stata eliminata dall\'area riservata, quindi anche la sua area del professore non esiste più.'
        : profScaduto(lez) ? msgProfScaduto(lez) : 'Questa pagina si apre solo con l\'account istituzionale a cui è stata inviata. Sei entrato come ' + x.email + '.', 'NON_PROF');
    }
    let pre = '';
    try { pre = JSON.stringify(await PROF_V2.profDati(x, lez.id)); } catch (e) {}
    return { l: lez.id, pre: pre, logo: await logoV2(x.db), titolo: 'Area del professore · ' + lez.nome };
  },
  async qrDati(x, id, cp) {
    const db = x.db;
    await limitaV2(db, 'qr', x.email, 400, 600);
    const lez = await richiediProfV2(x, id);
    cp = /^[12]$/.test(String(cp || '')) ? String(cp) : '';
    if (cp && !cpApertoV2((await cpListaV2(db, lez.id)).find(c => c.n === +cp))) throw new Errore('Questo contrappello è chiuso.');
    const q = await codiciV2(x, lez.id, cp, -1, 26);
    return { nome: lez.nome, data: lez.data, gruppo: lez.gruppo, aperta: lez.aperta, soloQr: lez.soloQr, cp: cp ? +cp : 0,
      firme: cp ? await contaV2(db, 'SELECT COUNT(*) AS n FROM rifirme_reg WHERE lez = ? AND n = ?', lez.id, +cp) : await contaV2(db, 'SELECT COUNT(*) AS n FROM registro WHERE lez = ?', lez.id),
      iscritti: await iscrittiV2(db, lez.gruppo), ora: q.ora, passoMs: q.passoMs, base: q.base, codici: q.codici };
  },
  async profFirme(x, id, noti, opz) {
    const db = x.db;
    opz = opz === true ? { rate: true } : (opz && typeof opz === 'object' ? opz : {});
    await limitaV2(db, 'proffirme', x.email, 240, 600);
    const lez = await richiediProfV2(x, id);
    // NIENTE DI NUOVO? numero, ultima firma e uscite: se la pagina ha già questo, non si legge altro
    const g = await db.prepare('SELECT COUNT(*) AS n, MAX(ora) AS u, TOTAL(LENGTH(uscita)) AS s, GROUP_CONCAT(uscita) AS w FROM registro WHERE lez = ?').bind(lez.id).first();
    const gen = 'v2.' + g.n + '.' + (g.u || 0) + '.' + g.s + '.' + (await hashB64('SHA-256', String(g.w || ''), 6)) + '.' + (lez.aperta ? 1 : 0);
    if (opz.gen && String(opz.gen) === gen) return { uguale: true, gen: gen };
    const viste = {};
    (Array.isArray(noti) ? noti : []).slice(0, 600).forEach(v => { viste[String(v)] = 1; });
    const righe = (await righeLezV2(db, lez.id)).sort((a, b) => b.ora - a.ora);
    let nuove = righe.filter(r => !viste[r.id]), resto = false;
    const quante = opz.nomi ? 0 : (opz.rate ? FIRME_A_RATE : 600);
    if (nuove.length > quante) { resto = true; nuove.slice(quante).forEach(r => { r.poi = true; }); nuove = nuove.slice(0, quante); }
    const img = {};
    for (let i = 0; i < nuove.length; i += 40) {
      const p = nuove.slice(i, i + 40);
      ((await db.prepare('SELECT id, firma FROM registro WHERE id IN (' + p.map(() => '?').join(',') + ')').bind(...p.map(r => r.id)).all()).results || []).forEach(r => { img[r.id] = r.firma; });
    }
    const gm = lez.gruppo === 'Entrambi' ? await mappaGruppiV2(db) : null;
    const [pari, disp] = await Promise.all([iscrittiV2(db, 'Pari'), iscrittiV2(db, 'Dispari')]);
    return {
      iscritti: lez.gruppo === 'Entrambi' ? pari + disp : (lez.gruppo === 'Pari' ? pari : disp), aperta: lez.aperta, gruppo: lez.gruppo, resto: resto, gen: gen,
      iscrittiGruppi: { Pari: pari, Dispari: disp },
      firme: righe.map(r => ({ id: r.id, cognome: r.cognome, nome: r.nome, matricola: r.matricola, gr: gm ? (gm[r.matricola.toUpperCase()] || gruppoMatricola(r.matricola)) : lez.gruppo,
        ora: r.ora ? roma(r.ora).ora : '', uscita: r.uscita, firma: viste[r.id] ? '' : (img[r.id] || ''), poi: r.poi ? 1 : 0, pc: r.disp === 'computer-prof' ? 1 : 0 }))
    };
  },
  async profApriFirme(x, id, aperta) {
    await limitaV2(x.db, 'profapri', x.email, 30, 600);
    const lez = await richiediProfV2(x, id);
    await apriChiudiV2(x.db, lez, aperta !== false);
    await registraV2(x.db, x.email, 'Firme ' + (aperta !== false ? 'aperte' : 'chiuse') + ' dal professore', lez.nome);
    return PROF_V2.profDati(x, id);
  },
  async avviaContrappello(x, id) {
    const db = x.db;
    await limitaV2(db, 'cpavvia', x.email, 10, 600);
    const lez = await richiediProfV2(x, id);
    let n = 0;
    for (let tentativo = 0; tentativo < 3 && !n; tentativo++) {
      const lista = await cpListaV2(db, lez.id), aperto = lista.find(cpApertoV2);
      if (aperto) { n = aperto.n; break; }
      if (lista.length >= CP_MAX) throw new Errore(CP_MAX === 1 ? 'Ha già fatto il contrappello di questa lezione (se ne può fare uno solo).' : 'Ha già fatto i ' + CP_MAX + ' contrappelli previsti per questa lezione.');
      const da = x.email === x.owner ? 0 : (lez.creata ? lez.creata + CP_DOPO_MIN * 60000 : 0);
      if (da && Date.now() < da) throw new Errore('Il contrappello si può fare dalle ' + roma(da).ora + ' (' + CP_DOPO_MIN + ' minuti dopo la creazione della lezione).');
      const nuovo = lista.concat([{ n: lista.length + 1, inizio: Date.now(), m: CP_MARGINE_MIN }]);
      if (await cpSalvaV2(db, lez.id, lista, nuovo)) {
        n = lista.length + 1;
        // da questo momento il link della lezione è chiuso: nessuno può più fare la prima firma
        await db.prepare('UPDATE lezioni SET aperta = 0 WHERE id = ?').bind(lez.id).run();
        await registraV2(db, x.email, 'Contrappello avviato', lez.nome + ' · contrappello ' + n + ' · firme della lezione chiuse');
      }
    }
    if (!n) throw new Errore('Riprova: il contrappello è appena cambiato.');
    let qr = null; try { qr = await PROF_V2.qrDati(x, id, n); } catch (e) {}
    const c = (await cpListaV2(db, lez.id)).find(y => y.n === n) || {};
    return { n: n, qr: qr, inizio: c.inizio || Date.now(), ora: Date.now(), bloccoMs: CP_BLOCCO_MIN * 60000 };
  },
  async chiudiContrappello(x, id, n) {
    const db = x.db;
    await limitaV2(db, 'cpchiudi', x.email, 20, 600);
    const lez = await richiediProfV2(x, id);
    for (let tentativo = 0; tentativo < 3; tentativo++) {
      const lista = await cpListaV2(db, lez.id), c = lista.find(y => y.n === +n);
      if (!c) throw new Errore('Contrappello inesistente.');
      const resta = c.inizio + CP_BLOCCO_MIN * 60000 - Date.now();
      if (!c.fine && resta > 0) throw new Errore('Il QR del contrappello resta aperto almeno ' + CP_BLOCCO_MIN + ' minuti: si può chiudere tra ' + Math.ceil(resta / 1000) + ' secondi.');
      if (c.fine) break;
      if (await cpSalvaV2(db, lez.id, lista, lista.map(y => y.n === +n ? Object.assign({}, y, { fine: Date.now() }) : y))) break;
    }
    return elencoCpV2(x, lez, n, true);
  },
  async elencoContrappello(x, id, n, leggero) {
    await limitaV2(x.db, 'cpelenco', x.email, 400, 600);
    const lez = await trovaLezioneV2(x.db, id);
    if (!puoVedereProf(x, lez) && !x.admin) {
      await registraV2(x.db, x.email, 'Accesso negato', 'elenco del contrappello di ' + lez.nome);
      throw new Errore('Questo elenco è riservato al professore della lezione.');
    }
    return elencoCpV2(x, lez, n, !!leggero);
  },
  async profEliminaFirma(x, id, firmaId) {
    await limitaV2(x.db, 'profelimina', x.email, 120, 600);
    return eliminaDaProfV2(x, await richiediProfV2(x, id), firmaId);
  },
  async profEliminaCp(x, id, n, rigaId) {
    const db = x.db;
    await limitaV2(db, 'profelimina', x.email, 120, 600);
    const lez = await richiediProfV2(x, id);
    const r = await db.prepare('SELECT id, email, cognome, nome, matricola FROM rifirme_reg WHERE id = ? AND lez = ? AND n = ?').bind(String(rigaId), lez.id, +n).first();
    if (!r) return { ok: true, gia: true };
    const m = String(r.matricola).toUpperCase(), st = x.c.stato || {}, ec = r.email ? emailCanonica(st, r.email) : '';
    const f = (await righeLezV2(db, lez.id)).find(y => y.matricola.toUpperCase() === m || (ec && y.email && emailCanonica(st, y.email) === ec));
    if (f) return Object.assign(await eliminaDaProfV2(x, lez, f.id), { anche_firma: true });
    await db.prepare('DELETE FROM rifirme_reg WHERE id = ?').bind(r.id).run();
    await segnaToltoV2(db, lez.id, r.matricola, r.email, x.c);
    const nome = maiuscole(r.cognome) + ' ' + maiuscole(r.nome);
    await registraV2(db, x.email, 'Tolto dal contrappello dal professore (assente)', lez.nome + ' · contrappello ' + n + ' · ' + nome + ' (' + r.matricola + ')');
    return { ok: true, studente: nome, matricola: r.matricola };
  },
  async profElencoClasse(x, id) {
    await limitaV2(x.db, 'profclasse', x.email, 40, 600);
    const lez = await richiediProfV2(x, id);
    return { gruppo: lez.gruppo, s: (await studentiV2(x.db, lez.gruppo)).map(s => [s.cognome, s.nome, s.matricola, s.gruppo || '']) };
  },
  async profFirmaQui(x, id, d) {
    const db = x.db;
    d = d || {};
    await limitaV2(db, 'firmaqui', x.email, 80, 600);
    const lez = await richiediProfV2(x, id);
    const firma = firmaValida(d.firma);
    const uscita = orarioUscitaV2(d.uscita);
    if (uscita) {
      if (lez.data !== oggiRoma()) throw new Errore('L\'orario di uscita si indica solo il giorno della lezione.');
      const ora = roma(Date.now()).ora;
      if (minuti(uscita) < minuti(ora) - 1) throw new Errore('L\'orario di uscita deve essere da adesso in poi: ora sono le ' + ora + '. Non si può indicare un orario già passato.');
    }
    const g = lez.gruppo, elenco = await studentiV2(db, g), st = x.c.stato || {};
    if (!elenco.length) throw new Errore('L\'elenco della classe è vuoto: avvisi i rappresentanti.');
    const mIn = String(d.matricola || '').replace(/\s+/g, '').toUpperCase();
    let r;
    try { r = trovaPersonaV2(st, elenco, mIn ? { matricola: mIn } : { cognome_nome: d.nomeIntero || ((d.cognome || '') + ' ' + (d.nome || '')) }, false); }
    catch (e) {
      const altro = g === 'Pari' ? 'Dispari' : g === 'Dispari' ? 'Pari' : '';
      if (mIn && altro && await db.prepare('SELECT 1 FROM studenti WHERE matricola = ? AND gruppo = ?').bind(alias(st, mIn), altro).first())
        throw new Errore('La matricola ' + mIn + ' è del gruppo ' + altro.toLowerCase() + ': questa lezione è per il gruppo ' + g.toLowerCase() + '.');
      throw new Errore(String(e.message).replace(' non è in questo elenco.', ' non è negli elenchi di questa classe.'));
    }
    const ins = await db.prepare('INSERT OR IGNORE INTO registro (id, lez, ora, email, cognome, nome, matricola, firma, uscita, dispositivo, impronta) VALUES (?, ?, ?, \'\', ?, ?, ?, ?, ?, \'computer-prof\', \'\')')
      .bind(nuovoIdV2(), lez.id, Date.now(), r.cognome, r.nome, r.matricola, firma, uscita).run();
    if (!ins.meta || !ins.meta.changes) throw new Errore(r.cognome + ' ' + r.nome + ' ha già firmato questa lezione.');
    await registraV2(db, x.email, 'Firma sul computer del professore', lez.nome + ' · ' + r.cognome + ' ' + r.nome + ' (' + r.matricola + ')');
    return { ok: true, studente: r.cognome + ' ' + r.nome, matricola: r.matricola, uscita: uscita };
  },
  async profFirmaCpQui(x, id, d) {
    const db = x.db;
    d = d || {};
    await limitaV2(db, 'cpqui', x.email, 60, 600);
    const lez = await richiediProfV2(x, id);
    const lista = await cpListaV2(db, lez.id);
    if (!lista.length) throw new Errore('Per questa lezione il contrappello non è ancora stato fatto.');
    const c = lista.find(y => y.n === (Number(d.n) || lista[lista.length - 1].n));
    if (!c) throw new Errore('Contrappello inesistente.');
    const firma = firmaValida(d.firma);
    const r = trovaPersonaV2(x.c.stato || {}, await righeLezV2(db, lez.id), d.matricola ? { matricola: d.matricola } : { cognome_nome: d.nomeIntero || ((d.cognome || '') + ' ' + (d.nome || '')) }, true);
    const limite = minuti(roma(c.inizio).ora) + margineCp(c);
    if (r.uscita && minuti(r.uscita) <= limite) throw new Errore(r.cognome + ' ' + r.nome + ' è già nell\'elenco del contrappello: aveva indicato l\'uscita alle ' + r.uscita + '.');
    const ins = await db.prepare('INSERT OR IGNORE INTO rifirme_reg (id, lez, n, ora, email, cognome, nome, matricola, firma, dispositivo, impronta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, \'computer-prof\', \'\')')
      .bind('PC' + nuovoIdV2().slice(0, 18), lez.id, c.n, Date.now(), r.email || '', r.cognome, r.nome, r.matricola, firma).run();
    if (!ins.meta || !ins.meta.changes) throw new Errore(r.cognome + ' ' + r.nome + ' ha già rifirmato questo contrappello.');
    await registraV2(db, x.email, 'Rifirma sul computer del professore', lez.nome + ' · contrappello ' + c.n + ' · ' + r.cognome + ' ' + r.nome + ' (' + r.matricola + ')');
    return { ok: true, studente: r.cognome + ' ' + r.nome, n: c.n };
  },
  async profInviaPdf(x, d) {
    const db = x.db;
    d = d || {};
    await limitaV2(db, 'profpdf', x.email, 12, 3600);
    const lez = await richiediProfV2(x, d.id);
    const a = indirizzoProfV2(x, lez);
    if (!a) throw new Errore('Non trovo l\'email istituzionale a cui mandarlo: scarica il PDF con l\'altro pulsante.');
    const b64 = String(d.b64 || '');
    if (!b64 || b64.length > 14000000 || !/^[A-Za-z0-9+\/=]+$/.test(b64)) throw new Errore('PDF mancante o troppo grande.');
    if (atob(b64.slice(0, 8)).slice(0, 4) !== '%PDF') throw new Errore('Si può mandare solo il PDF generato da questa pagina.');
    const cp = /^\d+$/.test(String(d.cp || '')) ? Number(d.cp) : 0;
    const cosa = cp ? 'Contrappello ' + cp : 'Foglio firme';
    const titolo = cosa + ' · ' + lez.nome + ' del ' + dataIt(lez.data);
    const nomeFile = (cosa + ' - ' + lez.nome + ' - ' + lez.data).replace(/[\\\/:*?"<>|]+/g, '-') + '.pdf';
    const testo = 'Buongiorno,\n\nin allegato trova il PDF "' + titolo + '" (gruppo ' + nomeGruppo(lez.gruppo) + '), scaricato dalla sua Area professore.\n\nQuesta email arriva solo all\'indirizzo a cui è stata inviata l\'area della lezione.\n\nScript · foglio firme';
    const q = await accoda({ DB: db }, { a: a, oggetto: titolo, allegati: [{ nome: nomeFile, tipo: 'application/pdf', b64: b64 }],
      html: '<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.55;color:#15171c">' + escH(testo).replace(/\n/g, '<br>') + '</div>' });
    if (q.err) throw new Errore(q.err);
    await registraV2(db, x.email, 'PDF all\'area professore', titolo + ' → ' + a);
    return { ok: true, a: a, coda: true };
  }
};
/* =====================================================================================================================
 *  cf16 — FIRMA E CONTRAPPELLO DEGLI STUDENTI SU D1 (pezzo 6). Valgono SOLO dopo lo scambio (conf v2 = '1'):
 *  le firme si scrivono direttamente in «registro» / «rifirme_reg», con le stesse regole e gli stessi messaggi del foglio
 *  (verificaStudente, invia, verificaCp_, inviaContrappello, infoLezione). Non c'è più Google a cui passare la palla:
 *  ogni «no» è definitivo e con il messaggio giusto. Prima dello scambio la firma resta quella di sempre (foglio).
 * ===================================================================================================================== */
const MSG_INCOGNITO = 'Dalla navigazione in incognito non si può firmare: apri il link nel browser normale.';
const MSG_STESSO_TELEFONO = 'Da questo telefono ha già firmato un altro account per questa lezione: ognuno firma dal proprio telefono. Se il tuo è scarico o rotto, scrivi ai rappresentanti con «Non riesco a firmare».';
const MSG_SENZA_MATRICOLA = 'L\'indirizzo del tuo account non contiene la matricola, quindi il sito non può sapere che questa matricola è la tua: non puoi firmare da solo. Manda la richiesta ai rappresentanti con «Non riesco a firmare»: ti aggiungono loro.';
const MSG_CP_SENZA_FIRMA = 'Il contrappello è solo per chi ha già firmato questa lezione con il link: tu non risulti tra le firme. Se eri in aula e non ci sei riuscito, manda la richiesta ai rappresentanti.';
const MSG_LINK_SCADUTO = 'Il link di questa lezione è scaduto: vale ' + LINK_DURATA_MIN + ' minuti dalla creazione.';
const MSG_CHIUSE = 'Le firme per questa lezione sono chiuse.';
const MSG_AREA_PROF = 'Il link di questa lezione non è ancora attivo: i rappresentanti devono prima mandare al professore la sua area. Riprova tra poco.';
const IMPRONTA_MS = 3 * 60000;
let ALIAS_V2 = null, ALIAS_V2_T = 0;
async function modoV2(db) {
  const r = await db.prepare("SELECT v FROM conf WHERE k = 'v2'").first();
  return !!(r && r.v === '1');
}
/** La configurazione «v2»: segreto e glob di sempre, ma generazione delle tessere e matricole vecchie dal database. */
async function confV2(env, c) {
  if (!ALIAS_V2 || Date.now() - ALIAS_V2_T > 30000) {
    const a = {};
    ((await env.DB.prepare('SELECT vecchia, nuova FROM alias').all()).results || []).forEach(r => { a[String(r.vecchia).toUpperCase()] = String(r.nuova).toUpperCase(); });
    ALIAS_V2 = a; ALIAS_V2_T = Date.now();
  }
  const gen = await genTessereV2(env.DB);
  return { segreto: c.segreto, glob: c.glob || {}, v2: true, stato: { alias: ALIAS_V2, gen: gen, pgen: (c.stato && c.stato.pgen) || '0', rinnovaGiorni: 15 } };
}
function matricolaGrezza(email) { const m = String(email || '').match(/[._](\d{4,8})@/); return m ? m[1] : ''; }
async function studenteV2(db, m) {
  const r = await db.prepare('SELECT matricola, cognome, nome, gruppo FROM studenti WHERE matricola = ?').bind(String(m).toUpperCase()).first();
  return r ? { matricola: String(r.matricola).toUpperCase(), cognome: maiuscole(r.cognome), nome: maiuscole(r.nome), gruppo: r.gruppo } : null;
}
/** La tessera, con le regole del foglio (tesseraVerificaV2_): generazione, revoca della persona, elenchi. */
async function tesseraV2(env, c2, t, dev) {
  const tess = await tessera(c2, t, dev);
  if (!tess) return { err: 'Tessera non valida o scaduta: entra di nuovo con Google (una volta sola).', codice: 'TESSERA' };
  const p = String(daB64urlSicuro(String(t).split('.')[0])).split('|');
  const scade = parseInt(p[4], 36) * 1000;
  if (await tesseraRevocataV2(env.DB, c2, tess.email, scade)) return { err: 'Questa tessera è stata revocata: entra di nuovo con Google.', codice: 'TESSERA' };
  const mat = matricolaDaEmail(c2.stato, tess.email);
  if (!mat || !(await studenteV2(env.DB, mat))) return { err: 'La tua matricola non è più negli elenchi di questa classe: scrivi ai rappresentanti.', codice: 'ELENCO' };
  return tess;
}
function daB64urlSicuro(x) { try { return daB64url(x); } catch (e) { return ''; } }
/** Come controllaStudente_ del foglio (il collegamento automatico della matricola vecchia lo fa ancora Jarvis). */
async function controllaStudenteV2(x, email, nome, cognome, matricola, gruppo, legata) {
  const db = x.db, st = x.c.stato;
  gruppo = gruppoV2(gruppo);
  if (email && !matricolaDaEmail(st, email) && !(legata && legata === matricola)) {
    await registraV2(db, email, 'Firma bloccata: account senza matricola', email + ' ha provato a usare la matricola ' + String(matricola).slice(0, 20));
    throw new Errore(MSG_SENZA_MATRICOLA);
  }
  const altro = gruppo === 'Pari' ? 'Dispari' : gruppo === 'Dispari' ? 'Pari' : '';
  let mEmail = matricolaDaEmail(st, email);
  if (mEmail && mEmail !== matricola) {   // cf17: la matricola vecchia dell'email si collega da sola se il nome dell'elenco è quello dell'email
    const g0 = matricolaGrezza(email);
    if (g0 && alias(st, g0) === g0 && /^\d{4,8}$/.test(String(matricola))) {
      try { await collegaMatricolaV2(x, email, matricola, 'automatico'); mEmail = matricolaDaEmail(st, email); } catch (e) {}
    }
  }
  if (mEmail && mEmail !== matricola) {
    const grezza = matricolaGrezza(email);
    const vecchia = grezza === mEmail && !(await studenteV2(db, grezza));
    throw new Errore('La matricola non corrisponde alla tua email universitaria. Ognuno firma solo per sé.' +
      (vecchia ? ' Se hai cambiato corso o superato il semestre filtro e la tua email ha ancora la matricola vecchia (' + grezza + '), controlla di aver scritto nome e cognome come nell\'elenco: il collegamento alla matricola nuova è automatico solo se corrispondono al nome della tua email. Altrimenti chiedi a Jarvis.' : ''));
  }
  const s = await studenteV2(db, matricola);
  if (!s || (gruppo !== 'Entrambi' && s.gruppo !== gruppo)) {
    if (altro && ((s && s.gruppo === altro) || (!s && gruppoMatricola(matricola) === altro)))
      throw new Errore('La matricola ' + matricola + ' è del gruppo ' + altro.toLowerCase() + ': questa lezione è per il gruppo ' + gruppo.toLowerCase() + '.');
    if (!(await iscrittiV2(db, gruppo))) throw new Errore('L\'elenco del gruppo ' + gruppo.toLowerCase() + ' è vuoto: avvisa chi ha creato il foglio.');
    throw new Errore('La matricola ' + matricola + ' non è nell\'elenco di questa classe.');
  }
  if (!nomeTorna([s.cognome, s.nome], nome, cognome)) throw new Errore('Nome e cognome non corrispondono alla matricola ' + matricola + '. Scrivili come risultano all\'iscrizione.');
  return s;
}
async function lezFirmaV2(x, l) {
  const lez = await trovaLezioneV2(x.db, l);
  if (serveProf(lez)) throw new Errore(MSG_AREA_PROF);
  return lez;
}
function lezApertaV2(lez) {
  if (lez.scaduta) throw new Errore(MSG_LINK_SCADUTO);
  if (!lez.aperta) throw new Errore(MSG_CHIUSE);
}
async function incognitoV2(x, d, lez, cosa) {
  if (d && d.priv === true) {
    await registraV2(x.db, x.email, 'Firma bloccata: incognito', cosa + ' ' + lez.nome + ' · ' + x.email + ' ha provato a firmare da una finestra in incognito');
    throw new Errore(MSG_INCOGNITO);
  }
}
async function nonToltoV2(x, lez, matricola) { if (await toltoV2(x.db, x.c, lez.id, matricola, x.email)) throw new Errore(MSG_TOLTO); }
/** Ha già firmato? '' | 'email' | 'matricola' | 'dispositivo' | {stessa: true} (la stessa firma rimandata). */
async function giaFirmatoV2(x, tab, lezId, n, matricola, disp, idem) {
  const st = x.c.stato, ce = emailCanonica(st, x.email);
  const r = ((await x.db.prepare('SELECT email, matricola, dispositivo, idem FROM ' + tab + ' WHERE lez = ?' + (n ? ' AND n = ' + (+n) : '')).bind(lezId).all()).results || []);
  const mia = r.find(y => y.email && emailCanonica(st, y.email) === ce);
  if (mia && idem && mia.idem === idem) return { stessa: true };
  if (mia) return 'email';
  if (r.some(y => String(y.matricola).toUpperCase() === matricola)) return 'matricola';
  if (disp && r.some(y => y.dispositivo === disp && emailCanonica(st, y.email || '') !== ce)) return 'dispositivo';
  return '';
}
async function improntaV2(x, tab, lezId, n, imp, cosa, lezNome) {
  if (!imp) return;
  const st = x.c.stato, ce = emailCanonica(st, x.email);
  const r = ((await x.db.prepare('SELECT email FROM ' + tab + ' WHERE lez = ?' + (n ? ' AND n = ' + (+n) : '') + ' AND impronta = ? AND ora > ?').bind(lezId, imp, Date.now() - IMPRONTA_MS).all()).results || [])
    .filter(y => emailCanonica(st, y.email) !== ce);
  if (r.length) await registraV2(x.db, x.email, 'Stesso telefono?', cosa + ' ' + lezNome + ': ' + x.email + ' ha firmato da un telefono con la stessa impronta di ' + r.map(y => y.email).join(', ') + ' (pochi minuti prima). Può essere un caso (stesso modello) o un cambio di account in incognito: da controllare.');
}
function dispV2(d) { const v = String(d || ''); return /^[A-Za-z0-9_-]{16,48}$/.test(v) ? v : ''; }
function idemV2(d) { const v = String(d || ''); return /^[A-Za-z0-9]{10,40}$/.test(v) ? v : ''; }
function impV2(d) { const v = String(d || ''); return /^[a-z0-9]{6,24}$/.test(v) ? v : ''; }
function firmaStudente(f) {
  f = String(f || '');
  if (!/^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(f)) throw new Errore('Firma mancante, riprova.');
  if (f.length > MAX_FIRMA) throw new Errore('Firma troppo grande: cancella e rifalla più piccola.');
  return f;
}
function uscitaStudente(lez, v) {
  const t = String(v || '').trim().replace('.', ':');
  if (!t) return '';
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t);
  if (!m) throw new Errore('Orario di uscita non valido: usa il formato 11:30, oppure lascialo vuoto.');
  const u = ('0' + m[1]).slice(-2) + ':' + m[2];
  if (lez.data !== oggiRoma()) throw new Errore('L\'orario di uscita si indica solo il giorno della lezione. Per correzioni scrivi ai rappresentanti.');
  const ora = roma(Date.now()).ora;
  if (minuti(u) < minuti(ora) - 1) throw new Errore('L\'orario di uscita deve essere da adesso in poi: ora sono le ' + ora + '. Non si può indicare un orario già passato.');
  return u;
}
async function erroreGiaV2(x, chi, matricola, lez, cp) {
  if (chi === 'dispositivo') {
    await registraV2(x.db, x.email, 'Firma bloccata: stesso telefono', (cp ? 'contrappello ' : '') + lez.nome + ' · ' + x.email + ' ha provato a ' + (cp ? 'rifirmare' : 'firmare') + ' da un telefono già usato da un altro account');
    return new Errore(cp ? 'Da questo telefono ha già rifirmato un altro account per questo contrappello: ognuno rifirma dal proprio telefono.' : MSG_STESSO_TELEFONO);
  }
  if (cp) return new Errore('Hai già firmato questo contrappello.');
  return new Errore(chi === 'email' ? 'Con questa email hai già firmato per questa lezione.' : 'La matricola ' + matricola + ' ha già firmato per questa lezione.');
}
/** La firma «normale» di questa persona per la lezione: {matricola, uscita} o null. */
async function miaFirmaV2(x, lezId) {
  const st = x.c.stato, ce = emailCanonica(st, x.email), mt = matricolaDaEmail(st, x.email);
  const r = ((await x.db.prepare('SELECT email, matricola, uscita, cognome, nome FROM registro WHERE lez = ?').bind(lezId).all()).results || [])
    .find(y => (y.email && emailCanonica(st, y.email) === ce) || (mt && String(y.matricola).toUpperCase() === mt));
  return r ? { matricola: String(r.matricola).toUpperCase(), uscita: r.uscita || '', nome: maiuscole(r.nome), cognome: maiuscole(r.cognome) } : null;
}
async function cpDiV2(x, lez, n) {
  n = /^[12]$/.test(String(n)) ? +n : 0;
  if (!n) throw new Errore('Contrappello non valido.');
  const c = (await cpListaV2(x.db, lez.id)).find(y => y.n === n);
  if (!c) throw new Errore('Contrappello non valido.');
  return c;
}
function cpFirmabileV2(c) { return Date.now() < (c.fine || (c.inizio + CP_DURATA_MAX_MS)) + 3 * 60000; }
/** verificaCp_ del foglio. */
async function verificaCpV2(x, lez, d, senzaDoppioni) {
  const c = await cpDiV2(x, lez, d.cp), n = c.n, chiave = chiaveCp(lez.id, n);
  if (!(await passValido(x.c, chiave, x.email, d.pass))) {
    await registraV2(x.db, x.email, 'Contrappello senza QR', 'tentativo di firmare il contrappello di ' + lez.nome + ' senza aver inquadrato il QR');
    throw new Errore('Per il contrappello inquadra con la fotocamera il QR proiettato in aula.');
  }
  const mia = await miaFirmaV2(x, lez.id);
  if (mia && mia.uscita && minuti(mia.uscita) <= minuti(roma(c.inizio).ora) + margineCp(c))
    throw new Errore('Sei già nella lista del contrappello: avevi indicato l\'uscita alle ' + mia.uscita + '. Non devi firmare di nuovo.');
  if (!cpFirmabileV2(c)) throw new Errore('Il contrappello è chiuso.');
  const matricola = alias(x.c.stato, d.matricola);
  await nonToltoV2(x, lez, matricola);
  const legata = !matricolaDaEmail(x.c.stato, x.email) && mia ? mia.matricola : '';
  const s = await controllaStudenteV2(x, x.email, d.nome, d.cognome, matricola, lez.gruppo, legata);
  if (!mia) {
    await registraV2(x.db, x.email, 'Contrappello senza firma', lez.nome + ' · ' + x.email + ' ha provato a rifirmare il contrappello senza aver firmato la lezione con il link');
    throw new Errore(MSG_CP_SENZA_FIRMA);
  }
  if (!senzaDoppioni) {
    const chi = await giaFirmatoV2(x, 'rifirme_reg', lez.id, n, s.matricola, dispV2(d.disp), '');
    if (chi) throw await erroreGiaV2(x, chi, s.matricola, lez, true);
  }
  return { nome: s.nome, cognome: s.cognome, matricola: s.matricola, n: n };
}
const FIRMA_V2 = {
  async verificaStudente(x, d) {
    await limitaV2(x.db, 'dati', x.email, 25, 600);
    const lez = await lezFirmaV2(x, d.l);
    await incognitoV2(x, d, lez, d.cp ? 'Contrappello' : 'Firma');
    if (d.cp) return verificaCpV2(x, lez, d);
    lezApertaV2(lez);
    const matricola = alias(x.c.stato, d.matricola);
    await nonToltoV2(x, lez, matricola);
    const s = await controllaStudenteV2(x, x.email, d.nome, d.cognome, matricola, lez.gruppo);
    const chi = await giaFirmatoV2(x, 'registro', lez.id, 0, matricola, dispV2(d.disp), '');
    if (chi) throw await erroreGiaV2(x, chi, matricola, lez, false);
    return { nome: s.nome, cognome: s.cognome, matricola: s.matricola };
  },
  async invia(x, d, arrivo) {
    const idem = idemV2(d.idem);
    const lez = await lezFirmaV2(x, d.l);
    if (idem) {   // la stessa firma rimandata (rete caduta dopo l'invio): già registrata, si risponde «fatto»
      const g = await giaFirmatoV2(x, 'registro', lez.id, 0, '-', '', idem);
      if (g && g.stessa) { const m = await miaFirmaV2(x, lez.id); return { nome: m ? m.nome : '', email: x.email, mail: false, limite: true, cf: 1, v2: 1, t: { prima: 0, fila: 0, foglio: 0, tot: Date.now() - arrivo } }; }
    }
    await limitaV2(x.db, 'firma', x.email, 10, 600);
    lezApertaV2(lez);
    const matricola = alias(x.c.stato, d.matricola);
    if (!/^[A-Z0-9]{3,20}$/.test(matricola)) throw new Errore('Matricola non valida: solo cifre e lettere.');
    await nonToltoV2(x, lez, matricola);
    const s = await controllaStudenteV2(x, x.email, d.nome, d.cognome, matricola, lez.gruppo);
    const uscita = uscitaStudente(lez, d.uscita);
    const firma = firmaStudente(d.firma);
    await incognitoV2(x, d, lez, 'Firma');
    const disp = dispV2(d.disp), imp = impV2(d.imp);
    const chi = await giaFirmatoV2(x, 'registro', lez.id, 0, matricola, disp, '');
    if (chi) throw await erroreGiaV2(x, chi, matricola, lez, false);
    const t1 = Date.now();
    // l'ultimo controllo e la scrittura insieme: la riga si scrive SOLO se la lezione è ancora aperta in questo istante
    // (stesso «fino» letto prima) e nessuno ha firmato nel frattempo con quella matricola (indice unico)
    let r;
    try {
      r = await x.db.prepare('INSERT INTO registro (id, lez, ora, email, cognome, nome, matricola, firma, uscita, dispositivo, impronta, idem) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM lezioni WHERE id = ? AND aperta = 1 AND (fino IS NULL OR fino > ?))')
        .bind(nuovoIdV2(), lez.id, Date.now(), x.email, s.cognome, s.nome, s.matricola, firma, uscita, disp, imp, idem || null, lez.id, Date.now()).run();
    } catch (e) {
      if (/UNIQUE/i.test(String(e && e.message))) throw new Errore('La matricola ' + matricola + ' ha già firmato per questa lezione.');
      throw e;
    }
    if (!r.meta || !r.meta.changes) {
      const l2 = await trovaLezioneV2(x.db, lez.id);
      throw new Errore(l2.scaduta ? MSG_LINK_SCADUTO : MSG_CHIUSE);
    }
    try { await improntaV2(x, 'registro', lez.id, 0, imp, 'Firma', lez.nome); } catch (e) {}
    return { nome: s.nome, email: x.email, mail: false, limite: true, cf: 1, v2: 1, t: { prima: t1 - arrivo, fila: 0, foglio: Date.now() - t1, tot: Date.now() - arrivo } };
  },
  async inviaContrappello(x, d) {
    const idem = idemV2(d.idem);
    const lez = await lezFirmaV2(x, d.l);
    if (idem) {
      const c0 = (await cpListaV2(x.db, lez.id)).find(y => y.n === +d.cp);
      if (c0) { const g = await giaFirmatoV2(x, 'rifirme_reg', lez.id, c0.n, '-', '', idem); if (g && g.stessa) return { nome: '', n: c0.n, email: x.email, cf: 1, v2: 1 }; }
    }
    await limitaV2(x.db, 'cpfirma', x.email, 10, 600);
    const s = await verificaCpV2(x, lez, d, true);
    const firma = firmaStudente(d.firma);
    await incognitoV2(x, d, lez, 'Contrappello');
    const disp = dispV2(d.disp), imp = impV2(d.imp);
    const chi = await giaFirmatoV2(x, 'rifirme_reg', lez.id, s.n, s.matricola, disp, '');
    if (chi) throw await erroreGiaV2(x, chi, s.matricola, lez, true);
    try {
      await x.db.prepare('INSERT INTO rifirme_reg (id, lez, n, ora, email, cognome, nome, matricola, firma, dispositivo, impronta, idem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(nuovoIdV2(), lez.id, s.n, Date.now(), x.email, s.cognome, s.nome, s.matricola, firma, disp, imp, idem || null).run();
    } catch (e) {
      if (/UNIQUE/i.test(String(e && e.message))) throw new Errore('Hai già firmato questo contrappello.');
      throw e;
    }
    try { await improntaV2(x, 'rifirme_reg', lez.id, s.n, imp, 'Contrappello', lez.nome); } catch (e) {}
    return { nome: s.nome, n: s.n, email: x.email, cf: 1, v2: 1 };
  }
};
/** I dati della pagina (come infoLezione del foglio), dal database. */
async function infoPaginaV2(x, lez, esito, pass) {
  const db = x.db, gl = x.c.glob || {}, st = x.c.stato, email = x.email;
  const ce = emailCanonica(st, email), mt = matricolaDaEmail(st, email);
  const s = mt ? await studenteV2(db, mt) : null;
  const kt = 'TEMA_' + (await hashB64('MD5', ce, 16)), kn = 'NV_f_' + (await hashB64('SHA-256', ce, 16));
  const [tema, nv, wa, rapp] = await Promise.all([propV2(db, kt), propV2(db, kn), propV2(db, 'WHATSAPP'), amministratoriV2(db)]);
  const ora = Date.now(), r2 = roma(ora), nov = gl.novita || {};
  let temaO = null; try { temaO = tema ? JSON.parse(tema) : null; } catch (e) {}
  return {
    nome: lez.nome, data: lez.data, aperta: lez.aperta, scaduta: lez.scaduta, linkMin: LINK_DURATA_MIN, gruppo: lez.gruppo, soloQr: !!lez.soloQr, qr: esito, pass: pass,
    email: email, matricola: mt, admin: email === x.owner || rapp.indexOf(email) !== -1,
    contatto: x.owner || gl.contatto, contatti: gl.contatti || [], whatsapp: wa,
    ai: true, oggi: r2.data === lez.data, ora: r2.ora,
    novita: { versione: nov.versione, ultima: nov.ultima, data: nov.data, visto: !!nov.ultima && nv === nov.ultima, conEmail: true, storia: nov.storia || [] },
    altroGruppo: ((lez.gruppo === 'Pari' || lez.gruppo === 'Dispari') && s && s.gruppo !== lez.gruppo) ? s.gruppo : undefined,
    altroAccount: '', omonimi: false, nomeMio: s ? (s.nome.split(' ')[0] || '') : '', tema: temaO
  };
}
/** L'apertura del link (o del QR del contrappello): il «timbro» e i dati della pagina, tutto qui. */
async function apriV2(x, a, arrivo) {
  const l = /^[A-Za-z0-9_\-]{1,40}$/.test(String(a.l || '')) ? String(a.l) : '';
  if (!l) throw new Errore('Questo link non è valido o la lezione è stata eliminata.');
  if (a.t) throw new Errore('Il link personale non è ancora disponibile qui: apri il link normale della lezione o scrivi ai rappresentanti.');
  const lez = await lezFirmaV2(x, l), q = String(a.q || '').slice(0, 40);
  const fuori = (info, extra) => ({ l: l, q: q, cp: extra.cp || '', inv: '', pass: info.pass || '', qrEsito: info.qr || '', admin: info.admin ? '1' : '', home: (x.c.glob || {}).home || '',
    pre: JSON.stringify(info), cf: x.origine, v2: 1, ms: { cf: Date.now() - arrivo } });
  if (a.c) {
    const n = /^[12]$/.test(String(a.c)) ? +a.c : 0;
    const c = n ? (await cpListaV2(x.db, lez.id)).find(y => y.n === n) : null;
    if (!c) throw new Errore('Contrappello non valido.');
    const chiave = chiaveCp(lez.id, n);
    let esito = '', pass = '';
    if (q) {
      esito = (await qrOk(x.c, chiave, q, arrivo)) ? 'ok' : 'falso';
      if (esito === 'ok' && !cpApertoV2(c)) esito = 'cp_chiuso';
      if (esito === 'ok') pass = await passCrea(x.c, chiave, x.email);
      if (esito === 'falso') await registraV2(x.db, x.email, 'QR falso', 'codice QR non valido per ' + lez.nome);
    } else esito = 'manca';
    const info = await infoPaginaV2(x, lez, esito, pass);
    info.cp = n; info.cpAperto = cpApertoV2(c);
    const mia = await miaFirmaV2(x, lez.id);
    if (mia) info.precompila = { nome: mia.nome, cognome: mia.cognome, matricola: mia.matricola };
    info.cpFatto = !!(await giaFirmatoV2(x, 'rifirme_reg', lez.id, n, '-', '', ''));
    return fuori(info, { cp: String(n) });
  }
  const info = await infoPaginaV2(x, lez, '', '');
  const mia = await miaFirmaV2(x, lez.id);
  if (mia) info.firmato = { uscita: mia.uscita, nome: mia.nome };
  return fuori(info, {});
}
/** POST / dopo lo scambio: stessa forma delle risposte di sempre ({ok} / {err}), senza Google. */
async function paginaV2(env, c, q, req, arrivo) {
  await prepara2(env.DB);
  const c2 = await confV2(env, c);
  const tess = await tesseraV2(env, c2, q.t, q.d);
  if (tess.err) return tess;
  const x = { db: env.DB, c: c2, email: tess.email, owner: String((c2.glob && c2.glob.owner) || '').toLowerCase(), origine: new URL(req.url).origin };
  let r;
  try {
    if (q.fn === 'apri') r = { ok: await apriV2(x, (q.a && typeof q.a === 'object' && !Array.isArray(q.a)) ? q.a : {}, arrivo) };
    else {
      const d = Object.assign({}, (Array.isArray(q.a) && q.a[0] && typeof q.a[0] === 'object') ? q.a[0] : {});
      const f = Object.prototype.hasOwnProperty.call(FIRMA_V2, q.fn) ? FIRMA_V2[q.fn] : null;
      if (!f) return { err: 'Funzione non disponibile.', codice: 'V2_MANCA' };
      r = { ok: await f(x, d, arrivo, Array.isArray(q.a) ? q.a.slice(0, 4) : []) };
    }
  } catch (e) {
    if (e instanceof Errore) return { err: e.message, codice: e.codice };
    throw e;
  }
  if (tess.nuova) r.nt = tess.nuova;
  return r;
}
/** «Accedi con Google» dopo lo scambio: generazione e elenchi dal database. */
async function accediFirmaV2(env, c, email, dev) {
  const c2 = await confV2(env, c);
  const mat = matricolaDaEmail(c2.stato, email);
  if (!mat) return { err: 'L\'indirizzo ' + email + ' non contiene la matricola, quindi non so chi sei: scrivi ai rappresentanti.' };
  if (!(await studenteV2(env.DB, mat))) return { err: 'La matricola ' + mat + ' non è negli elenchi di questa classe: scrivi ai rappresentanti.', codice: 'ELENCO' };
  return { ok: { t: await tesseraCrea(c2, email, dev), p: await passCreaAcc(c2, email), email: email } };
}
/* --- cf17: le altre funzioni della pagina firme su D1 (dopo lo scambio): presenze, uscita, richieste, feedback, tema, novità,
 *     matricola vecchia, calendario. Stesse regole e messaggi del foglio. --- */
const SOGLIA_FREQUENZA = 67;
const MSG_USCITA_CP = 'C\'è stato il contrappello e non risulti tra chi ha rifirmato: l\'orario di uscita non si può più cambiare. Se il contrappello è ancora aperto, inquadra il QR e rifirma: dopo potrai indicare l\'uscita.';
function nomeDaEmail(email) { const m = /^([^.@]+)/.exec(String(email || '')); return m ? m[1].split(/[_\-]+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ') : ''; }
function stessoNome(locale, s) {
  const e = lettere(locale);
  if (!e) return false;
  const nomi = parole(s.nome), cogn = lettere(s.cognome);
  const v = [nomi.join('') + cogn, cogn + nomi.join('')];
  if (nomi.length) v.push(nomi[0] + cogn, cogn + nomi[0]);
  return v.indexOf(e) !== -1;
}
async function tuttiStudentiV2(db) { return ((await db.prepare('SELECT matricola, cognome, nome, gruppo FROM studenti').all()).results || []).map(r => ({ matricola: String(r.matricola).toUpperCase(), cognome: maiuscole(r.cognome), nome: maiuscole(r.nome), gruppo: r.gruppo })); }
async function contattiV2(db, owner) {
  const r = ((await db.prepare('SELECT email, nome FROM rappresentanti').all()).results || []);
  const out = [], visti = {};
  [{ email: owner, nome: '' }].concat(r).forEach(x => {
    const e = String(x.email || '').trim().toLowerCase();
    if (!e || !DOMINIO.test(e) || visti[e]) return;
    visti[e] = 1; out.push({ nome: x.nome || nomeDaEmail(e), email: e });
  });
  return out;
}
async function trovaMatricolaNuovaV2(x, email) {
  const m = String(email || '').match(/^([^@]+?)[._](\d{4,8})@/);
  if (!m) return { vecchia: '', motivo: 'nessuna_matricola' };
  const vecchia = m[2], locale = m[1], tutti = await tuttiStudentiV2(x.db);
  const attuale = alias(x.c.stato, vecchia);
  if (attuale !== vecchia) return { vecchia: vecchia, motivo: 'gia_collegata', nuova: attuale };
  if (tutti.some(s => s.matricola === vecchia)) return { vecchia: vecchia, motivo: 'gia_in_elenco' };
  const c = tutti.filter(s => s.matricola !== vecchia && stessoNome(locale, s));
  if (c.length !== 1) return { vecchia: vecchia, motivo: c.length ? 'omonimi' : 'non_trovata' };
  return { vecchia: vecchia, motivo: 'trovata', candidato: { matricola: c[0].matricola, nome: c[0].nome, cognome: c[0].cognome, gruppo: c[0].gruppo } };
}
/** Come collegaMatricola_ del foglio: la matricola vecchia dell'email → quella nuova dell'elenco (tabella «alias»). */
async function collegaMatricolaV2(x, email, nuovaIn, fonte) {
  const db = x.db;
  const m = String(email).match(/^([^@]+?)[._](\d{4,8})@/);
  if (!m) throw new Errore('La tua email non contiene una matricola, quindi non c\'è niente da collegare. Scrivi ai rappresentanti.');
  const vecchia = m[2], locale = m[1], nuova = String(nuovaIn || '').replace(/\s+/g, '').toUpperCase();
  if (!/^\d{4,8}$/.test(nuova)) throw new Errore('Scrivi la matricola nuova: solo cifre.');
  if (nuova === vecchia) throw new Errore('È la stessa matricola della tua email: non serve collegarla.');
  const tutti = await tuttiStudentiV2(db), s = tutti.find(y => y.matricola === nuova);
  const risposta = gia => ({ ok: true, gia: gia, vecchia: vecchia, nuova: nuova, nome: s ? s.nome : '', cognome: s ? s.cognome : '', gruppo: s ? s.gruppo : gruppoMatricola(nuova) });
  const att = await db.prepare('SELECT nuova FROM alias WHERE vecchia = ?').bind(vecchia).first();
  if (att) {
    if (String(att.nuova).toUpperCase() === nuova) return risposta(true);
    throw new Errore('La tua email è già collegata alla matricola ' + att.nuova + '. Se è sbagliato, scrivi ai rappresentanti.');
  }
  if (tutti.some(y => y.matricola === vecchia)) throw new Errore('La matricola della tua email (' + vecchia + ') è già negli elenchi della classe: firma con quella, non serve collegarne un\'altra.');
  if (!s) throw new Errore('La matricola ' + nuova + ' non è negli elenchi della classe. Controlla di averla scritta bene.');
  if (!stessoNome(locale, s)) {
    await registraV2(db, email, 'Collegamento matricola rifiutato', vecchia + ' → ' + nuova + ': il nome dell\'email non corrisponde');
    throw new Errore('Il nome della tua email (' + nomeDaEmail(email) + ') non corrisponde a quello della matricola ' + nuova + ' nell\'elenco. Se è un errore, manda la richiesta ai rappresentanti.');
  }
  const omonimi = tutti.some(y => y.matricola !== nuova && stessoNome(locale, y));
  if (omonimi && fonte === 'automatico') throw new Errore('Negli elenchi ci sono più persone con il tuo nome e cognome: collega la matricola nuova con Jarvis.');
  const rapp = (await amministratoriV2(db)).concat([x.owner]);
  if (rapp.some(e => { const g = matricolaGrezza(e); return g && alias(x.c.stato, g) === nuova; })) throw new Errore('Questa matricola è di un rappresentante: il collegamento lo fanno loro a mano.');
  const altre = ((await db.prepare('SELECT email FROM registro WHERE matricola = ?').bind(nuova).all()).results || []);
  if (altre.some(r => matricolaGrezza(r.email) === nuova)) {
    await registraV2(db, email, 'Collegamento matricola rifiutato', vecchia + ' → ' + nuova + ': la matricola ha già una sua email');
    throw new Errore('La matricola ' + nuova + ' ha già firmato con un\'altra email. Scrivi ai rappresentanti.');
  }
  if (await db.prepare('SELECT 1 FROM alias WHERE nuova = ?').bind(nuova).first()) throw new Errore('La matricola ' + nuova + ' è già collegata a un\'altra email. Scrivi ai rappresentanti.');
  const ins = await db.prepare('INSERT OR IGNORE INTO alias (vecchia, nuova, nome, aggiunta_da) VALUES (?, ?, ?, ?)')
    .bind(vecchia, nuova, testoSicuro(s.nome + ' ' + s.cognome), testoSicuro((fonte === 'automatico' ? 'Automatico dal modulo' : 'Jarvis') + ' · ' + oraRoma(Date.now(), true) + ' · ' + email)).run();
  if (!ins.meta || !ins.meta.changes) return risposta(true);
  x.c.stato.alias[vecchia] = nuova; ALIAS_V2 = null;
  await registraV2(db, email, fonte === 'automatico' ? 'Matricola collegata in automatico' : 'Matricola collegata da Jarvis', vecchia + ' → ' + nuova + ' (' + s.cognome + ' ' + s.nome + ')' + (omonimi ? ' · OMONIMI: controlla' : ''));
  if (x.owner) await accoda({ DB: db }, { a: x.owner, oggetto: (fonte === 'automatico' ? 'Matricola collegata in automatico: ' : 'Matricola collegata dalla chat: ') + s.cognome + ' ' + s.nome,
    html: '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5"><p><b>' + escH(s.cognome + ' ' + s.nome) + '</b> (gruppo ' + s.gruppo.toLowerCase() + ') è entrato con <b>' + escH(email) +
      '</b> e ha collegato la matricola vecchia <b>' + vecchia + '</b> a quella nuova <b>' + nuova + '</b>.</p>' + (omonimi ? '<p style="color:#b45309"><b>Attenzione:</b> negli elenchi ci sono più persone con questo nome e cognome.</p>' : '') +
      '<p style="color:#596074">Il nome dell\'email corrispondeva all\'elenco.</p></div>' }).catch(() => {});
  return risposta(false);
}
/* ---------- presenze («Le mie presenze»), per UNA matricola: si leggono solo le sue righe ---------- */
function annoAccademico() { const o = oggiRoma(), y = +o.slice(0, 4), m = +o.slice(5, 7), i = m >= 9 ? y : y - 1; return { da: i + '-09-01', a: (i + 1) + '-08-31' }; }
async function semestreCalendarioV2(db) {
  const aa = annoAccademico(), link = await upLink(db), k = 'semcal_' + link.slice(-24) + '_' + aa.da;
  const c = await memLeggi(db, k);
  if (c) { try { return JSON.parse(c); } catch (e) {} }
  const fine = romaMs(piuGiorni(aa.a, 1), 0, 0), periodi = [];
  for (let d = aa.da; romaMs(d, 0, 0) < fine;) { const a = piuGiorni(d, 28), f = Math.min(romaMs(a, 0, 0), fine); periodi.push([romaMs(d, 0, 0), f - 1]); d = a; }
  const pezzi = await Promise.all(periodi.map(p => upImpegni(db, p[0], p[1])));
  const slot = {};
  [].concat.apply([], pezzi).filter(e => !e.x && e.i && e.f && !/esam|prova|verific|appello/i.test(e.t || '') && !/esam|appello/i.test(e.n || '')).forEach(e => {
    const i = Date.parse(e.i), f = Date.parse(e.f);
    if (!(f > i)) return;
    const d = roma(i).data, key = d + '|' + lettere(e.n) + '|' + (e.g || ''), s = slot[key];
    if (s && i <= s.f + 30 * 60000 && f >= s.i - 30 * 60000) { s.i = Math.min(s.i, i); s.f = Math.max(s.f, f); s.dur += f - i; }
    else if (s) slot[key + '|' + i] = { k: key + '|' + i, d: d, m: e.n, g: e.g || '', i: i, f: f, dur: f - i };
    else slot[key] = { k: key, d: d, m: e.n, g: e.g || '', i: i, f: f, dur: f - i };
  });
  const lista = Object.keys(slot).map(y => slot[y]).sort((a, b) => a.i - b.i);
  await memScrivi(db, k, JSON.stringify(lista), 21600);
  return lista;
}
function somiglianza(a, b) {
  const x = lettere(a), y = lettere(b);
  if (!x || !y) return 0;
  if (x === y) return 3;
  if (x.length >= 4 && y.length >= 4 && (x.indexOf(y) !== -1 || y.indexOf(x) !== -1)) return 2;
  const pa = parole(a).filter(w => w.length >= 4), pb = parole(b).filter(w => w.length >= 4);
  if (!pa.length || !pb.length) return 0;
  const comuni = pa.filter(w => pb.some(z => z === w || (w.length >= 6 && z.indexOf(w.slice(0, 6)) === 0))).length;
  return comuni / Math.min(pa.length, pb.length) >= 0.5 ? 1 : 0;
}
function slotDiLezione(lez, perGiorno) {
  const c = (perGiorno[lez.data] || []).filter(s => lez.gruppo === 'Entrambi' || !s.g || s.g === 'Entrambi' || s.g === lez.gruppo)
    .map(s => ({ s: s, v: somiglianza(lez.nome, s.m) })).filter(y => y.v > 0);
  if (!c.length) return [];
  const max = Math.max.apply(null, c.map(y => y.v));
  let best = c.filter(y => y.v === max).map(y => y.s);
  if (lez.gruppo !== 'Entrambi' && best.length > 1 && lez.creata) { best.sort((a, b) => Math.abs(a.i - lez.creata) - Math.abs(b.i - lez.creata)); best = [best[0]]; }
  return best;
}
/** Le lezioni (vive + archivio) con la presenza DI QUESTA matricola: undefined = non c'è, '' = presente, 'HH:mm' = uscita. */
async function foglMatricolaV2(db, m) {
  const [lez, mie, rif, arc, cpR] = await Promise.all([
    lezioniV2(db),
    db.prepare('SELECT lez, uscita FROM registro WHERE matricola = ?').bind(m).all(),
    db.prepare('SELECT DISTINCT lez FROM rifirme_reg WHERE matricola = ?').bind(m).all(),
    db.prepare("SELECT lez, nome, data, gruppo, json_type(presenze, '$.\"' || ? || '\"') AS t, json_extract(presenze, '$.\"' || ? || '\"') AS u FROM archivio").bind(m, m).all(),
    db.prepare("SELECT k, v FROM proprieta WHERE k LIKE 'CP\\_%' ESCAPE '\\'").all()
  ]);
  const firme = {}, rf = {}, cp = {};
  (mie.results || []).forEach(r => { firme[r.lez] = r.uscita || ''; });
  (rif.results || []).forEach(r => { rf[r.lez] = 1; });
  (cpR.results || []).forEach(r => { try { cp[r.k.slice(3)] = JSON.parse(r.v); } catch (e) {} });
  const fogli = [], visti = {};
  lez.forEach(l => {
    visti[l.id] = 1;
    let p = firme[l.id];
    const c = (cp[l.id] || [])[0];
    if (p !== undefined && c && (c.fine || Date.now() - c.inizio >= CP_DURATA_MAX_MS + 3 * 60000)) {   // contrappello finito: conta chi ha rifirmato o era già uscito
      const ini = minuti(roma(c.inizio).ora);
      if (!rf[l.id] && !(p && minuti(p) <= ini + margineCp(c))) p = undefined;
    }
    fogli.push({ lez: l, p: p, viva: true, cpInCorso: !!(c && !c.fine && Date.now() - c.inizio < CP_DURATA_MAX_MS + 3 * 60000) });
  });
  (arc.results || []).forEach(r => { if (!visti[r.lez]) fogli.push({ lez: { id: r.lez, nome: r.nome, data: r.data, gruppo: gruppoV2(r.gruppo), creata: 0 }, p: r.t ? String(r.u == null ? '' : r.u) : undefined, viva: false }); });
  return fogli;
}
function calcolaPresenzeV2(gruppo, slots, fogli, ora) {
  const perGiorno = {}; slots.forEach(s => { (perGiorno[s.d] = perGiorno[s.d] || []).push(s); });
  const cop = {}, aperti = {}, extra = [], oggi = oggiRoma();
  fogli.forEach(f => {
    const gruppi = f.lez.gruppo === 'Entrambi' ? ['Pari', 'Dispari'] : [f.lez.gruppo];
    if (gruppi.indexOf(gruppo) === -1) return;
    const sl = slotDiLezione(f.lez, perGiorno);
    if (!sl.length) { if (f.viva) extra.push(f); return; }
    const inCorso = f.viva && f.lez.data >= oggi && (f.lez.aperta || f.cpInCorso);
    sl.forEach(s => {
      const k = s.k;
      if (inCorso) aperti[k] = 1;
      const c = cop[k] = cop[k] || { c: true };
      if (f.p !== undefined && (!('u' in c) || (c.u && (!f.p || minuti(f.p) > minuti(c.u))))) c.u = f.p;   // più fogli: vale la firma migliore
    });
  });
  const mat = {};
  slots.filter(s => !s.g || s.g === 'Entrambi' || s.g === gruppo).forEach(s => {
    const k = lettere(s.m);
    const y = mat[k] = mat[k] || { materia: s.m, tot: 0, svolte: 0, valide: 0, assenze: 0, uscitePrima: 0, minutiUscite: 0, lezioni: 0 };
    y.tot += s.dur; y.lezioni++;
    const c = cop[s.k], firmato = !!c && ('u' in c);
    if (s.f > ora && !firmato) return;
    if (c && !firmato && aperti[s.k]) return;
    y.svolte += s.dur;
    if (!c) { y.valide += s.dur; return; }
    if (!firmato) { y.assenze++; return; }
    const u = c.u;
    if (!u) { y.valide += s.dur; return; }
    const fineMin = minuti(roma(s.f).ora), inizioMin = minuti(roma(s.i).ora), uMin = minuti(u);
    const persi = uMin >= fineMin ? 0 : Math.min(s.dur / 60000, fineMin - Math.max(uMin, inizioMin));
    y.valide += Math.max(0, s.dur - persi * 60000);
    if (persi > 0) { y.uscitePrima++; y.minutiUscite += persi; }
  });
  const h = ms => Math.round(ms / 360000) / 10, sogl = SOGLIA_FREQUENZA / 100;
  const materie = Object.keys(mat).map(k => {
    const y = mat[k], perdibili = y.tot * (1 - sogl) - (y.svolte - y.valide), restanti = y.tot - y.svolte;
    return { materia: y.materia, oreTotali: h(y.tot), oreSvolte: h(y.svolte), oreValide: h(y.valide), lezioni: y.lezioni, assenze: y.assenze, uscitePrima: y.uscitePrima,
      minutiUscite: Math.round(y.minutiUscite), perc: y.tot ? Math.round(y.valide / y.tot * 1000) / 10 : 0, percSvolte: y.svolte ? Math.round(y.valide / y.svolte * 1000) / 10 : 100,
      soglia: SOGLIA_FREQUENZA, raggiunta: y.tot > 0 && y.valide >= y.tot * sogl - 1000, margine: h(Math.max(0, perdibili)), sotto: perdibili < -1000, oreRestanti: h(restanti),
      massimo: y.tot ? Math.floor((y.valide + restanti) / y.tot * 1000) / 10 : 0, lezioneMedia: y.lezioni ? h(y.tot / y.lezioni) : 0 };
  }).sort((a, b) => a.materia.localeCompare(b.materia, 'it')).filter(y => y.oreSvolte > 0);
  // lezioni fuori calendario: percentuale sulle lezioni
  const fm = {};
  extra.filter(f => f.lez.data <= oggi || f.lez.aperta).forEach(f => {
    const firmato = f.p !== undefined, chiusa = f.lez.data < oggi || (!f.lez.aperta && !f.cpInCorso);
    const k = lettere(f.lez.nome) || f.lez.id;
    const o = fm[k] = fm[k] || { materia: f.lez.nome, lezioni: 0, presenze: 0, assenze: 0, uscitePrima: 0, inCorso: 0 };
    if (!chiusa && !firmato) { o.inCorso++; return; }
    o.lezioni++;
    if (firmato) { o.presenze++; if (f.p) o.uscitePrima++; } else o.assenze++;
  });
  return materie.concat(Object.keys(fm).map(k => { const o = fm[k]; return { materia: o.materia, fuoriCalendario: true, lezioni: o.lezioni, presenzeLezioni: o.presenze, assenze: o.assenze,
    uscitePrima: o.uscitePrima, inCorso: o.inCorso, minutiUscite: 0, oreTotali: 0, oreSvolte: o.lezioni, oreValide: 0, perc: o.lezioni ? Math.round(o.presenze / o.lezioni * 1000) / 10 : 0 }; })
    .sort((a, b) => a.materia.localeCompare(b.materia, 'it')));
}
Object.assign(FIRMA_V2, {
  async statoFirma(x, d) {
    await limitaV2(x.db, 'stato', x.email, 30, 600);
    const lez = await trovaLezioneV2(x.db, d.l), f = await miaFirmaV2(x, lez.id);
    return { email: x.email, firmato: !!f, uscita: f ? f.uscita : '', nome: f ? f.nome : '', oggi: oggiRoma() === lez.data, ora: roma(Date.now()).ora };
  },
  async modificaUscita(x, d) {
    const db = x.db;
    await limitaV2(db, 'uscita', x.email, 10, 600);
    const lez = await trovaLezioneV2(db, d.l);
    if (oggiRoma() !== lez.data) throw new Errore('L\'orario di uscita si può cambiare solo il giorno della lezione. Per correzioni scrivi ai rappresentanti.');
    const st = x.c.stato, ce = emailCanonica(st, x.email), mt = matricolaDaEmail(st, x.email);
    const f = ((await db.prepare('SELECT id, email, matricola, uscita, nome, cognome FROM registro WHERE lez = ?').bind(lez.id).all()).results || [])
      .find(y => (y.email && emailCanonica(st, y.email) === ce) || (mt && String(y.matricola).toUpperCase() === mt));
    if (!f) throw new Errore('Non risulti ancora firmato per questa lezione: firma dalla pagina e indica lì l\'orario di uscita.');
    if ((await cpListaV2(db, lez.id)).length) {
      const mMia = String(f.matricola).toUpperCase();
      const rif = ((await db.prepare('SELECT email, matricola FROM rifirme_reg WHERE lez = ?').bind(lez.id).all()).results || []).some(y => String(y.matricola).toUpperCase() === mMia || (y.email && emailCanonica(st, y.email) === ce));
      if (!rif) { await registraV2(db, x.email, 'Uscita bloccata: contrappello partito', lez.nome + ' · ' + x.email + ' ha provato a cambiare l\'orario di uscita dopo l\'inizio del contrappello'); throw new Errore(MSG_USCITA_CP); }
    }
    const uscita = uscitaStudente(lez, d.uscita);
    if (f.uscita && minuti(f.uscita) < minuti(roma(Date.now()).ora)) await registraV2(db, x.email, 'Uscita corretta', maiuscole(f.cognome) + ' ' + maiuscole(f.nome) + ': da ' + f.uscita + ' a ' + (uscita || 'nessuna'));
    await db.prepare('UPDATE registro SET uscita = ? WHERE id = ?').bind(uscita, f.id).run();
    return { uscita: uscita, nome: maiuscole(f.nome), mail: false };
  },
  async mandaConferma() { return { mail: false }; },   // dal 30/11 niente email di conferma
  async contattiAssistenza(x) {
    await limitaV2(x.db, 'contatti', x.email, 30, 600);
    return { contatto: x.owner, contatti: await contattiV2(x.db, x.owner), whatsapp: await propV2(x.db, 'WHATSAPP') };
  },
  async salvaTema(x, d, arrivo, args) {
    await limitaV2(x.db, 'tema', x.email, 40, 600);
    const t = args[0], pulito = {};
    if (t && typeof t === 'object') ['j', 'r', 's', 'b', 'p'].forEach(k => { const v = String(t[k] || '').toLowerCase(); if (/^#[0-9a-f]{6}$/.test(v)) pulito[k] = v; });
    if (t && typeof t === 'object' && /^[1-9]$/.test(String(t.ps || ''))) pulito.ps = String(t.ps);
    const k = 'TEMA_' + (await hashB64('MD5', emailCanonica(x.c.stato, x.email), 16));
    await propSalvaV2(x.db, k, Object.keys(pulito).length ? JSON.stringify(pulito) : null);
    return Object.keys(pulito).length ? pulito : null;
  },
  async segnaNovitaViste(x, d, arrivo, args) {
    await limitaV2(x.db, 'novita', x.email, 20, 3600);
    if (args[0] === 'admin') return false;   // l'area riservata usa la sua
    const ultima = ((x.c.glob || {}).novita || {}).ultima;
    if (!ultima) return false;
    await propSalvaV2(x.db, 'NV_f_' + (await hashB64('SHA-256', emailCanonica(x.c.stato, x.email), 16)), ultima);
    return true;
  },
  async segnalaIncognito(x, d) {
    await limitaV2(x.db, 'incognito', x.email, 5, 600);
    let lez = null; try { lez = await trovaLezioneV2(x.db, d.l); } catch (e) {}
    await registraV2(x.db, x.email, 'Pagina aperta in incognito', (lez ? lez.nome : 'lezione sconosciuta') + ' · ' + x.email + ' (firma bloccata)');
    return true;
  },
  async calendarioSettimana(x, d, arrivo, args) {
    await limitaV2(x.db, 'cal', x.email, 60, 600);
    return calSettimanaV2(x.db, args[0]);
  },
  async cercaMatricolaNuova(x) {
    await limitaV2(x.db, 'cercamat', x.email, 20, 3600);
    const r = await trovaMatricolaNuovaV2(x, x.email);
    return { vecchia: r.vecchia, motivo: r.motivo, nuova: r.nuova || '', candidato: r.candidato || null };
  },
  async associaMatricola(x, d) {
    await limitaV2(x.db, 'associa', x.email, 6, 3600);
    return collegaMatricolaV2(x, x.email, d.nuova, 'Jarvis');
  },
  async presenzeMie(x) {
    const db = x.db;
    await limitaV2(db, 'presenze', x.email, 30, 600);
    const m = matricolaDaEmail(x.c.stato, x.email), s = m ? await studenteV2(db, m) : null;
    if (!s) return { ok: false, motivo: 'La tua matricola non è negli elenchi della classe: se hai cambiato matricola, collegala con Jarvis.' };
    let slots;
    try { slots = await semestreCalendarioV2(db); } catch (e) { return { ok: false, motivo: 'Il calendario ufficiale non risponde in questo momento: riprova tra poco.' }; }
    const aa = annoAccademico(), ora = Date.now();
    return { ok: true, materie: calcolaPresenzeV2(s.gruppo, slots, await foglMatricolaV2(db, s.matricola), ora), gruppo: s.gruppo, da: aa.da, a: aa.a, aggiornato: ora };
  },
  async inviaFeedback(x, d) {
    const db = x.db;
    await limitaV2(db, 'feedback_ora', x.email, 6, 3600);
    await limitaV2(db, 'feedback_tutti', 'tutti', 80, 3600);
    const tipo = ['Feedback', 'Segnalazione', 'Idea'].indexOf(d.tipo) !== -1 ? d.tipo : 'Feedback';
    const messaggio = String(d.messaggio || '').trim().slice(0, 1000);
    const voto = [1, 2, 3, 4, 5].indexOf(Number(d.voto)) !== -1 ? Number(d.voto) : 0;
    if (messaggio.length < 3 && !voto) throw new Errore('Scrivi il messaggio oppure dai le stelle.');
    const email = d.conEmail !== false ? x.email : '';
    const min = Math.floor(Date.now() / 60000);
    if (+(await memLeggi(db, 'fb_m_' + min) || 0) >= 10) throw new Errore('Arrivano tanti messaggi in questo momento: riprova tra un minuto.');
    if (await memLeggi(db, 'fb_u_' + x.email)) throw new Errore('Hai appena mandato un messaggio: aspetta un minuto prima di mandarne un altro.');
    await db.prepare("INSERT INTO memoria (k, v, scade) VALUES (?, '1', ?) ON CONFLICT(k) DO UPDATE SET v = CAST(v AS INTEGER) + 1").bind('fb_m_' + min, Date.now() + 120000).run();
    await memScrivi(db, 'fb_u_' + x.email, '1', 60);
    let lezione = '', idLez = '';
    try { const l = await trovaLezioneV2(db, d.l); idLez = l.id; lezione = l.nome + ' del ' + dataIt(l.data) + ' (' + nomeGruppo(l.gruppo) + ')'; } catch (e) {}
    await db.prepare("INSERT INTO feedback (id, lez, inviato, tipo, messaggio, email, lezione, stato, voto) VALUES (?, ?, ?, ?, ?, ?, ?, 'Nuovo', ?)")
      .bind(nuovoIdV2(), idLez, Date.now(), tipo, testoSicuro(messaggio), testoSicuro(email), testoSicuro(lezione), voto ? String(voto) : '').run();
    if (x.owner && !(await memLeggi(db, 'fb_notif'))) {
      await memScrivi(db, 'fb_notif', '1', 600);
      await accoda({ DB: db }, { a: x.owner, oggetto: 'Nuovo messaggio nel foglio firme: ' + tipo.toLowerCase() + (voto ? ' (' + voto + '/5)' : ''),
        html: '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5"><p><b>' + escH(tipo) + '</b>' + (voto ? ' · ' + '✿'.repeat(voto) + ' ' + voto + '/5' : '') + (lezione ? ' · ' + escH(lezione) : '') +
          '</p><p>' + (messaggio ? escH(messaggio).replace(/\n/g, '<br>') : '<i>(solo valutazione)</i>') + '</p><p><a href="' + x.origine + '/riservata/?f=' + ID_FOGLIO + '">Apri l\'area riservata</a> → Feedback e segnalazioni.</p></div>' }).catch(() => {});
    }
    return { ok: true };
  },
  async inviaRichiesta(x, d) {
    const db = x.db, idem = idemV2(d.idem);
    if (idem && await memLeggi(db, 'rqi_' + idem)) return { ok: true };   // stessa richiesta rimandata: già salvata
    await limitaV2(db, 'richiesta', x.email, 4, 3600);
    await limitaV2(db, 'richiesta_tutti', 'tutti', 60, 3600);
    const lez = await trovaLezioneV2(db, d.l);
    const nome = maiuscole(d.nome), cognome = maiuscole(d.cognome), nomeOk = /^\p{L}[\p{L}'’ .\-]{0,59}$/u;
    if (!nomeOk.test(nome) || !nomeOk.test(cognome)) throw new Errore('Controlla nome e cognome: solo lettere, spazi e apostrofi.');
    const st = x.c.stato, matricola = alias(st, d.matricola);
    if (!/^[A-Z0-9]{3,20}$/.test(matricola)) throw new Errore('Matricola non valida: solo cifre e lettere.');
    const mAcc = matricolaDaEmail(st, x.email);
    if (mAcc && mAcc !== matricola && await studenteV2(db, mAcc)) {
      await registraV2(db, x.email, 'Richiesta per conto di altri', 'account ' + mAcc + ' ha provato a chiedere la firma per la matricola ' + matricola);
      throw new Errore('Puoi mandare la richiesta solo per te: con il tuo account la matricola è ' + mAcc + '.');
    }
    const firma = String(d.firma || '');
    if (!/^data:image\/png;base64,[A-Za-z0-9+\/=]+$/.test(firma)) throw new Errore('Manca la firma: disegnala nel riquadro.');
    if (firma.length > MAX_FIRMA) throw new Errore('Firma troppo grande: cancella e rifalla più piccola.');
    const motivo = String(d.motivo || '').trim().replace(/\s+/g, ' ').slice(0, 300);
    const cpN = /^[12]$/.test(String(d.cp || '')) ? String(d.cp) : '';
    const uscita = cpN ? '' : uscitaStudente(lez, d.uscita);
    if (await memLeggi(db, 'rq_' + lez.id + '_' + matricola)) throw new Errore('Hai appena inviato una richiesta: aspetta un paio di minuti.');
    if (!cpN && await db.prepare('SELECT 1 FROM registro WHERE lez = ? AND matricola = ?').bind(lez.id, matricola).first()) throw new Errore('Risulti già firmato per questa lezione: controlla la mail di conferma.');
    if (cpN && await db.prepare('SELECT 1 FROM rifirme_reg WHERE lez = ? AND n = ? AND matricola = ?').bind(lez.id, +cpN, matricola).first()) throw new Errore('Risulti già nel contrappello: non serve la richiesta.');
    const att = ((await db.prepare("SELECT matricola, controllo FROM richieste WHERE lez = ? AND stato = 'In attesa'").bind(lez.id).all()).results || []);
    if (att.some(r => String(r.matricola).toUpperCase() === matricola && (cpN ? /CONTRAPPELLO/.test(r.controllo) : !/CONTRAPPELLO/.test(r.controllo))))
      throw new Errore(cpN ? 'Hai già una richiesta di contrappello in attesa per questa lezione.' : 'Hai già una richiesta in attesa per questa lezione: i rappresentanti la vedranno a breve.');
    if (att.length >= 60) throw new Errore('Troppe richieste in attesa per questa lezione: scrivi direttamente ai rappresentanti.');
    let controllo = 'In elenco';
    try { await controllaStudenteV2(x, '', nome, cognome, matricola, lez.gruppo); }
    catch (e) {
      const t = String(e.message);
      controllo = /non è nell'elenco/.test(t) ? 'Matricola non in elenco' : /è del gruppo/.test(t) ? 'Matricola dell\'altro gruppo' : /vuoto/.test(t) ? 'Elenco del gruppo vuoto' : 'Nome diverso dall\'elenco';
    }
    if (mAcc && mAcc !== matricola) controllo += ' · email con la matricola vecchia (forse cambio di corso)';
    if (!mAcc) controllo += ' · ACCOUNT SENZA MATRICOLA: controlla chi è prima di approvare';
    if (cpN) controllo = 'CONTRAPPELLO ' + cpN + ' · ' + controllo;
    await db.prepare("INSERT INTO richieste (id, lez, inviata, email, cognome, nome, matricola, motivo, firma, stato, controllo, uscita) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'In attesa', ?, ?)")
      .bind(nuovoIdV2(), lez.id, Date.now(), testoSicuro(x.email), testoSicuro(cognome), testoSicuro(nome), testoSicuro(matricola), testoSicuro(motivo), firma, controllo, uscita).run();
    await memScrivi(db, 'rq_' + lez.id + '_' + matricola, '1', 120);
    if (idem) await memScrivi(db, 'rqi_' + idem, '1', 21600);
    if (x.owner && !(await memLeggi(db, 'notif_' + lez.id))) {
      await memScrivi(db, 'notif_' + lez.id, '1', 300);
      await accoda({ DB: db }, { a: x.owner, oggetto: 'Nuova richiesta di firma: ' + lez.nome + ' del ' + dataIt(lez.data),
        html: '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5"><p><b>' + escH(cognome + ' ' + nome) + '</b> (' + escH(matricola) + ') chiede di essere aggiunto a ' + escH(lez.nome) + ' del ' + dataIt(lez.data) + '.</p>' +
          (motivo ? '<p style="color:#596074">Motivo: ' + escH(motivo) + '</p>' : '') + '<p><a href="' + x.origine + '/riservata/?f=' + ID_FOGLIO + '">Apri l\'area riservata</a> per approvarla o rifiutarla.</p></div>' }).catch(() => {});
    }
    return { ok: true };
  }
});
/* =====================================================================================================================
 *  cf18 — I LAVORI AUTOMATICI (cron di Cloudflare, ogni 5 minuti). Agiscono SOLO dopo lo scambio (conf v2 = '1');
 *  prima li fa il foglio (puliziaAuto_, controllaLezioniAnnullate_). Stesse regole del foglio:
 *  - lezioni del calendario annullate (o sparite) nel calendario ufficiale di oggi → eliminate da sole, solo se lo si vede
 *    in DUE controlli di fila e il calendario di oggi risponde e ha lezioni;
 *  - una volta al giorno: registro di sicurezza oltre 7 giorni; lezioni oltre 30 giorni (e tutte quelle dell'anno
 *    accademico passato) → presenze effettive nell'archivio, PRIMA, e poi via firme, richieste, rifirme e lezione;
 *    archivio degli anni passati: restano solo gli studenti ancora negli elenchi (elenchi vuoti = non si tocca niente);
 *    memoria scaduta.
 * ===================================================================================================================== */
const SICUREZZA_GIORNI = 7, PULIZIA_MAX = 30;   // 30 lezioni per giro: D1 accetta al massimo 100 parametri per query
async function annullateV2(db) {
  const oggi = oggiRoma();
  const mie = ((await db.prepare("SELECT * FROM lezioni WHERE data = ? AND cal IS NOT NULL AND cal <> ''").bind(oggi).all()).results || []).map(lezDaRiga);
  if (!mie.length) return 'nessuna lezione del calendario oggi';
  let ev = null;
  try { ev = await upImpegni(db, romaMs(oggi, 0, 0), romaMs(piuGiorni(oggi, 1), 0, 0) - 1); } catch (e) { return 'calendario non raggiungibile'; }
  const diOggi = (ev || []).filter(e => e.i && roma(Date.parse(e.i)).data === oggi);
  if (!diOggi.length) return 'calendario senza lezioni oggi: non tocco niente';
  const compat = (g, e) => !g || g === 'Entrambi' || !e.g || e.g === 'Entrambi' || e.g === g;
  const fatte = [];
  for (const l of mie) {
    const uguali = diOggi.filter(e => (stessaLezione(l.cal, e.n) || stessaLezione(l.nome, e.n)) && compat(l.gruppo, e));
    const motivo = !uguali.length ? 'sparita dal calendario' : uguali.every(e => e.x) ? 'annullata nel calendario' : '';
    const k = 'annul_' + l.id;
    if (!motivo) { await db.prepare('DELETE FROM memoria WHERE k = ?').bind(k).run(); continue; }
    if (!(await memLeggi(db, k))) { await memScrivi(db, k, String(Date.now()), 3600); continue; }   // prima volta: si aspetta il controllo dopo
    try {
      const r = await eliminaLezioneV2(db, l.id, true, 'sistema');
      await db.prepare('DELETE FROM memoria WHERE k = ?').bind(k).run();
      await registraV2(db, 'sistema', 'Lezione annullata dal calendario', '«' + l.nome + '» del ' + l.data + ': ' + motivo + ', eliminata da sola con ' + r.firmeEliminate + (r.firmeEliminate === 1 ? ' firma' : ' firme'));
      fatte.push(l.nome);
    } catch (e) { console.log('annullata ' + l.id + ': ' + (e && e.message)); }
  }
  if (fatte.length) {   // le percentuali si ricalcolano subito: via le copie del calendario
    const aa = annoAccademico(), link = await upLink(db);
    await memTogli(db, ['semcal_' + link.slice(-24) + '_' + aa.da, 'up_sett_' + luned(oggi).replace(/-/g, '')]);
  }
  return fatte.length ? 'eliminate: ' + fatte.join(', ') : 'nessuna annullata';
}
/** Presenze che contano (come presenzeEffettive_): con il contrappello finito, solo chi ha rifirmato o era già uscito. */
function presenzeEffettiveV2(pres, cpLista, rifirmati) {
  const c = (cpLista || [])[0];
  if (!c) return pres;
  if (!c.fine && Date.now() - c.inizio < CP_DURATA_MAX_MS + 3 * 60000) return pres;
  const ini = minuti(roma(c.inizio).ora), out = {};
  Object.keys(pres).forEach(m => { const u = pres[m]; if (rifirmati[m] || (u && minuti(u) <= ini + margineCp(c))) out[m] = u; });
  return out;
}
async function pulisciLezioniVecchieV2(db) {
  const limite = Date.now() - LEZIONE_DURATA_GIORNI * 86400000, inizioAnno = annoAccademico().da;
  const vecchie = ((await db.prepare('SELECT * FROM lezioni WHERE data < ? OR creata < ? ORDER BY creata LIMIT ?').bind(inizioAnno, limite, PULIZIA_MAX).all()).results || []).map(lezDaRiga);
  if (vecchie.length) {
    const ids = vecchie.map(l => l.id), segni = ids.map(() => '?').join(',');
    const [fR, rR, cR] = await Promise.all([
      db.prepare('SELECT lez, matricola, uscita FROM registro WHERE lez IN (' + segni + ')').bind(...ids).all(),
      db.prepare('SELECT DISTINCT lez, matricola FROM rifirme_reg WHERE lez IN (' + segni + ')').bind(...ids).all(),
      db.prepare('SELECT k, v FROM proprieta WHERE k IN (' + ids.map(() => '?').join(',') + ')').bind(...ids.map(i => 'CP_' + i)).all()
    ]);
    const pres = {}, rif = {}, cp = {};
    (fR.results || []).forEach(r => { (pres[r.lez] = pres[r.lez] || {})[String(r.matricola).toUpperCase()] = r.uscita || ''; });
    (rR.results || []).forEach(r => { (rif[r.lez] = rif[r.lez] || {})[String(r.matricola).toUpperCase()] = 1; });
    (cR.results || []).forEach(r => { try { cp[r.k.slice(3)] = JSON.parse(r.v); } catch (e) {} });
    const quando = Date.now();
    // 1) PRIMA l'archivio (se non riesce, non si cancella niente: il batch è tutto o niente)
    const st = vecchie.map(l => db.prepare('INSERT OR IGNORE INTO archivio (lez, nome, data, gruppo, presenze, archiviata) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(l.id, testoSicuro(l.nome), l.data, l.gruppo, JSON.stringify(presenzeEffettiveV2(pres[l.id] || {}, cp[l.id], rif[l.id] || {})), quando));
    // 2) poi firme, richieste, rifirme, proprietà della lezione e lezione
    ['registro', 'richieste', 'rifirme_reg', 'contrappelli'].forEach(t => st.push(db.prepare('DELETE FROM ' + t + ' WHERE lez IN (' + segni + ')').bind(...ids)));
    const kp = [].concat.apply([], ids.map(i => ['CP_' + i, 'LEZCAL_' + i, 'PROFFISSO_' + i]));
    st.push(db.prepare('DELETE FROM proprieta WHERE k IN (' + kp.map(() => '?').join(',') + ')').bind(...kp));
    st.push(db.prepare('DELETE FROM lezioni WHERE id IN (' + segni + ')').bind(...ids));
    await db.batch(st);
    await registraV2(db, 'sistema', 'Pulizia automatica', vecchie.length + ' lezioni più vecchie di ' + LEZIONE_DURATA_GIORNI + ' giorni archiviate e cancellate');
  }
  // 3) archivio degli anni accademici passati: restano solo le presenze di chi è ancora negli elenchi
  const vecchio = ((await db.prepare('SELECT lez, presenze FROM archivio WHERE data < ?').bind(inizioAnno).all()).results || []);
  let tolte = 0;
  if (vecchio.length) {
    const el = {};
    ((await db.prepare('SELECT matricola FROM studenti').all()).results || []).forEach(r => { el[String(r.matricola).toUpperCase()] = 1; });
    if (Object.keys(el).length) {
      const st = [];
      vecchio.forEach(r => {
        let p = {}; try { p = JSON.parse(r.presenze || '{}') || {}; } catch (e) {}
        const tieni = {}, chi = Object.keys(p);
        chi.forEach(m => { if (el[String(m).toUpperCase()]) tieni[m] = p[m]; });
        const n = Object.keys(tieni).length;
        if (!n) { st.push(db.prepare('DELETE FROM archivio WHERE lez = ?').bind(r.lez)); tolte++; }
        else if (n !== chi.length) st.push(db.prepare('UPDATE archivio SET presenze = ? WHERE lez = ?').bind(JSON.stringify(tieni), r.lez));
      });
      if (st.length) await db.batch(st);
    }
  }
  return { cancellate: vecchie.length, archivioTolte: tolte, ancora: vecchie.length === PULIZIA_MAX };
}
async function puliziaGiornoV2(db) {
  const oggi = oggiRoma();
  if ((await propV2(db, 'PULIZIA_GIORNO')) === oggi) return null;
  await db.batch([
    db.prepare('DELETE FROM sicurezza WHERE quando < ?').bind(Date.now() - SICUREZZA_GIORNI * 86400000),
    db.prepare('DELETE FROM memoria WHERE scade < ?').bind(Date.now())
  ]);
  const r = await pulisciLezioniVecchieV2(db);
  if (!r.ancora) await propSalvaV2(db, 'PULIZIA_GIORNO', oggi);   // tante lezioni insieme: si continua al giro dopo
  return r;
}
async function giroAutomatico(env) {
  await prepara(env.DB); await prepara2(env.DB);
  if (!(await modoV2(env.DB))) return 'prima dello scambio: lo fa il foglio';
  const esito = {};
  try { esito.annullate = await annullateV2(env.DB); } catch (e) { esito.annullate = 'errore: ' + (e && e.message); }
  try { esito.pulizia = await puliziaGiornoV2(env.DB); } catch (e) { esito.pulizia = 'errore: ' + (e && e.message); }
  return esito;
}
async function mioGruppoV2(db, c, email) {
  const m = matricolaDaEmail(c.stato || {}, email);
  if (!m) return '';
  const r = await db.prepare('SELECT gruppo FROM studenti WHERE matricola = ?').bind(m).first();
  return r ? r.gruppo : gruppoMatricola(m);
}
async function profPerCorsoV2(db, nome) {
  const k = lettere(nome);
  const r = await db.prepare("SELECT nome, prof FROM lezioni WHERE prof <> '' ORDER BY creata DESC LIMIT 400").all();
  const l = (r.results || []).find(x => lettere(x.nome) === k && /^[a-z.\-]+@unifg\.it$/i.test(x.prof));
  return l ? l.prof : '';
}
/** forzata = true: la toglie il sistema (calendario annullato), senza il blocco «lezione del calendario». */
async function eliminaLezioneV2(db, id, forzata, chi) {
  const lez = await trovaLezioneV2(db, id);
  const n = (await db.prepare('SELECT COUNT(*) AS n FROM registro WHERE lez = ?').bind(lez.id).first()).n;
  if (!forzata && lez.cal) {
    const appena = lez.creata && Date.now() - lez.creata < ANNULLA_CAL_MIN * 60000;
    const ric = (await db.prepare('SELECT COUNT(*) AS n FROM richieste WHERE lez = ?').bind(lez.id).first()).n;
    const vuota = !n && !ric && !(await cpListaV2(db, lez.id)).length;
    if (!(appena && vuota)) {
      await registraV2(db, chi, 'Eliminazione rifiutata', 'lezione del calendario: ' + lez.nome);
      throw new Errore('«' + lez.nome + '» è una lezione del calendario: non si può eliminare. Si cancella da sola dopo ' + LEZIONE_DURATA_GIORNI + ' giorni (le presenze restano nell\'archivio).');
    }
  }
  await db.batch([
    db.prepare('DELETE FROM registro WHERE lez = ?').bind(lez.id),
    db.prepare('DELETE FROM richieste WHERE lez = ?').bind(lez.id),
    db.prepare('DELETE FROM rifirme_reg WHERE lez = ?').bind(lez.id),
    db.prepare('DELETE FROM contrappelli WHERE lez = ?').bind(lez.id),
    db.prepare('DELETE FROM proprieta WHERE k IN (?, ?, ?)').bind('PROFFISSO_' + lez.id, 'LEZCAL_' + lez.id, 'CP_' + lez.id),
    db.prepare('DELETE FROM lezioni WHERE id = ?').bind(lez.id)
  ]);
  return { firmeEliminate: n, nome: lez.nome, data: lez.data };
}

/** POST /v2: {fn, a, p} dalle pagine dell'area riservata. */
async function areaV2(req, env) {
  let q = null;
  try { q = JSON.parse(await req.text()); } catch (e) {}
  if (!q || typeof q !== 'object' || typeof q.fn !== 'string') return { err: 'Richiesta non valida.' };
  await prepara(env.DB); await prepara2(env.DB);
  const c = await conf(env.DB, true);
  if (!c.segreto || !c.stato) return { err: 'Il sito si sta aggiornando: riprova tra un minuto.' };
  const email = await passAccEmail(c, q.p);
  if (!email) return { err: 'Accesso scaduto: rientra con il tuo account UNIFG.', codice: 'ACCESSO_SCADUTO' };
  const owner = String((c.glob && c.glob.owner) || '').toLowerCase();
  const modo = await env.DB.prepare("SELECT v FROM conf WHERE k = 'v2'").first();
  const tutti = !!(modo && modo.v === '1');
  if (!tutti && email !== owner) return { err: 'Questa parte nuova per ora è aperta solo al proprietario.', codice: 'V2_OMBRA' };
  const admin = email === owner || (await amministratoriV2(env.DB)).indexOf(email) !== -1;
  const fp = Object.prototype.hasOwnProperty.call(PROF_V2, q.fn) ? PROF_V2[q.fn] : null;   // cf15: area professore (il controllo è dentro: professore della lezione)
  if (fp) {
    const xp = { db: env.DB, c: c, email: email, owner: owner, admin: admin, origine: new URL(req.url).origin };
    try { return { ok: await fp.apply(null, [xp].concat(Array.isArray(q.a) ? q.a.slice(0, 8) : [])) }; }
    catch (e) { if (e instanceof Errore) return { err: e.message, codice: e.codice }; throw e; }
  }
  if (!admin) { await registraV2(env.DB, email, 'Accesso negato', 'area riservata (Cloudflare): ' + String(q.fn).slice(0, 40)); return { err: 'Area riservata: il tuo account non ha l\'accesso.', codice: 'NON_ADMIN' }; }
  const f = Object.prototype.hasOwnProperty.call(AREA_V2, q.fn) ? AREA_V2[q.fn] : null;
  if (!f) return { err: 'Funzione non ancora spostata su Cloudflare: ' + String(q.fn).slice(0, 40), codice: 'V2_MANCA' };
  const x = { db: env.DB, c: c, email: email, owner: owner, origine: new URL(req.url).origin };
  try {
    return { ok: await f.apply(null, [x].concat(Array.isArray(q.a) ? q.a.slice(0, 8) : [])) };
  } catch (e) {
    if (e instanceof Errore) return { err: e.message, codice: e.codice };
    throw e;
  }
}

/* ---------------- le pagine ---------------- */
function servi(url) {
  let k = url.pathname;
  if (k === '/index.html') k = '/';
  if (k === '/riservata' || k === '/professore') return Response.redirect(url.origin + k + '/' + url.search, 301);
  if (k === '/privacy') k = '/privacy/';
  const html = PAGINE[k];
  if (!html) return null;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin-allow-popups', 'X-Robots-Tag': 'noindex, nofollow' } });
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
  if (q.op === 'posta') return await postaDaMandare(env, q.max);
  if (q.op === 'postaFatto') return await postaFatto(env, q);
  if (q.op === 'accoda') return await accoda(env, q.m);   // il foglio può mettere in coda (prove, e finché ha ancora pezzi suoi)
  if (q.op === 'migra') return await migra(env, q);
  if (q.op === 'migraConta') return await migraConta(env);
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
      if (url.pathname === '/accedi' && req.method === 'POST') return risposta(await accedi(req, env));
      if (url.pathname === '/v2' && req.method === 'POST') return risposta(await areaV2(req, env));
      if (req.method === 'GET' || req.method === 'HEAD') { const r = servi(url); if (r) return r; }
      if (url.pathname === '/salute') { let md5 = false; try { md5 = (await hashB64('MD5', 'a', 16)) === 'DMF1ucDxtqgxw5ni'; } catch (e) {} return risposta({ ok: true, versione: VERSIONE, md5: md5 }); }
      return risposta({ err: 'Non trovato.' }, 404);
    } catch (e) {
      console.log('errore: ' + (e && e.stack || e));
      return risposta(aGoogle('errore'));
    }
  },
  // cf18: il giro automatico ogni 5 minuti (cron «*/5 * * * *»)
  async scheduled(ev, env, ctx) {
    ctx.waitUntil(giroAutomatico(env).then(r => console.log('giro: ' + JSON.stringify(r)), e => console.log('giro: errore ' + (e && e.stack || e))));
  }
};
export { giroAutomatico, pulisciLezioniVecchieV2, annullateV2, calcolaPresenzeV2, semestreCalendarioV2, collegaMatricolaV2, passCrea, FIRMA_V2, paginaV2, confV2, PROF_V2, toltoV2, trovaPersonaV2, emailProfOk, emailDelDocente, genTessereV2, tesseraRevocataV2, stessaLezione, romaMs, luned, upMappa, lezioneDaCalendarioV2, AREA_V2, areaV2, passAccEmail, eliminaLezioneV2, lezDaRiga, accoda, postaDaMandare, postaFatto, soloUnifg, migra, migraConta, prepara2, accedi, emailDaGoogle, tesseraCrea, passCreaAcc, servi, invia, apri, verifica, verificaCp, inviaCp, qrOk, codiceQr, tessera, passValido, nomeTorna, roma, emailCanonica, hmac, daB64url };
