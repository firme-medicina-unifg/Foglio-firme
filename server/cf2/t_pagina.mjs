// Prove cf17: funzioni della pagina firme su D1 (presenze, uscita, richieste, feedback, tema, novità, matricola vecchia)
import { d1 } from './d1finto.mjs';
import { createHash } from 'node:crypto';
{ const d0 = crypto.subtle.digest.bind(crypto.subtle); crypto.subtle.digest = async (alg, data) => (String(alg).toUpperCase() === 'MD5' ? new Uint8Array(createHash('md5').update(Buffer.from(data)).digest()).buffer : d0(alg, data)); }
const W = await import('/tmp/w_test.mjs');
let ok = 0, no = 0; const v = (c, m) => { if (c) ok++; else { no++; console.log('NO: ' + m); } };
let ORA = Date.parse('2026-12-09T10:00:00Z'); Date.now = () => ORA;   // mercoledì 11:00 a Roma
const MIN = 60000, H = 3600000;
// calendario: Anatomia lun 7/12 9-11 (pari), mar 8/12 9-11 (pari), mer 9/12 10-12 (pari); Fisiologia lun 7/12 11-13 (entrambi); un esame (non conta)
const ev = (n, i, f, p, extra) => Object.assign({ nome: n, dataInizio: new Date(i).toISOString(), dataFine: new Date(f).toISOString(), fattoreDiPartizione: [{ partizioni: p.map(x => ({ codice: x === 'P' ? 'MATR\\PARI' : 'MATR\\DISP' })) }] }, extra || {});
const g = (d, h) => Date.parse(d + 'T' + String(h - 1).padStart(2, '0') + ':00:00Z');   // ora di Roma (inverno, UTC+1)
const EVENTI = [ev('ANATOMIA', g('2026-12-07', 9), g('2026-12-07', 11), ['P']), ev('ANATOMIA', g('2026-12-08', 9), g('2026-12-08', 11), ['P']), ev('ANATOMIA', g('2026-12-09', 10), g('2026-12-09', 12), ['P']),
  ev('FISIOLOGIA', g('2026-12-07', 11), g('2026-12-07', 13), ['P', 'D']), ev('ESAME DI ANATOMIA', g('2026-12-10', 9), g('2026-12-10', 11), ['P'])];
let chiamate = 0;
globalThis.fetch = async (url, o) => {
  url = String(url); chiamate++;
  if (url.includes('/Clienti/')) return new Response(JSON.stringify({ id: 'a'.repeat(24) }));
  const b = JSON.parse(o.body), da = Date.parse(b.dataInizio), a = Date.parse(b.dataFine);
  return new Response(JSON.stringify(EVENTI.filter(e => Date.parse(e.dataInizio) >= da && Date.parse(e.dataInizio) <= a)));
};
const env = { DB: d1() };
await W.default.fetch(new Request('https://x.dev/salute'), env);
await W.migraConta(env);
const OWNER = 'andrea.portesi.000001@unifg.it', SEG = 'segreto-di-prova-lungo-abbastanza';
await env.DB.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)').run();
const ins = (k, x) => env.DB.prepare('INSERT OR REPLACE INTO conf (k, v) VALUES (?, ?)').bind(k, x).run();
await ins('segreto', SEG); await ins('stato', JSON.stringify({ pgen: '0', alias: {} })); await ins('glob', JSON.stringify({ owner: OWNER, novita: { ultima: '12.5', storia: [] } })); await ins('chiave', 'k'.repeat(40)); await ins('v2', '1');
await W.migra(env, { tab: 'studenti', pieno: true, righeJ: JSON.stringify([['000002', 'ROSSI', 'MARIO', 'Pari', 0], ['000004', 'BIANCHI', 'ANNA', 'Pari', 1], ['000003', 'VERDI', 'LUCA', 'Dispari', 0], ['000006', 'NERI', 'GIOVANNI', 'Pari', 2]]) });
await env.DB.prepare('INSERT INTO rappresentanti (email, nome) VALUES (?, ?)').bind('rapp.r.000009@studenti.unifg.it', 'Rapp Uno').run();
const E = { mario: 'mario_rossi.000002@studenti.unifg.it', anna: 'anna_bianchi.000004@studenti.unifg.it', gio: 'giovanni_neri.555556@studenti.unifg.it', x: 'mario_bianchi.777777@studenti.unifg.it' };
const DEV = 'devdevdevdevdevdev00';
const T = {}; for (const k of Object.keys(E)) T[k] = await W.tesseraCrea({ segreto: SEG, stato: { gen: '0' } }, E[k], DEV);
const pag = async (chi, fn, a) => (await (await W.default.fetch(new Request('https://x.dev/', { method: 'POST', body: JSON.stringify({ fn, a, t: T[chi], d: DEV }) }), env)).json());
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
// lezioni: lun Anatomia (firmata da mario, uscita 10:30), lun Fisiologia (archivio: mario presente), mar Anatomia (mario assente), oggi Anatomia (aperta, non firmata), Inglese fuori calendario
await W.migra(env, { tab: 'lezioni', pieno: true, righeJ: JSON.stringify([
  ['L1', 'Anatomia', '2026-12-07', g('2026-12-07', 9), 0, 'Pari', 'p@unifg.it', 0, g('2026-12-07', 9) + 20 * MIN, 0, null, null],
  ['L2', 'Anatomia', '2026-12-08', g('2026-12-08', 9), 0, 'Pari', 'p@unifg.it', 0, g('2026-12-08', 9) + 20 * MIN, 0, null, null],
  ['L3', 'Anatomia', '2026-12-09', ORA - 5 * MIN, 1, 'Pari', 'p@unifg.it', 0, ORA + 15 * MIN, 0, null, null],
  ['L4', 'Inglese', '2026-12-08', g('2026-12-08', 14), 0, 'Pari', 'p@unifg.it', 0, g('2026-12-08', 14) + 20 * MIN, 0, null, null]]) });
