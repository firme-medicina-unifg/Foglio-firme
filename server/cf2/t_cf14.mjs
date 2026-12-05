// Prove cf14: PDF e area al professore via postino, link area professore, revoca tessere, logo
import { d1 } from './d1finto.mjs';
const W = await import('/tmp/w_test.mjs');
let ok = 0, no = 0; const v = (c, m) => { if (c) ok++; else { no++; console.log('NO: ' + m); } };
const FISSO = Date.parse('2026-12-09T10:00:00Z'); Date.now = () => FISSO;
const MIN = 60000, ora = FISSO;
let EVENTI = [{ nome: 'ANATOMIA UMANA I', dataInizio: new Date(ora - 20 * MIN).toISOString(), dataFine: new Date(ora + 100 * MIN).toISOString(),
  docenti: [{ nome: 'GIUSEPPE MARIA', cognome: 'VERDI' }], fattoreDiPartizione: [{ partizioni: [{ codice: 'MATR\\PARI' }] }] }];
globalThis.fetch = async (url, o) => {
  url = String(url);
  if (url.includes('/Clienti/cercaPerDominio')) return new Response(JSON.stringify({ id: 'a'.repeat(24) }));
  if (url.includes('/Impegni/')) return new Response(JSON.stringify(EVENTI));
  return new Response('?', { status: 404 });
};
// D1 finto con la tabella posta VECCHIA (senza le colonne nuove), come sul server
const env = { DB: d1() };
await env.DB.prepare("CREATE TABLE posta (id TEXT PRIMARY KEY, creata INTEGER NOT NULL, a TEXT NOT NULL, oggetto TEXT NOT NULL, html TEXT NOT NULL, allegati TEXT, tentativi INTEGER NOT NULL DEFAULT 0, stato INTEGER NOT NULL DEFAULT 0, errore TEXT)").run();
await W.default.fetch(new Request('https://x.dev/salute'), env);
await W.migraConta(env);
const OWNER = 'andrea.portesi.000001@unifg.it', RAPP = 'rappr.prova.000003@studenti.unifg.it';
const stato = { pgen: '0', alias: {}, lez: {}, ts: Date.now(), attivo: true };
await env.DB.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)').run();
const ins = (k, x) => env.DB.prepare('INSERT OR REPLACE INTO conf (k, v) VALUES (?, ?)').bind(k, x).run();
await ins('segreto', 'segreto-di-prova-lungo-abbastanza'); await ins('stato', JSON.stringify(stato)); await ins('glob', JSON.stringify({ owner: OWNER })); await ins('chiave', 'k'.repeat(40));
await env.DB.prepare('INSERT INTO rappresentanti (email, nome) VALUES (?, ?)').bind(RAPP, 'R').run();
await W.migra(env, { tab: 'studenti', pieno: true, righeJ: JSON.stringify([['000003', 'PROVA', 'RAPPRESENTANTE', 'Dispari', 0]]) });
const c = { segreto: 'segreto-di-prova-lungo-abbastanza', stato };
const chiama = async (email, fn, a) => (await (await W.default.fetch(new Request('https://x.dev/v2', { method: 'POST', body: JSON.stringify({ fn, a: a || [], p: await W.passCreaAcc(c, email) }) }), env)).json());
const oggi = W.roma(ora).data;
const posta = async () => (await env.DB.prepare('SELECT * FROM posta ORDER BY rowid').all()).results;

