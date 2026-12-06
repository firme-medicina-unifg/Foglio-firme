// Prove cf20: Jarvis del professore, anti-spam, link personale dei ritardatari
import { d1 } from './d1finto.mjs';
import { createHash } from 'node:crypto';
{ const d0 = crypto.subtle.digest.bind(crypto.subtle); crypto.subtle.digest = async (alg, data) => (String(alg).toUpperCase() === 'MD5' ? new Uint8Array(createHash('md5').update(Buffer.from(data)).digest()).buffer : d0(alg, data)); }
const W = await import('/tmp/w_test.mjs');
let ok = 0, no = 0; const v = (c, m) => { if (c) ok++; else { no++; console.log('NO: ' + m); } };
let ORA = Date.parse('2026-12-09T10:00:00Z'); Date.now = () => ORA;
const MIN = 60000;
globalThis.fetch = async () => new Response('[]', { status: 503 });
const env = { DB: d1() };
await W.default.fetch(new Request('https://x.dev/salute'), env);
await W.migraConta(env);
const OWNER = 'andrea.portesi.000001@unifg.it', PROF = 'mario.verdi@unifg.it', SEG = 'segreto-di-prova-lungo-abbastanza';
const stato = { pgen: '0', alias: {} };
await env.DB.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)').run();
const ins = (k, x) => env.DB.prepare('INSERT OR REPLACE INTO conf (k, v) VALUES (?, ?)').bind(k, x).run();
await ins('segreto', SEG); await ins('stato', JSON.stringify(stato)); await ins('glob', JSON.stringify({ owner: OWNER, novita: {} })); await ins('chiave', 'k'.repeat(40)); await ins('v2', '1');
await W.migra(env, { tab: 'studenti', pieno: true, righeJ: JSON.stringify([['000002', 'ROSSI', 'MARIO', 'Pari', 0], ['000004', 'BIANCHI', 'ANNA', 'Pari', 1], ['000006', 'NERI', 'GIOVANNI', 'Pari', 2], ['000003', 'VERDI', 'LUCA', 'Dispari', 0]]) });
await W.migra(env, { tab: 'lezioni', pieno: true, righeJ: JSON.stringify([['L1', 'Anatomia', '2026-12-09', ORA - 40 * MIN, 0, 'Pari', PROF, 0, ORA - 20 * MIN, 0, null, null], ['LQ', 'Inglese', '2026-12-09', ORA - 10 * MIN, 1, 'Pari', PROF, 1, ORA + 10 * MIN, 0, null, null]]) });
const P = 'data:image/png;base64,x';
await W.migra(env, { tab: 'registro', pieno: true, righeJ: JSON.stringify([['F2', 'L1', ORA - 30 * MIN, 'mario_rossi.000002@studenti.unifg.it', 'ROSSI', 'MARIO', '000002', P, '', '', ''], ['F4', 'L1', ORA - 30 * MIN, 'anna_bianchi.000004@studenti.unifg.it', 'BIANCHI', 'ANNA', '000004', P, '10:20', '', '']]) });
const pass = async e => W.passCreaAcc({ segreto: SEG, stato }, e);
const prof = async (fn, a, email) => (await (await W.default.fetch(new Request('https://x.dev/v2', { method: 'POST', body: JSON.stringify({ fn, a, p: await pass(email || PROF) }) }), env)).json());
const SALE = 'abcdef0123456789abcdef';
// prepara
let r = await prof('jarvisProfPrepara', ['L1', [{ r: 'user', t: 'Quante firme ha Rossi?' }], SALE, false]);
v(r.ok && /Sei Jarvis/.test(r.ok.sis) && /Lei/.test(r.ok.sis) && r.ok.msgs.length === 1 && !/Rossi|Verdi/.test(r.ok.sis + r.ok.msgs[0].content) && r.ok.nomi.length === 7 && r.ok.forn[0].modelli[0] === 'gpt-oss-120b', JSON.stringify(r).slice(0, 300));
const cod = r.ok.msgs[0].content.match(/Cognome_\d{4}/)[0]; v(r.ok.mappa[cod] === 'Rossi', 'mappa');
const r2 = await prof('jarvisProfPrepara', ['L1', [{ r: 'user', t: 'E Rossi ha rifirmato?' }], SALE, true]); v(r2.ok.msgs[0].content.indexOf(cod) >= 0, 'stessi codici nella conversazione (sale)');
v((await prof('jarvisProfPrepara', ['L1', [{ r: 'user', t: 'ciao' }], SALE, false], 'luigi.bianchi@unifg.it')).codice === 'NON_PROF', 'altro prof');
// anti-spam
r = await prof('jarvisProfPrepara', ['L1', [{ r: 'user', t: 'sdfghjklq' }], SALE, false]); v(r.ok && /Non ho capito/.test(r.ok.spam), 'senza senso');
for (let i = 0; i < 2; i++) await prof('jarvisProfPrepara', ['L1', [{ r: 'user', t: 'stesso messaggio' }], SALE, false]);
r = await prof('jarvisProfPrepara', ['L1', [{ r: 'user', t: 'stesso messaggio' }], SALE, false]); v(r.ok && /già mandato/.test(r.ok.spam), 'ripetuto');
ORA += 2 * MIN;
for (let i = 0; i < 6; i++) await prof('jarvisProfPrepara', ['L1', [{ r: 'user', t: 'domanda ' + 'abcdefgh'[i] }], SALE, false]);
r = await prof('jarvisProfPrepara', ['L1', [{ r: 'user', t: 'altra domanda' }], SALE, false]); v(r.ok && /velocemente/.test(r.ok.spam), 'raffica');
ORA += 3 * MIN;
// strumenti
const str = async (nome, args, req) => (await prof('jarvisProfStrumento', ['L1', nome, args, req || 'req1', SALE])).ok;
r = await str('stato_lezione', {}); v(JSON.parse(r.ris).firme === 2 && JSON.parse(r.ris).iscritti === 3, r.ris);
r = await str('togli_dallelenco', { dove: 'firme', matricola: '000002' }, 'reqA');
const j = JSON.parse(r.ris); v(j.serve_conferma && /È sicuro/.test(j.domanda_da_fare) && !/Rossi|000002/.test(r.ris) && r.mappa[j.studente.split(' ')[0]] === 'Rossi', 'conferma con dati oscurati ' + r.ris);
r = await str('togli_dallelenco', { dove: 'firme', matricola: '000002', conferma: true }, 'reqA'); v(JSON.parse(r.ris).serve_conferma, 'stesso messaggio: non elimina');
v((await env.DB.prepare("SELECT COUNT(*) AS n FROM registro WHERE lez = 'L1'").first()).n === 2, 'ancora 2 firme');
r = await str('togli_dallelenco', { dove: 'firme', matricola: '000002', conferma: true }, 'reqB'); v(JSON.parse(r.ris).eliminato && r.eventi.elimina, 'eliminato al messaggio dopo ' + r.ris);
v((await env.DB.prepare("SELECT COUNT(*) AS n FROM registro WHERE lez = 'L1'").first()).n === 1, 'una firma');
r = await str('firma_sul_computer', { dove: 'lezione', matricola: '000006' }); v(JSON.parse(r.ris).pronto && r.eventi.firmaQui.matricola === '000006', r.ris);
r = await str('firma_sul_computer', { dove: 'lezione', matricola: '000004' }); v(/ha già firmato/.test(JSON.parse(r.ris).errore), 'già firmato');
r = await str('aggiungi_al_contrappello', { matricole: ['000004'] }); v(JSON.parse(r.ris).risultati[0].esito === 'nessun_contrappello', 'senza contrappello');
// contrappello alle 10:40 (Roma 11:… ) → Anna è uscita alle 10:20 (prima): già in lista
await env.DB.prepare("INSERT INTO proprieta (k, v) VALUES ('CP_L1', ?)").bind(JSON.stringify([{ n: 1, inizio: ORA - MIN, m: 0 }])).run();
await env.DB.prepare("INSERT INTO registro (id, lez, ora, email, cognome, nome, matricola, firma, uscita) VALUES ('F6', 'L1', 1, 'giovanni_neri.000006@studenti.unifg.it', 'Neri', 'Giovanni', '000006', 'x', '')").run();
r = await str('aggiungi_al_contrappello', { matricole: ['000004', '000006', '000003', '000002', 'abc'] });
const es = JSON.parse(r.ris).risultati.map(y => y.esito); v(JSON.stringify(es) === JSON.stringify(['gia_in_lista_come_uscito', 'aggiunto', 'altro_gruppo', 'non_ha_firmato_il_link', 'matricola_non_valida']), r.ris);
r = await prof('elencoContrappello', ['L1', 1, true]); v(r.ok.firme.length === 1 && r.ok.firme[0].aggiunto && r.ok.usciti.length === 1, 'aggiunto dal professore nell\'elenco');
r = await str('elenco_contrappello', { numero: 1 }); v(JSON.parse(r.ris).rifirmati.length === 1, r.ris);
r = await str('firma_sul_computer', { dove: 'contrappello', matricola: '000006' }); v(/ha già rifirmato/.test(JSON.parse(r.ris).errore), 'già nel contrappello');
r = await str('collega_matricola_vecchia', { nuova: '000006', vecchia: '555556' }); v(JSON.parse(r.ris).fatto && /\.555556@unifg\.it|Email_/.test(r.ris), r.ris);
v((await env.DB.prepare("SELECT nuova FROM alias WHERE vecchia = '555556'").first()).nuova === '000006', 'alias dal prof');
r = await str('invia_link_ritardatari', { matricole: ['000006'] }); v(/non servono link personali/.test(JSON.parse(r.ris).errore), 'lezione con link normale');
r = await str('cancella_tutto', {}); v(/Strumento sconosciuto/.test(r.ris), 'sconosciuto');
// lezione solo QR: invito al ritardatario
r = (await prof('jarvisProfStrumento', ['LQ', 'invia_link_ritardatari', { matricole: ['000004', '000006', '000002'] }, 'r1', SALE])).ok;
const ris = JSON.parse(r.ris).risultati;
v(ris[0].esito === 'link_inviato' && ris[1].esito === 'link_inviato' && ris[2].esito === 'email_non_associata', r.ris.slice(0, 300));
const posta = (await env.DB.prepare("SELECT a, html FROM posta WHERE oggetto LIKE 'Firma la presenza%'").all()).results;
v(posta.length === 2 && posta.some(m => m.a === 'giovanni_neri.000006@studenti.unifg.it'), 'email già usata per firmare ' + posta.map(m => m.a).join(','));
r = (await prof('jarvisProfStrumento', ['LQ', 'invia_link_ritardatari', { matricole: ['000002'], anche_non_verificate: true }, 'r2', SALE])).ok; v(JSON.parse(r.ris).risultati[0].verificata === false, 'email costruita su conferma');
// il link personale: apre solo per il suo account
const tA = (posta.find(m => /anna_bianchi/.test(m.a)).html.match(/&t=([0-9a-z]+-[A-Za-z0-9_\-]{16})/) || [])[1];
const T = {};
for (const [k, e] of [['anna', 'anna_bianchi.000004@studenti.unifg.it'], ['mario', 'mario_rossi.000002@studenti.unifg.it']]) T[k] = await W.tesseraCrea({ segreto: SEG, stato: { gen: '0' } }, e, 'devdevdevdevdevdev00');
const pag = async (chi, a) => (await (await W.default.fetch(new Request('https://x.dev/', { method: 'POST', body: JSON.stringify({ fn: 'apri', a, t: T[chi], d: 'devdevdevdevdevdev00' }) }), env)).json());
r = await pag('anna', { l: 'LQ', t: tA }); v(r.ok && r.ok.qrEsito === 'ok' && r.ok.pass && JSON.parse(r.ok.pre).qr === 'ok', 'invito valido ' + JSON.stringify(r).slice(0, 200));
r = await pag('mario', { l: 'LQ', t: tA }); v(r.ok && r.ok.qrEsito === 'invito_altro' && !r.ok.pass, 'invito di un altro');
ORA += 5 * 3600 * 1000;
r = await pag('anna', { l: 'LQ', t: tA }); v(r.ok && r.ok.qrEsito === 'invito_scaduto', 'scaduto');
r = await prof('chiediJarvisProf', ['L1', []]); v(r.ok && r.ok.modello === 'antispam', 'riserva prof: messaggio vuoto = anti-spam come il foglio ' + JSON.stringify(r));
console.log('t_jprof ' + ok + '/' + (ok + no));
