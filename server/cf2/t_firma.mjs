// Prove cf16: firma e contrappello degli studenti su D1 (dopo lo scambio)
import { d1 } from './d1finto.mjs';
import { createHash } from 'node:crypto';
{ const d0 = crypto.subtle.digest.bind(crypto.subtle); crypto.subtle.digest = async (alg, data) => (String(alg).toUpperCase() === 'MD5' ? new Uint8Array(createHash('md5').update(Buffer.from(data)).digest()).buffer : d0(alg, data)); }   // Cloudflare ha MD5, Node no
const W = await import('/tmp/w_test.mjs');
let ok = 0, no = 0; const v = (c, m) => { if (c) ok++; else { no++; console.log('NO: ' + m); } };
let ORA = Date.parse('2026-12-09T10:00:00Z'); Date.now = () => ORA;   // mercoledì 11:00 a Roma
const MIN = 60000;
globalThis.fetch = async () => new Response('[]', { status: 503 });
const env = { DB: d1() };
await W.default.fetch(new Request('https://x.dev/salute'), env);
await W.migraConta(env);
const OWNER = 'andrea.portesi.000001@unifg.it', PROF = 'mario.rossi@unifg.it';
const SEG = 'segreto-di-prova-lungo-abbastanza';
const stato = { pgen: '0', gen: 'VECCHIA', alias: {}, lez: {}, ts: 1, attivo: false };   // lo stato del foglio è vecchio: dopo lo scambio non conta
await env.DB.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)').run();
const ins = (k, x) => env.DB.prepare('INSERT OR REPLACE INTO conf (k, v) VALUES (?, ?)').bind(k, x).run();
await ins('segreto', SEG); await ins('stato', JSON.stringify(stato)); await ins('glob', JSON.stringify({ owner: OWNER, novita: { ultima: '12.5', storia: [] }, contatti: [] })); await ins('chiave', 'k'.repeat(40));
await W.migra(env, { tab: 'studenti', pieno: true, righeJ: JSON.stringify([['000002', 'ROSSI', 'MARIO', 'Pari', 0], ['000004', 'BIANCHI', 'ANNA MARIA', 'Pari', 1], ['000003', 'VERDI', 'LUCA', 'Dispari', 0], ['000008', 'NERI', 'GIO', 'Pari', 2]]) });
await W.migra(env, { tab: 'alias', pieno: true, righeJ: JSON.stringify([['555552', '000008', 'Gio Neri', 'prova']]) });
await ins('v2', '1');
const cX = { segreto: SEG, stato: { gen: '0', pgen: '0', alias: {} } };
const E = { mario: 'mario_rossi.000002@studenti.unifg.it', anna: 'annamaria_bianchi.000004@studenti.unifg.it', luca: 'luca_verdi.000003@studenti.unifg.it', gio: 'gio_neri.555552@studenti.unifg.it', prof: PROF };
const DEV = { mario: 'devmario0000000000', anna: 'devanna00000000000', luca: 'devluca00000000000', gio: 'devgio000000000000', prof: 'devprof00000000000' };
const T = {}; for (const k of Object.keys(E)) T[k] = await W.tesseraCrea(cX, E[k], DEV[k]);
const pag = async (chi, fn, a, dev) => (await (await W.default.fetch(new Request('https://x.dev/', { method: 'POST', body: JSON.stringify({ fn, a, t: T[chi], d: dev || DEV[chi] }) }), env)).json());
const area = async (email, fn, a) => (await (await W.default.fetch(new Request('https://x.dev/v2', { method: 'POST', body: JSON.stringify({ fn, a: a || [], p: await W.passCreaAcc({ segreto: SEG, stato }, email) }) }), env)).json());
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const oggi = W.roma(ORA).data;
const id = (await area(OWNER, 'creaLezione', ['Anatomia', oggi, 'Pari'])).ok.id;
// tessera
let r = await pag('mario', 'apri', { l: id }, 'altrotelefono0000000');
v(r.codice === 'TESSERA', 'tessera su un altro telefono ' + JSON.stringify(r));
r = await pag('mario', 'apri', { l: id });
v(r.err === 'Il link di questa lezione non è ancora attivo: i rappresentanti devono prima mandare al professore la sua area. Riprova tra poco.', 'serve il prof ' + JSON.stringify(r));
await area(OWNER, 'inviaQrProfessore', [{ id, email: PROF }]);
r = await pag('mario', 'apri', { l: id });
const info = r.ok && JSON.parse(r.ok.pre);
v(r.ok && r.ok.v2 && info.aperta && info.nomeMio === 'Mario' && info.matricola === '000002' && !info.firmato && !info.admin, JSON.stringify(r).slice(0, 300));
r = await pag('luca', 'apri', { l: id }); v(JSON.parse(r.ok.pre).altroGruppo === 'Dispari', 'altro gruppo');
// verifica
r = await pag('mario', 'verificaStudente', [{ l: id, nome: 'mario', cognome: 'rossi', matricola: '000002' }]);
v(r.ok && r.ok.nome === 'Mario' && r.ok.matricola === '000002', JSON.stringify(r));
r = await pag('mario', 'verificaStudente', [{ l: id, nome: 'luigi', cognome: 'rossi', matricola: '000002' }]); v(r.err && /Nome e cognome non corrispondono/.test(r.err), 'nome sbagliato');
r = await pag('mario', 'verificaStudente', [{ l: id, nome: 'anna maria', cognome: 'bianchi', matricola: '000004' }]); v(r.err && /non corrisponde alla tua email/.test(r.err), 'matricola di un altro');
r = await pag('luca', 'verificaStudente', [{ l: id, nome: 'luca', cognome: 'verdi', matricola: '000003' }]); v(r.err === 'La matricola 000003 è del gruppo dispari: questa lezione è per il gruppo pari.', JSON.stringify(r));
r = await pag('prof', 'verificaStudente', [{ l: id, nome: 'mario', cognome: 'rossi', matricola: '000002' }]); v(r.codice === 'ELENCO' || /matricola/.test(r.err || ''), 'account senza matricola ' + JSON.stringify(r));
r = await pag('mario', 'verificaStudente', [{ l: id, nome: 'mario', cognome: 'rossi', matricola: '000002', priv: true }]); v(r.err === 'Dalla navigazione in incognito non si può firmare: apri il link nel browser normale.', 'incognito');
r = await pag('anna', 'verificaStudente', [{ l: id, nome: 'anna', cognome: 'bianchi', matricola: '000004' }]); v(r.ok, 'solo il primo nome ' + JSON.stringify(r));
// invia
const firma = (chi, extra) => Object.assign({ l: id, nome: chi === 'mario' ? 'Mario' : 'Anna Maria', cognome: chi === 'mario' ? 'Rossi' : 'Bianchi', matricola: chi === 'mario' ? '000002' : '000004', firma: PNG, disp: DEV[chi], imp: 'imp123456', idem: 'IDEM' + chi + '00000000' }, extra || {});
r = await pag('mario', 'invia', [firma('mario', { uscita: '10:30' })]); v(r.err && /già passato/.test(r.err), 'uscita passata');
r = await pag('mario', 'invia', [firma('mario', { firma: 'x' })]); v(r.err === 'Firma mancante, riprova.', 'firma mancante');
r = await pag('mario', 'invia', [firma('mario', { uscita: '12:00' })]);
v(r.ok && r.ok.nome === 'Mario' && r.ok.v2 && r.ok.cf === 1, JSON.stringify(r));
const riga = await env.DB.prepare('SELECT * FROM registro WHERE lez = ?').bind(id).first();
v(riga.email === E.mario && riga.uscita === '12:00' && riga.dispositivo === DEV.mario && riga.idem === 'IDEMmario00000000' && riga.cognome === 'Rossi', JSON.stringify(riga).slice(0, 200));
r = await pag('mario', 'invia', [firma('mario', { uscita: '12:00' })]); v(r.ok && r.ok.nome === 'Mario', 'stessa firma rimandata = ok ' + JSON.stringify(r));
r = await pag('mario', 'invia', [firma('mario', { idem: 'ALTRO000000000' })]); v(r.err === 'Con questa email hai già firmato per questa lezione.', JSON.stringify(r));
r = await pag('anna', 'invia', [firma('anna', { disp: DEV.mario })]); v(r.err === (await import('/tmp/w_test.mjs'), 'Da questo telefono ha già firmato un altro account per questa lezione: ognuno firma dal proprio telefono. Se il tuo è scarico o rotto, scrivi ai rappresentanti con «Non riesco a firmare».'), 'stesso telefono ' + JSON.stringify(r));
ORA += MIN;
r = await pag('anna', 'invia', [firma('anna')]); v(r.ok, 'anna firma ' + JSON.stringify(r));
const sic = (await env.DB.prepare('SELECT evento FROM sicurezza').all()).results.map(x => x.evento);
v(sic.includes('Stesso telefono?') && sic.includes('Firma bloccata: stesso telefono') && sic.includes('Firma bloccata: incognito'), 'registro ' + sic.join(','));
r = await pag('mario', 'apri', { l: id }); v(JSON.parse(r.ok.pre).firmato.uscita === '12:00', 'riaperto: hai già firmato');
// matricola vecchia nell'email (alias): Gio firma con la nuova
r = await pag('gio', 'invia', [{ l: id, nome: 'Gio', cognome: 'Neri', matricola: '000008', firma: PNG, disp: DEV.gio }]); v(r.ok, 'alias ' + JSON.stringify(r));
r = await pag('gio', 'invia', [{ l: id, nome: 'Gio', cognome: 'Neri', matricola: '555552', firma: PNG, disp: DEV.gio, idem: 'IDEMgio2000000' }]); v(r.err && /già firmato/.test(r.err), 'alias = stessa persona');
// link chiuso / scaduto
ORA += 20 * MIN;
r = await pag('anna', 'invia', [firma('anna', { idem: 'NUOVOanna0000000' })]); v(r.err === 'Il link di questa lezione è scaduto: vale 20 minuti dalla creazione.', JSON.stringify(r));
// contrappello
ORA += 10 * MIN;
const cpA = await area(OWNER, 'avviaContrappello', [id]);
v(cpA.ok && cpA.ok.n === 1, JSON.stringify(cpA).slice(0, 100));
const [passo, codice] = cpA.ok.qr.codici[1];
r = await pag('anna', 'apri', { l: id, c: 1, q: codice });
const ia = JSON.parse(r.ok.pre);
v(r.ok && r.ok.cp === '1' && ia.qr === 'ok' && ia.pass && ia.cpAperto && !ia.cpFatto && ia.precompila.matricola === '000004', JSON.stringify(r).slice(0, 300));
r = await pag('anna', 'apri', { l: id, c: 1, q: '1-AAAAAAAAAAAA' }); v(JSON.parse(r.ok.pre).qr === 'falso', 'QR falso');
const cpd = (chi, pass, extra) => Object.assign({ l: id, cp: 1, pass, nome: 'Anna Maria', cognome: 'Bianchi', matricola: '000004', firma: PNG, disp: DEV.anna, idem: 'CPanna000000000' }, extra || {});
r = await pag('anna', 'verificaStudente', [cpd('anna', 'xx')]); v(r.err === 'Per il contrappello inquadra con la fotocamera il QR proiettato in aula.', 'senza QR');
r = await pag('anna', 'verificaStudente', [cpd('anna', ia.pass)]); v(r.ok && r.ok.n === 1, JSON.stringify(r));
r = await pag('anna', 'inviaContrappello', [cpd('anna', ia.pass)]); v(r.ok && r.ok.n === 1 && r.ok.nome === 'Anna Maria', JSON.stringify(r));
r = await pag('anna', 'inviaContrappello', [cpd('anna', ia.pass)]); v(r.ok, 'stessa rifirma rimandata');
r = await pag('anna', 'inviaContrappello', [cpd('anna', ia.pass, { idem: 'CPanna2222222' })]); v(r.err === 'Hai già firmato questo contrappello.', JSON.stringify(r));
r = await pag('anna', 'apri', { l: id, c: 1, q: codice }); v(JSON.parse(r.ok.pre).cpFatto === true, 'hai già rifirmato');
// mario aveva l'uscita alle 12:00 (dopo l'inizio del contrappello): deve rifirmare; luca non ha firmato
const pm = await W.passCrea({ segreto: SEG, stato: { alias: {} } }, id + '~c1', E.mario);
r = await pag('mario', 'inviaContrappello', [{ l: id, cp: 1, pass: pm, nome: 'Mario', cognome: 'Rossi', matricola: '000002', firma: PNG, disp: DEV.mario }]); v(r.ok, 'mario rifirma ' + JSON.stringify(r));
const pl = await W.passCrea({ segreto: SEG, stato: { alias: {} } }, id + '~c1', E.luca);
r = await pag('luca', 'verificaStudente', [{ l: id, cp: 1, pass: pl, nome: 'Luca', cognome: 'Verdi', matricola: '000003' }]); v(r.err && /gruppo dispari/.test(r.err), 'luca ' + JSON.stringify(r));
// il professore toglie Gio: non può più rifirmare
const fg = (await env.DB.prepare("SELECT id FROM registro WHERE matricola = '000008'").first()).id;
await area(PROF, 'profEliminaFirma', [id, fg]);
const pg = await W.passCrea({ segreto: SEG, stato: { alias: { '555552': '000008' } } }, id + '~c1', E.gio);
r = await pag('gio', 'verificaStudente', [{ l: id, cp: 1, pass: pg, nome: 'Gio', cognome: 'Neri', matricola: '000008' }]); v(r.err && /ti ha tolto dall'elenco/.test(r.err), 'tolto ' + JSON.stringify(r));
// elenco del contrappello vede le rifirme
r = await area(PROF, 'elencoContrappello', [id, 1, true]); v(r.ok && r.ok.firme.length === 2, 'elenco ' + JSON.stringify(r).slice(0, 200));
// chiuso: dopo 15 + 3 minuti
ORA += 19 * MIN;
r = await pag('anna', 'verificaStudente', [cpd('anna', ia.pass)]); v(r.err === 'Il contrappello è chiuso.' || /QR/.test(r.err), 'chiuso ' + JSON.stringify(r));
// revoche e generazione
await area(OWNER, 'revocaTessera', [E.anna]);
ORA += MIN;
r = await pag('anna', 'apri', { l: id }); v(r.codice === 'TESSERA' && /revocata/.test(r.err), 'revocata ' + JSON.stringify(r));
r = await pag('mario', 'apri', { l: id }); v(r.ok, 'mario ancora dentro');
await area(OWNER, 'revocaTessere');
r = await pag('mario', 'apri', { l: id }); v(r.codice === 'TESSERA', 'tutte revocate ' + JSON.stringify(r));
// accedi dopo lo scambio: la tessera nuova porta la generazione nuova e funziona
const gen = await W.genTessereV2(env.DB);
const t2 = await W.tesseraCrea({ segreto: SEG, stato: { gen } }, E.mario, DEV.mario); T.mario = t2;
r = await pag('mario', 'apri', { l: id }); v(r.ok, 'tessera nuova ' + JSON.stringify(r).slice(0, 100));
// prima dello scambio: la firma passa ancora dal foglio (nessun cambiamento)
await ins('v2', ''); ORA += 6000;   // la configurazione resta in memoria 5 secondi
r = await pag('mario', 'apri', { l: id }); v(r.codice === 'CF_GOOGLE', 'ombra: come prima ' + JSON.stringify(r));
console.log('t_firma ' + ok + '/' + (ok + no));