v(W.emailDelDocente('giuseppemaria.verdi@unifg.it', ['Giuseppe Maria Verdi']) && W.emailDelDocente('verdi.giuseppe.maria@unifg.it', ['Giuseppe Maria Verdi']) && !W.emailDelDocente('mario.verdi@unifg.it', ['Giuseppe Maria Verdi']), 'docente');
const id = (await chiama(OWNER, 'creaLezione', ['Anatomia', oggi, 'Pari'])).ok.id;
// QR/area al professore
let r = await chiama(OWNER, 'inviaQrProfessore', [{ id, email: 'mario_rossi.123456@studenti.unifg.it' }]);
v(r.err && /professore/.test(r.err), 'studente rifiutato');
r = await chiama(OWNER, 'inviaQrProfessore', [{ id, email: 'mario.rossi@gmail.com' }]); v(r.err, 'gmail rifiutato');
r = await chiama(OWNER, 'inviaQrProfessore', [{ id, email: 'Mario.Bianchi@unifg.it' }]);
v(r.ok && r.ok.ok && r.ok.profFisso === false && r.ok.email === 'mario.bianchi@unifg.it', JSON.stringify(r));
let p = await posta();
v(p.length === 1 && p[0].a === 'mario.bianchi@unifg.it' && p[0].html.includes('https://x.dev/professore/?f=') && p[0].html.includes('&l=' + id) && p[0].html.includes('Gentile Prof./Prof.ssa Mario Bianchi,') && !p[0].rispondi, 'email area ' + JSON.stringify(p[0]).slice(0, 200));
v((await env.DB.prepare('SELECT prof FROM lezioni WHERE id = ?').bind(id).first()).prof === 'mario.bianchi@unifg.it', 'prof salvato');
r = await chiama(OWNER, 'inviaQrProfessore', [{ id, email: 'giuseppemaria.verdi@unifg.it' }]);
v(r.ok && r.ok.profFisso === true, 'docente del calendario: bloccato ' + JSON.stringify(r));
r = await chiama(OWNER, 'inviaQrProfessore', [{ id, email: 'mario.bianchi@unifg.it' }]);
v(r.err && /professore del calendario/.test(r.err), 'altro invio rifiutato ' + JSON.stringify(r));
r = await chiama(OWNER, 'inviaQrProfessore', [{ id, email: OWNER }]); v(r.err, 'anche il proprietario no, dopo il blocco');
const id2 = (await chiama(OWNER, 'creaLezione', ['Inglese', oggi, 'Pari'])).ok.id;
r = await chiama(OWNER, 'inviaQrProfessore', [{ id: id2, email: OWNER }]); v(r.ok, 'proprietario accettato');
// PDF
r = await chiama(RAPP, 'inviaPdfProfessore', [{ id, a: 'x.y@unifg.it', b64: 'JVBERi0x' }]); v(r.codice === 'V2_OMBRA', 'ombra');
await ins('v2', '1');
r = await chiama(RAPP, 'inviaPdfProfessore', [{ id, a: 'giuseppemaria.verdi@unifg.it', b64: 'JVBERi0x', nomeFile: 'firme/a.pdf', testo: 'Buongiorno <prof>\nEcco', copia: true }]);
v(r.ok && r.ok.coda, JSON.stringify(r));
p = await posta(); const m = p[p.length - 1];
v(m.rispondi === RAPP && m.ccn === RAPP && m.nome === 'Rappresentante Prova' && m.oggetto === 'Foglio firme Anatomia del 9 dicembre 2026', 'campi ' + JSON.stringify([m.rispondi, m.ccn, m.nome, m.oggetto]));
v(JSON.parse(m.allegati)[0].nome === 'firme-a.pdf' && m.html.includes('&lt;prof&gt;<br>Ecco'), 'allegato e testo');
r = await chiama(RAPP, 'inviaPdfProfessore', [{ id, a: 'giuseppemaria.verdi@unifg.it', b64: 'JVB$' }]); v(r.err, 'base64 sbagliato');
v((await env.DB.prepare('SELECT prof FROM lezioni WHERE id = ?').bind(id).first()).prof === 'giuseppemaria.verdi@unifg.it', 'prof fisso non cambia');
// il postino riceve i campi nuovi
const dm = await W.postaDaMandare(env, 20); v(dm.posta.some(x => x.rispondi === RAPP && x.nome), 'postaDaMandare con i campi');
v((await W.accoda(env, { a: 'a.b@unifg.it', oggetto: 'o', html: 'h', rispondi: 'x@gmail.com' })).err, 'rispondi non unifg');
// limite: 20 l'ora
for (let i = 0; i < 18; i++) await chiama(RAPP, 'inviaPdfProfessore', [{ id, a: 'giuseppemaria.verdi@unifg.it', b64: 'JVBERi0x' }]);
r = await chiama(RAPP, 'inviaPdfProfessore', [{ id, a: 'giuseppemaria.verdi@unifg.it', b64: 'JVBERi0x' }]);
v(r.err && /Troppe richieste/.test(r.err), 'limite ' + JSON.stringify(r));
// link area professore
v((await chiama(RAPP, 'linkAreaProfProprietario', [id])).err === 'Solo il proprietario può farlo.', 'link: solo proprietario');
r = await chiama(OWNER, 'linkAreaProfProprietario', [id]); v(r.ok === 'https://x.dev/professore/?f=AKfycbyMDpKsNIQHZ7FkmWdZuUFmAM0nVY86Nu1LbCH1PC0gcWp-Ks4Hh7GDWhcgrWWxZx1J-A&l=' + id, JSON.stringify(r));
v((await chiama(OWNER, 'salvaPdfSuDrive', ['x', 'y'])).err, 'drive');
// tessere
v((await chiama(RAPP, 'revocaTessere')).err, 'revoca: solo proprietario');
v((await chiama(OWNER, 'revocaTessere')).ok === true && (await W.genTessereV2(env.DB)) === FISSO.toString(36), 'gen');
v((await chiama(OWNER, 'revocaTessera', ['x@gmail.com'])).err, 'revoca: email unifg');
v((await chiama(OWNER, 'revocaTessera', ['Stud.X.000005@studenti.unifg.it'])).ok === true, 'revoca una');
v(await W.tesseraRevocataV2(env.DB, c, 'stud.x.000005@studenti.unifg.it', FISSO + 59 * 86400000), 'tessera vecchia revocata');
v(!(await W.tesseraRevocataV2(env.DB, c, 'stud.x.000005@studenti.unifg.it', FISSO + 60 * 86400000 + 1000)), 'tessera nuova valida');
v(!(await W.tesseraRevocataV2(env.DB, c, 'altro.000006@studenti.unifg.it', FISSO)), 'altro non revocato');
// logo
v((await chiama(OWNER, 'salvaLogoPdf', [{ d: 'data:image/gif;base64,AAA', w: 1, h: 1 }])).err, 'gif no');
r = await chiama(OWNER, 'salvaLogoPdf', [{ d: 'data:image/png;base64,iVBOR', w: 100, h: 50 }]); v(r.ok && JSON.parse(r.ok).w === 100, 'logo');
r = await chiama(RAPP, 'apriArea'); v(r.ok && JSON.parse(r.ok.logo).h === 50 && r.ok.io === RAPP && /^cf\d+$/.test(r.ok.versione), JSON.stringify(r).slice(0, 200));
r = await chiama(OWNER, 'salvaLogoPdf', [null]); v(r.ok === '' && (await chiama(OWNER, 'apriArea')).ok.logo === '', 'logo tolto');
console.log('t_cf14 ' + ok + '/' + (ok + no));
