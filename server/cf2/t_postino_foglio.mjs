import fs from 'fs'; import vm from 'vm';
import { d1 } from '/home/claude/foglio-firme/server/cf2/d1finto.mjs';
const W = await import('/tmp/w_test.mjs');
const env = { DB: d1() };
const src = fs.readFileSync(process.argv[2] || 'Codice.gs', 'utf8');
const pezzo = (inizio) => { const i = src.indexOf(inizio); let j = src.indexOf('\n}\n', i); return src.slice(i, j + 3); };
const codice = [pezzo('function mailJarvis_('), pezzo('function emailRimaste_('), src.match(/const POSTA_DOMINIO_ = .*\n/)[0], pezzo('function postinoGiro_('), pezzo('function provaPostino('), pezzo('function scambioFatto_(')].join('\n');
const mandate = []; let quota = 100, rompi = 0;
const cacheM = {}, propM = {};
const ctx = {
  console, JSON, String, Date,
  confermeInPausa_: () => false,
  MailApp: { sendEmail(o) { if (rompi > 0) { rompi--; throw new Error('Servizio non disponibile'); } mandate.push(o); quota--; }, getRemainingDailyQuota: () => quota },
  Utilities: { newBlob: (b, t, n) => ({ b, t, n }), base64Decode: b => Buffer.from(b, 'base64') },
  CacheService: { getScriptCache: () => ({ get: k => cacheM[k] || null, put: (k, v) => { cacheM[k] = v; }, remove: k => { delete cacheM[k]; } }) },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => propM[k] || null, setProperty: (k, v) => { propM[k] = v; }, deleteProperty: k => { delete propM[k]; } }) },
  cfUrl_: () => 'https://x', propSola_: () => 'k',
  utente_: () => ({ email: 'andrea.portesi.000000@unifg.it', proprietario: true }), registra_: () => {},
  cfChiama_: async () => { throw new Error('sync'); }
};
vm.createContext(ctx);
// cfChiama_ sincrono come in Apps Script: si prepara la risposta prima
let coda = [];
ctx.cfChiama_ = (q) => { const r = coda.shift(); r.q = q; return r.out; };
vm.runInContext(codice, ctx);
let ok = 0, no = 0; const v = (c, m) => { if (c) ok++; else { no++; console.log('NO: ' + m); } };
async function giro() {   // simula: prima op posta (dal Worker vero), poi postaFatto
  const p = await W.postaDaMandare(env, 10);
  let fatto = null;
  coda = [{ out: p }];
  ctx.cfChiama_ = (q) => { if (q.op === 'posta') return coda.shift().out; fatto = q; return { ok: true }; };
  const r = vm.runInContext('postinoGiro_()', ctx);
  if (fatto) await W.postaFatto(env, fatto);
  return r;
}
v((await giro()) === 'niente posta', 'vuoto');
await W.accoda(env, { a: 'prof.x@unifg.it', oggetto: 'QR', html: '<p>qr</p>', allegati: [{ nome: 'q.pdf', tipo: 'application/pdf', b64: 'JVBERi0=' }] });
await W.accoda(env, { a: 'a@unifg.it,b@studenti.unifg.it', oggetto: 'Link', html: 'x' });
let r = await giro();
v(r === 'spedite 2', r);
v(mandate[0].name === 'Script' && mandate[0].noReply && mandate[0].attachments[0].n === 'q.pdf' && mandate[0].to === 'prof.x@unifg.it', JSON.stringify(mandate[0]));
v(mandate[1].to === 'a@unifg.it,b@studenti.unifg.it', 'due destinatari');
v((await giro()) === 'niente posta', 'non rimanda');
// errore di Google (non quota): mailJarvis_ riprova senza noReply → 1 errore assorbito; con 2 errori → ko e riprova al giro dopo
await W.accoda(env, { a: 'c@unifg.it', oggetto: 'E', html: 'x' });
rompi = 2; r = await giro(); v(/non spedite 1/.test(r), r);
r = await giro(); v(r === 'spedite 1', 'riprova riuscita ' + r);
// quota finita: resta in coda senza errore
await W.accoda(env, { a: 'd@unifg.it', oggetto: 'Q', html: 'x' });
quota = 0; r = await giro(); v(r === 'spedite 0', r);
const rr = await env.DB.prepare("SELECT tentativi, stato FROM posta WHERE oggetto = 'Q'").first(); v(rr.stato === 0 && rr.tentativi === 0, JSON.stringify(rr));
quota = 50; r = await giro(); v(r === 'spedite 1', 'dopo quota');
// destinatario fuori dominio arrivato comunque (difesa doppia)
await env.DB.prepare("INSERT INTO posta (id, creata, a, oggetto, html) VALUES ('mx', 1, 'x@gmail.com', 'o', 'h')").run();
r = await giro(); v(/non spedite 1/.test(r) && !mandate.some(m => m.to === 'x@gmail.com'), r);
await env.DB.prepare("DELETE FROM posta WHERE id = 'mx'").run();
// cf14: «rispondi a», copia nascosta e nome del rappresentante (PDF al professore)
await W.accoda(env, { a: 'giuseppe.verdi@unifg.it', oggetto: 'PDF', html: 'x', rispondi: 'rapp.r.000003@studenti.unifg.it', ccn: 'rapp.r.000003@studenti.unifg.it', nome: 'Rappresentante R' });
r = await giro(); const ul = mandate[mandate.length - 1];
v(r === 'spedite 1' && ul.replyTo === 'rapp.r.000003@studenti.unifg.it' && ul.bcc === 'rapp.r.000003@studenti.unifg.it' && ul.name === 'Rappresentante R' && !ul.noReply, 'rispondi/ccn/nome ' + JSON.stringify(ul));
await env.DB.prepare("INSERT INTO posta (id, creata, a, oggetto, html, ccn) VALUES ('my', 1, 'a@unifg.it', 'o', 'h', 'x@gmail.com')").run();
r = await giro(); v(/non spedite 1/.test(r), 'ccn fuori dominio ' + r);
await env.DB.prepare("DELETE FROM posta WHERE id = 'my'").run();
quota = 1; await W.accoda(env, { a: 'a@unifg.it', oggetto: 'C', html: 'x', ccn: 'b@unifg.it' });
r = await giro(); v(r === 'spedite 0', 'quota conta anche la copia ' + r); quota = 50;
// v158: lo scambio (il Worker dice v2 al postino)
v(!propM.CF_SCAMBIO && !ctx.scambioFatto_(), 'prima dello scambio');
await env.DB.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)').run();
await env.DB.prepare("INSERT OR REPLACE INTO conf (k, v) VALUES ('v2', '1')").run();
delete cacheM.cf_posta; await giro(); v(propM.CF_SCAMBIO === '1' && ctx.scambioFatto_(), 'scambio segnato');
await env.DB.prepare("INSERT OR REPLACE INTO conf (k, v) VALUES ('v2', '')").run();
delete cacheM.cf_posta; await giro(); v(!propM.CF_SCAMBIO, 'scambio tolto');
console.log(ok + '/' + (ok + no));
