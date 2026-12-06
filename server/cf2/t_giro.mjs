// Prove cf18: lavori automatici (annullate dal calendario, pulizia dei 30 giorni con archivio, anno passato, sicurezza)
import { d1 } from './d1finto.mjs';
const W = await import('/tmp/w_test.mjs');
let ok = 0, no = 0; const v = (c, m) => { if (c) ok++; else { no++; console.log('NO: ' + m); } };
let ORA = Date.parse('2026-12-09T10:00:00Z'); Date.now = () => ORA;
const MIN = 60000, G = 86400000;
const g = (d, h) => Date.parse(d + 'T' + String(h - 1).padStart(2, '0') + ':00:00Z');
let EVENTI = [], giu = false;
globalThis.fetch = async (url, o) => {
  if (giu) return new Response('no', { status: 503 });
  if (String(url).includes('/Clienti/')) return new Response(JSON.stringify({ id: 'a'.repeat(24) }));
  return new Response(JSON.stringify(EVENTI));
};
const ev = (n, i, f, extra) => Object.assign({ nome: n, dataInizio: new Date(i).toISOString(), dataFine: new Date(f).toISOString(), fattoreDiPartizione: [{ partizioni: [{ codice: 'MATR\\PARI' }] }] }, extra || {});
const env = { DB: d1() };
await W.default.fetch(new Request('https://x.dev/salute'), env);
await W.migraConta(env);
await env.DB.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)').run();
const ins = (k, x) => env.DB.prepare('INSERT OR REPLACE INTO conf (k, v) VALUES (?, ?)').bind(k, x).run();
const conta = async t => (await env.DB.prepare('SELECT COUNT(*) AS n FROM ' + t).first()).n;
// prima dello scambio non fa niente
v(await W.giroAutomatico(env) === 'prima dello scambio: lo fa il foglio', 'ombra');
await ins('v2', '1');
await W.migra(env, { tab: 'studenti', pieno: true, righeJ: JSON.stringify([['000002', 'ROSSI', 'MARIO', 'Pari', 0], ['000004', 'BIANCHI', 'ANNA', 'Pari', 1]]) });
// lezioni: oggi del calendario (Anatomia), oggi libera (Inglese), 31 giorni fa con contrappello, 10 giorni fa, anno scorso (agosto)
const P = 'data:image/png;base64,x';
await W.migra(env, { tab: 'lezioni', pieno: true, righeJ: JSON.stringify([
  ['OGGI', 'Anatomia', '2026-12-09', ORA - 30 * MIN, 0, 'Pari', 'p@unifg.it', 0, ORA - 10 * MIN, 0, 'Anatomia umana', null],
  ['LIB', 'Inglese', '2026-12-09', ORA - 30 * MIN, 0, 'Pari', 'p@unifg.it', 0, ORA - 10 * MIN, 0, null, null],
  ['V31', 'Fisiologia', '2026-11-08', ORA - 31 * G, 0, 'Pari', 'p@unifg.it', 0, ORA - 31 * G, 0, 'Fisiologia', 'p@unifg.it'],
  ['V10', 'Chimica', '2026-11-29', ORA - 10 * G, 0, 'Pari', 'p@unifg.it', 0, ORA - 10 * G, 0, null, null],
  ['AGO', 'Biologia', '2026-08-20', ORA - 20 * G, 0, 'Pari', 'p@unifg.it', 0, ORA - 20 * G, 0, null, null]]) });
await W.migra(env, { tab: 'registro', pieno: true, righeJ: JSON.stringify([
  ['F1', 'OGGI', ORA, 'a', 'R', 'M', '000002', P, '', '', ''],
  ['F2', 'V31', ORA - 31 * G, 'a', 'R', 'M', '000002', P, '', '', ''], ['F3', 'V31', ORA - 31 * G, 'b', 'B', 'A', '000004', P, '10:00', '', ''], ['F4', 'V31', ORA - 31 * G, 'c', 'X', 'Y', '000099', P, '', '', ''],
  ['F5', 'V10', ORA - 10 * G, 'a', 'R', 'M', '000002', P, '', '', ''], ['F6', 'AGO', ORA - 20 * G, 'a', 'R', 'M', '000002', P, '', '', '']]) });
