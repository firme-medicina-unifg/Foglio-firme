// Prove cf36: contrappello da 10 minuti, uscita solo da 30 minuti dopo l'inizio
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
await area(OWNER, 'inviaQrProfessore', [{ id, email: PROF }]);
const firma = (chi, extra) => Object.assign({ l: id, nome: chi === 'mario' ? 'Mario' : 'Anna Maria', cognome: chi === 'mario' ? 'Rossi' : 'Bianchi', matricola: chi === 'mario' ? '000002' : '000004', firma: PNG, disp: DEV[chi], imp: 'imp123456', idem: 'IDEM' + chi + '00000000' }, extra || {});
const MSG = 'L\'orario di uscita si può indicare dalle 11:30 in poi (30 minuti dopo l\'inizio della lezione): chi esce prima, per questa lezione risulta assente.';
// uscita nei primi 30 minuti: rifiutata alla firma
let r = await pag('mario', 'invia', [firma('mario', { uscita: '11:20' })]); v(r.err === MSG, 'uscita 11:20 alla firma ' + JSON.stringify(r));
r = await pag('mario', 'invia', [firma('mario', { uscita: '11:29' })]); v(r.err === MSG, 'uscita 11:29 alla firma');
v(!(await env.DB.prepare('SELECT 1 FROM registro WHERE lez = ?').bind(id).first()), 'niente firma scritta');
r = await pag('mario', 'invia', [firma('mario', { uscita: '11:30' })]); v(r.ok, 'uscita 11:30 ok ' + JSON.stringify(r));
// cambio dell'uscita dopo la firma
ORA += MIN;
r = await pag('anna', 'invia', [firma('anna')]); v(r.ok, 'anna senza uscita ' + JSON.stringify(r));
r = await pag('anna', 'modificaUscita', [{ l: id, uscita: '11:15' }]); v(r.err === MSG, 'modifica 11:15 ' + JSON.stringify(r));
r = await pag('anna', 'modificaUscita', [{ l: id, uscita: '12:40' }]); v(r.ok && r.ok.uscita === '12:40', 'modifica 12:40 ' + JSON.stringify(r));
r = await pag('anna', 'modificaUscita', [{ l: id, uscita: '' }]); v(r.ok, 'togliere l\'uscita si può sempre');
// firma sul computer del professore: stessa regola
r = await area(PROF, 'profFirmaQui', [id, { nomeIntero: 'Gio Neri', firma: PNG, uscita: '11:10' }]); v(r.err === MSG, 'prof uscita 11:10 ' + JSON.stringify(r));
// contrappello: dal 10° minuto (non più dal 30°)
r = await area(PROF, 'profDati', [id]); v(r.ok && r.ok.cpDopoMin === 10 && r.ok.cpDa === ORA - MIN + 10 * MIN, 'profDati cpDa ' + JSON.stringify(r).slice(0, 200));
ORA += 7 * MIN;   // 11:08
r = await area(PROF, 'avviaContrappello', [id]); v(r.err === 'Il contrappello si può fare dalle 11:10 (10 minuti dopo la creazione della lezione).', 'troppo presto ' + JSON.stringify(r));
ORA += 2 * MIN;   // 11:10
r = await area(PROF, 'avviaContrappello', [id]); v(r.ok && r.ok.n === 1, 'contrappello alle 11:10 ' + JSON.stringify(r).slice(0, 150));
// mario aveva l'uscita alle 11:30 (dopo l'inizio): deve rifirmare, non è «già uscito»
const el = await area(PROF, 'elencoContrappello', [id, 1, true]);
v(el.ok && !(el.ok.usciti || []).some(u => u.matricola === '000002'), 'mario non è tra i già usciti ' + JSON.stringify(el).slice(0, 300));
console.log('t_cf36 ' + ok + '/' + (ok + no));