await W.migra(env, { tab: 'registro', pieno: true, righeJ: JSON.stringify([['F1', 'L1', g('2026-12-07', 9), E.mario, 'ROSSI', 'MARIO', '000002', PNG, '10:30', 'd', 'i'], ['F2', 'L4', g('2026-12-08', 14), E.mario, 'ROSSI', 'MARIO', '000002', PNG, '', 'd', 'i']]) });
await W.migra(env, { tab: 'archivio', pieno: true, righeJ: JSON.stringify([['A1', 'Fisiologia', '2026-12-07', 'Entrambi', JSON.stringify({ '000002': '', '000003': '12:00' }), 1]]) });
// presenze di Mario
let r = await pag('mario', 'presenzeMie', []);
const an = r.ok && r.ok.materie.find(m => m.materia === 'Anatomia'), fi = r.ok && r.ok.materie.find(m => m.materia === 'Fisiologia'), ing = r.ok && r.ok.materie.find(m => m.materia === 'Inglese');
v(r.ok && r.ok.ok && r.ok.gruppo === 'Pari' && r.ok.da === '2026-09-01', JSON.stringify(r).slice(0, 200));
// Anatomia: totale 6 h; lun: uscita 10:30 → 1,5 h; mar: foglio, non firmato → assente; oggi: firme aperte → non conta ancora
v(an && an.oreTotali === 6 && an.oreSvolte === 4 && an.oreValide === 1.5 && an.assenze === 1 && an.uscitePrima === 1 && an.minutiUscite === 30 && an.perc === 25, 'anatomia ' + JSON.stringify(an));
v(fi && fi.oreTotali === 2 && fi.oreValide === 2 && fi.perc === 100, 'fisiologia dall\'archivio ' + JSON.stringify(fi));
v(ing && ing.fuoriCalendario && ing.lezioni === 1 && ing.presenzeLezioni === 1, 'inglese fuori calendario ' + JSON.stringify(ing));
v(!r.ok.materie.some(m => /Esame/i.test(m.materia)), 'esami esclusi');
const c1 = chiamate; await pag('mario', 'presenzeMie', []); v(chiamate === c1, 'calendario dell\'anno in memoria');
r = await pag('anna', 'presenzeMie', []); const an2 = r.ok.materie.find(m => m.materia === 'Anatomia');
v(an2.assenze === 2 && an2.oreValide === 0, 'anna assente ' + JSON.stringify(an2));
// contrappello finito: chi non ha rifirmato perde la presenza
await env.DB.prepare("INSERT INTO proprieta (k, v) VALUES ('CP_L2', ?)").bind(JSON.stringify([{ n: 1, inizio: g('2026-12-08', 10), fine: g('2026-12-08', 10) + 5 * MIN, m: 0 }])).run();
await W.migra(env, { tab: 'registro', pieno: false, righeJ: JSON.stringify([['F3', 'L2', g('2026-12-08', 9), E.anna, 'BIANCHI', 'ANNA', '000004', PNG, '', 'd', 'i']]) });
r = await pag('anna', 'presenzeMie', []); v(r.ok.materie.find(m => m.materia === 'Anatomia').assenze === 2, 'firmato ma non rifirmato = assente');
await env.DB.prepare("INSERT INTO rifirme_reg (id, lez, n, ora, email, cognome, nome, matricola) VALUES ('R1', 'L2', 1, 1, '', 'B', 'A', '000004')").run();
r = await pag('anna', 'presenzeMie', []); v(r.ok.materie.find(m => m.materia === 'Anatomia').assenze === 1, 'rifirmato = presente');
// stato e uscita
r = await pag('mario', 'statoFirma', [{ l: 'L3' }]); v(r.ok && !r.ok.firmato && r.ok.oggi, JSON.stringify(r));
r = await pag('mario', 'modificaUscita', [{ l: 'L3', uscita: '12:00' }]); v(r.err && /Non risulti ancora firmato/.test(r.err), 'uscita senza firma');
r = await pag('mario', 'modificaUscita', [{ l: 'L1', uscita: '12:00' }]); v(r.err && /solo il giorno della lezione/.test(r.err), 'altro giorno');
await W.migra(env, { tab: 'registro', pieno: false, righeJ: JSON.stringify([['F4', 'L3', ORA, E.mario, 'ROSSI', 'MARIO', '000002', PNG, '', 'd', 'i']]) });
r = await pag('mario', 'modificaUscita', [{ l: 'L3', uscita: '11:45' }]); v(r.ok && r.ok.uscita === '11:45', JSON.stringify(r));
r = await pag('mario', 'statoFirma', [{ l: 'L3' }]); v(r.ok.firmato && r.ok.uscita === '11:45', 'stato dopo');
r = await pag('mario', 'modificaUscita', [{ l: 'L3', uscita: '10:00' }]); v(r.err && /già passato/.test(r.err), 'passata');
await env.DB.prepare("INSERT INTO proprieta (k, v) VALUES ('CP_L3', ?)").bind(JSON.stringify([{ n: 1, inizio: ORA, m: 0 }])).run();
r = await pag('mario', 'modificaUscita', [{ l: 'L3', uscita: '' }]); v(r.err && /contrappello/.test(r.err), 'dopo il contrappello senza rifirma');
// contatti, tema, novità, incognito, conferma, calendario
r = await pag('mario', 'contattiAssistenza', []); v(r.ok && r.ok.contatti.length === 2 && r.ok.contatti[1].nome === 'Rapp Uno' && r.ok.contatto === OWNER, JSON.stringify(r));
r = await pag('mario', 'salvaTema', [{ j: '#AABBCC', b: 'rosso', ps: '3' }]); v(r.ok && r.ok.j === '#aabbcc' && !r.ok.b && r.ok.ps === '3', JSON.stringify(r));
r = await pag('mario', 'apri', { l: 'L3' }); v(JSON.parse(r.ok.pre).tema.j === '#aabbcc', 'tema nella pagina');
r = await pag('mario', 'segnaNovitaViste', ['firme']); v(r.ok === true, 'novità');
r = await pag('mario', 'apri', { l: 'L3' }); v(JSON.parse(r.ok.pre).novita.visto === true, 'novità viste nella pagina');
r = await pag('mario', 'segnalaIncognito', [{ l: 'L3' }]); v(r.ok === true && (await env.DB.prepare("SELECT 1 FROM sicurezza WHERE evento = 'Pagina aperta in incognito'").first()), 'incognito');
r = await pag('mario', 'mandaConferma', ['L3']); v(r.ok && r.ok.mail === false, 'conferma');
r = await pag('mario', 'calendarioSettimana', [0]); v(r.ok && r.ok.eventi.length === 5, 'calendario ' + JSON.stringify(r).slice(0, 100));
// feedback
r = await pag('mario', 'inviaFeedback', [{ tipo: 'Idea', messaggio: 'bello', voto: 5, l: 'L3' }]); v(r.ok, JSON.stringify(r));
r = await pag('mario', 'inviaFeedback', [{ tipo: 'Idea', messaggio: 'ancora' }]); v(r.err && /aspetta un minuto/.test(r.err), 'un minuto');
const fb = await env.DB.prepare('SELECT * FROM feedback').first(); v(fb.voto === '5' && fb.email === E.mario && /Anatomia del 9 dicembre 2026/.test(fb.lezione), JSON.stringify(fb));
v((await env.DB.prepare("SELECT COUNT(*) AS n FROM posta WHERE oggetto LIKE 'Nuovo messaggio%'").first()).n === 1, 'avviso al proprietario');
// richiesta
const rq = (chi, extra) => Object.assign({ l: 'L3', nome: 'Anna', cognome: 'Bianchi', matricola: '000004', firma: PNG, motivo: 'telefono scarico', idem: 'RQ' + chi + '0000000000' }, extra || {});
r = await pag('anna', 'inviaRichiesta', [rq('anna', { matricola: '000002' })]); v(r.err && /solo per te/.test(r.err), 'per conto di altri');
r = await pag('anna', 'inviaRichiesta', [rq('anna')]); v(r.ok, JSON.stringify(r));
r = await pag('anna', 'inviaRichiesta', [rq('anna')]); v(r.ok, 'stessa richiesta rimandata');
r = await pag('anna', 'inviaRichiesta', [rq('anna', { idem: 'RQanna2222222' })]); v(r.err && /appena inviato/.test(r.err), 'due minuti');
const rr = await env.DB.prepare('SELECT * FROM richieste').first(); v(rr.controllo === 'In elenco' && rr.stato === 'In attesa' && rr.cognome === 'Bianchi', JSON.stringify(rr).slice(0, 200));
r = await pag('mario', 'inviaRichiesta', [rq('mario', { nome: 'Mario', cognome: 'Rossi', matricola: '000002' })]); v(r.err && /già firmato/.test(r.err), 'già firmato');
// matricola vecchia (come nel foglio: senza collegamento non si ha la tessera, quindi si prova la funzione direttamente)
const X = (email) => ({ db: env.DB, c: { stato: { alias: {} } }, owner: OWNER, email });
v((await W.collegaMatricolaV2(X(E.x), E.x, '000006', 'Jarvis').catch(e => e.message)).match(/non corrisponde/), 'nome diverso');
r = await W.collegaMatricolaV2(X(E.gio), E.gio, '000006', 'Jarvis'); v(r.ok && !r.gia && r.nuova === '000006', JSON.stringify(r));
v((await env.DB.prepare("SELECT nuova FROM alias WHERE vecchia = '555556'").first()).nuova === '000006', 'alias salvato');
r = await W.collegaMatricolaV2(X(E.gio), E.gio, '000006', 'Jarvis'); v(r.ok && r.gia, 'già collegata');
v((await env.DB.prepare("SELECT COUNT(*) AS n FROM posta WHERE oggetto LIKE 'Matricola collegata%'").first()).n === 1, 'avviso al proprietario');
// dopo il collegamento Giovanni entra (dopo i 30 secondi della copia delle matricole vecchie) e la tessera vale
ORA += 31000;
r = await pag('gio', 'cercaMatricolaNuova', []); v(r.ok && r.ok.motivo === 'gia_collegata' && r.ok.nuova === '000006', JSON.stringify(r));
r = await pag('gio', 'presenzeMie', []); v(r.ok && r.ok.ok && r.ok.gruppo === 'Pari', 'presenze con la matricola collegata');
console.log('t_pagina ' + ok + '/' + (ok + no));
