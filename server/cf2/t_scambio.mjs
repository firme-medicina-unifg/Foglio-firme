// Prove cf22: lo scambio (pagine solo su Cloudflare, QR delle lezioni «solo QR», infoLezione, apriAdmin)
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
const QPASSO = 5000;
const cQ = { segreto: SEG };
// 1) lezione «solo QR»: senza codice → manca; codice giusto → ok + pass; codice falso → falso
const idq = (await area(OWNER, 'creaLezione', ['Fisiologia', oggi, 'Entrambi'])).ok.id;
await env.DB.prepare('UPDATE lezioni SET solo_qr = 1 WHERE id = ?').bind(idq).run();
await area(OWNER, 'inviaQrProfessore', [{ id, email: PROF }]);
let r = await pag('mario', 'apri', { l: idq }); if (!r.ok) console.log(JSON.stringify(r), idq);
let i = JSON.parse(r.ok.pre); v(i.soloQr === true && i.qr === 'manca' && !i.pass, 'solo QR senza codice: ' + r.ok.pre.slice(0, 200));
const cod = await W.codiceQr(cQ, idq, Math.floor(ORA / QPASSO));
r = await pag('mario', 'apri', { l: idq, q: cod });
i = JSON.parse(r.ok.pre); v(i.qr === 'ok' && i.pass && r.ok.pass === i.pass, 'solo QR con codice: ' + JSON.stringify(r).slice(0, 200));
const passMario = i.pass;
r = await pag('mario', 'apri', { l: idq, q: '1-AAAAAAAAAAAA' }); v(JSON.parse(r.ok.pre).qr === 'falso', 'QR falso');
// firma con il pass del QR
const firma = (chi, o) => Object.assign({ l: idq, nome: chi === 'mario' ? 'Mario' : 'Anna Maria', cognome: chi === 'mario' ? 'Rossi' : 'Bianchi', matricola: chi === 'mario' ? '000002' : '000004', firma: PNG, uscita: '', idem: 'idem' + chi + '0000000000' }, o || {});
r = await pag('mario', 'invia', [firma('mario', { pass: passMario })]); v(r.ok !== undefined, 'firma solo QR: ' + JSON.stringify(r).slice(0, 200));
r = await pag('anna', 'invia', [firma('anna', { pass: '' })]); v(/solo inquadrando il QR/.test(r.err || ''), 'senza QR non si firma: ' + JSON.stringify(r).slice(0, 200));
r = await pag('anna', 'verificaStudente', [firma('anna', { pass: 'x.y' })]); v(/solo inquadrando il QR/.test(r.err || ''), 'verifica senza QR: ' + JSON.stringify(r).slice(0, 200));
r = await pag('anna', 'invia', [firma('anna', { pass: passMario })]); v(/solo inquadrando il QR/.test(r.err || ''), 'pass di un altro: ' + JSON.stringify(r).slice(0, 200));
// 2) infoLezione (la pagina la chiede se non ha i dati): con il pass già avuto resta «ok»; con il codice nuovo dà il pass
r = await pag('mario', 'infoLezione', [idq, '', passMario, '']); v(r.ok && r.ok.qr === 'ok' && r.ok.pass === passMario && r.ok.nome === 'Fisiologia', 'infoLezione pass: ' + JSON.stringify(r).slice(0, 200));
r = await pag('anna', 'infoLezione', [idq, cod, '', '']); v(r.ok && r.ok.qr === 'ok' && r.ok.pass, 'infoLezione codice: ' + JSON.stringify(r).slice(0, 200));
r = await pag('anna', 'infoLezione', [idq, '', 'falso.pass', '']); v(r.ok && r.ok.qr === 'manca' && !r.ok.pass, 'infoLezione pass falso');
r = await pag('anna', 'infoLezione', [id, '', '', '']); v(r.ok && r.ok.nome === 'Anatomia' && r.ok.qr === '', 'infoLezione lezione normale');
r = await pag('anna', 'infoLezione', ['nonesiste', '', '', '']); v(r.err, 'infoLezione lezione inesistente');
// 3) apriAdmin: i campi che servono alla pagina
r = await area(OWNER, 'apriAdmin');
v(r.ok && r.ok.io === OWNER && /\/riservata\/\?f=AKfyc/.test(r.ok.url) && /esci=1$/.test(r.ok.gh) && r.ok.pacc === '' && 'logo' in r.ok && r.ok.versione, 'apriAdmin: ' + JSON.stringify(r).slice(0, 300));
r = await area(E.mario, 'apriAdmin'); v(r.codice === 'NON_ADMIN', 'apriAdmin non admin');
// 4) le pagine servite: con v2 = '1' la pagina lo sa (CFG.v2), senza no
const W2 = await import('/tmp/w_pag.mjs');
const pagina = async (u) => await (await W2.default.fetch(new Request('https://x.dev' + u), env)).text();
let h = await pagina('/riservata/?f=x'); v(h.includes('var CFG={"v2":1,'), 'riservata con v2');
h = await pagina('/?f=x&l=1'); v(h.includes('var CFG={"v2":1,'), 'firma con v2');
h = await pagina('/professore/?l=1'); v(h.includes('var CFG={"v2":1,'), 'professore con v2');
h = await pagina('/privacy/'); v(!h.includes('"v2":1'), 'privacy senza');
await ins('v2', '');
h = await pagina('/riservata/?f=x'); v(h.includes('var CFG={"api"') && !h.includes('"v2":1'), 'riservata senza v2');
h = await pagina('/'); v(!h.includes('"v2":1'), 'firma senza v2');
await ins('v2', '1');
// 6) cf32: contrappello in corso → il link della lezione non vale più («CONTRAPPELLO IN CORSO»)
r = await pag('luca', 'apri', { l: id }); v(r.ok && !JSON.parse(r.ok.pre).cpInCorso, 'prima del contrappello niente avviso');
const cpP = x => env.DB.prepare('INSERT OR REPLACE INTO proprieta (k, v) VALUES (?, ?)').bind('CP_' + id, JSON.stringify([x])).run();
await cpP({ n: 1, inizio: ORA, m: 0 });   // come avviaContrappello, ma la lezione resta aperta: il blocco vale lo stesso
ORA += 4000;   // le memorie di 2-3 secondi (lezione e contrappelli) scadono
r = await pag('luca', 'apri', { l: id }); i = JSON.parse(r.ok.pre); v(i.cpInCorso === true && i.aperta === false, 'apri: contrappello in corso ' + r.ok.pre.slice(0, 160));
r = await pag('anna', 'infoLezione', [id, '', '', '']); v(r.ok && r.ok.cpInCorso === true, 'infoLezione: contrappello in corso');
const fGio = firma('anna', { l: id, nome: 'Gio', cognome: 'Neri', matricola: '000008', idem: 'idemgio00000000000' });
r = await pag('gio', 'verificaStudente', [fGio]); v(r.codice === 'CP_IN_CORSO' && /CONTRAPPELLO IN CORSO/.test(r.err), 'verifica bloccata: ' + JSON.stringify(r).slice(0, 160));
r = await pag('gio', 'invia', [fGio]); v(r.codice === 'CP_IN_CORSO', 'firma bloccata (anche se la lezione è ancora aperta): ' + JSON.stringify(r).slice(0, 160));
v(!(await env.DB.prepare("SELECT 1 FROM registro WHERE lez = ? AND email = ?").bind(id, E.gio).first()), 'nessuna firma scritta');
await cpP({ n: 1, inizio: ORA - 8000, fine: ORA, m: 0 }); ORA += 4000;
r = await pag('luca', 'apri', { l: id }); i = JSON.parse(r.ok.pre); v(!i.cpInCorso && i.cpEffettuato === true && i.aperta === false, 'contrappello chiuso: già effettuato');
r = await pag('gio', 'invia', [fGio]); v(r.codice === 'CP_FATTO' && /GIÀ EFFETTUATO/.test(r.err), 'firma dopo il contrappello: ' + JSON.stringify(r).slice(0, 160));
r = await pag('gio', 'verificaStudente', [fGio]); v(r.codice === 'CP_FATTO', 'verifica dopo il contrappello');
// 5) il postino sa se lo scambio è fatto
let pp = await W.postaDaMandare(env, 5); v(pp.v2 === true, 'postino v2 acceso');
await ins('v2', ''); pp = await W.postaDaMandare(env, 5); v(pp.v2 === false, 'postino v2 spento'); await ins('v2', '1');
console.log('t_scambio: ' + ok + '/' + (ok + no));
if (no) process.exit(1);