// contrappello della lezione di 31 giorni fa alle 10:30: Mario ha rifirmato, Anna era uscita alle 10:00, 000099 no
await env.DB.prepare("INSERT INTO proprieta (k, v) VALUES ('CP_V31', ?)").bind(JSON.stringify([{ n: 1, inizio: g('2026-11-08', 10) + 30 * MIN, fine: g('2026-11-08', 10) + 40 * MIN, m: 0 }])).run();
await env.DB.prepare("INSERT INTO rifirme_reg (id, lez, n, ora, matricola) VALUES ('R1', 'V31', 1, 1, '000002')").run();
await env.DB.prepare("INSERT INTO richieste (id, lez, inviata, stato) VALUES ('Q1', 'V31', 1, 'In attesa')").run();
await W.migra(env, { tab: 'archivio', pieno: true, righeJ: JSON.stringify([['VECCHIA', 'Storia', '2025-10-01', 'Pari', JSON.stringify({ '000002': '', '000777': '' }), 1], ['VUOTA', 'Arte', '2025-10-02', 'Pari', JSON.stringify({ '000777': '' }), 1], ['NUOVA', 'Arte', '2026-10-02', 'Pari', JSON.stringify({ '000777': '' }), 1]]) });
await env.DB.prepare('INSERT INTO sicurezza (quando, account, evento) VALUES (?, ?, ?), (?, ?, ?)').bind(ORA - 8 * G, 'x', 'vecchio', ORA - G, 'x', 'recente').run();
await env.DB.prepare("INSERT INTO memoria (k, v, scade) VALUES ('scaduta', '1', ?)").bind(ORA - 1).run();
// calendario di oggi: Anatomia annullata
EVENTI = [ev('ANATOMIA UMANA', g('2026-12-09', 10), g('2026-12-09', 12), { annullato: true }), ev('FISIOLOGIA', g('2026-12-09', 14), g('2026-12-09', 16))];
let r = await W.giroAutomatico(env);
v(r.annullate === 'nessuna annullata' && (await conta('lezioni')) === 3, 'primo controllo: si aspetta ' + JSON.stringify(r));
// pulizia del giorno
v(r.pulizia && r.pulizia.cancellate === 2 && r.pulizia.archivioTolte === 1, 'pulizia ' + JSON.stringify(r.pulizia));
const a31 = JSON.parse((await env.DB.prepare("SELECT presenze FROM archivio WHERE lez = 'V31'").first()).presenze);
v(JSON.stringify(a31) === JSON.stringify({ '000002': '', '000004': '10:00' }), 'presenze effettive nell\'archivio ' + JSON.stringify(a31));
v(!(await env.DB.prepare("SELECT 1 FROM lezioni WHERE id IN ('V31','AGO')").first()) && (await env.DB.prepare("SELECT 1 FROM lezioni WHERE id = 'V10'").first()), 'via le vecchie, resta quella di 10 giorni');
v(!(await env.DB.prepare("SELECT 1 FROM registro WHERE lez IN ('V31','AGO')").first()) && !(await env.DB.prepare("SELECT 1 FROM rifirme_reg WHERE lez = 'V31'").first()) && !(await env.DB.prepare("SELECT 1 FROM richieste WHERE lez = 'V31'").first()) && !(await env.DB.prepare("SELECT 1 FROM proprieta WHERE k = 'CP_V31'").first()), 'via firme, rifirme, richieste, contrappello');
v(JSON.stringify(JSON.parse((await env.DB.prepare("SELECT presenze FROM archivio WHERE lez = 'AGO'").first()).presenze)) === '{"000002":""}', 'agosto (anno passato) nell\'archivio, solo chi è negli elenchi');
v(JSON.parse((await env.DB.prepare("SELECT presenze FROM archivio WHERE lez = 'VECCHIA'").first()).presenze)['000777'] === undefined && !(await env.DB.prepare("SELECT 1 FROM archivio WHERE lez = 'VUOTA'").first()) && (await env.DB.prepare("SELECT 1 FROM archivio WHERE lez = 'NUOVA'").first()), 'archivio dell\'anno passato ripulito, quello di quest\'anno intatto');
v((await conta('sicurezza')) >= 2 && !(await env.DB.prepare("SELECT 1 FROM sicurezza WHERE evento = 'vecchio'").first()), 'sicurezza oltre 7 giorni');
v(!(await env.DB.prepare("SELECT 1 FROM memoria WHERE k = 'scaduta'").first()), 'memoria scaduta');
// secondo giro (5 minuti dopo): Anatomia annullata eliminata con la sua firma; la pulizia non si ripete
ORA += 5 * MIN;
r = await W.giroAutomatico(env);
v(r.annullate === 'eliminate: Anatomia' && r.pulizia === null, JSON.stringify(r));
v(!(await env.DB.prepare("SELECT 1 FROM lezioni WHERE id = 'OGGI'").first()) && !(await env.DB.prepare("SELECT 1 FROM registro WHERE lez = 'OGGI'").first()) && (await env.DB.prepare("SELECT 1 FROM lezioni WHERE id = 'LIB'").first()), 'annullata eliminata, quella libera resta');
v((await env.DB.prepare("SELECT 1 FROM sicurezza WHERE evento = 'Lezione annullata dal calendario'").first()), 'nel registro');
// calendario che torna normale tra un controllo e l'altro: non si elimina
await W.migra(env, { tab: 'lezioni', pieno: false, righeJ: JSON.stringify([['OGGI2', 'Fisiologia', '2026-12-09', ORA, 1, 'Pari', 'p@unifg.it', 0, ORA + 20 * MIN, 0, 'Fisiologia', null]]) });
EVENTI = [ev('FISIOLOGIA', g('2026-12-09', 14), g('2026-12-09', 16), { annullato: true })];
await W.giroAutomatico(env); ORA += 5 * MIN;
EVENTI = [ev('FISIOLOGIA', g('2026-12-09', 14), g('2026-12-09', 16))];
await W.giroAutomatico(env); ORA += 5 * MIN;
EVENTI = [ev('FISIOLOGIA', g('2026-12-09', 14), g('2026-12-09', 16), { annullato: true })];
r = await W.giroAutomatico(env);
v(r.annullate === 'nessuna annullata' && (await env.DB.prepare("SELECT 1 FROM lezioni WHERE id = 'OGGI2'").first()), 'serve due volte di fila ' + JSON.stringify(r));
// calendario giù o vuoto: non tocca niente
ORA += 5 * MIN; giu = true;
r = await W.giroAutomatico(env); v(r.annullate === 'calendario non raggiungibile', JSON.stringify(r));
giu = false; EVENTI = [];
ORA += 5 * MIN; r = await W.giroAutomatico(env); v(/non tocco niente/.test(r.annullate) && (await env.DB.prepare("SELECT 1 FROM lezioni WHERE id = 'OGGI2'").first()), 'calendario vuoto ' + JSON.stringify(r));
// tante lezioni vecchie: 30 per giro, poi si continua
const tante = []; for (let i = 0; i < 45; i++) tante.push(['T' + i, 'Vecchia ' + i, '2026-10-01', ORA - 60 * G, 0, 'Pari', '', 0, 0, 0, null, null]);
await W.migra(env, { tab: 'lezioni', pieno: false, righeJ: JSON.stringify(tante) });
ORA += G;
r = await W.giroAutomatico(env); v(r.pulizia && r.pulizia.cancellate === 30 && r.pulizia.ancora, 'primo blocco ' + JSON.stringify(r.pulizia));
r = await W.giroAutomatico(env); v(r.pulizia && r.pulizia.cancellate === 15 && !r.pulizia.ancora, 'secondo blocco ' + JSON.stringify(r.pulizia));
r = await W.giroAutomatico(env); v(r.pulizia === null, 'finita per oggi');
// elenchi vuoti: l'archivio degli anni passati non si tocca
await env.DB.prepare('DELETE FROM studenti').run();
await W.migra(env, { tab: 'archivio', pieno: false, righeJ: JSON.stringify([['X1', 'Storia', '2025-10-05', 'Pari', JSON.stringify({ '000555': '' }), 1]]) });
ORA += G; await W.giroAutomatico(env);
v((await env.DB.prepare("SELECT 1 FROM archivio WHERE lez = 'X1'").first()), 'elenchi vuoti: archivio intatto');
console.log('t_giro ' + ok + '/' + (ok + no));
