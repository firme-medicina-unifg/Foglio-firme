// Prove dell'area riservata sul Worker (cf12, /v2) sopra il D1 finto
import { d1 } from './d1finto.mjs';
const W = await import('/tmp/w_test.mjs');
const env = { DB: d1() };
let ok = 0, no = 0; const v = (c, m) => { if (c) ok++; else { no++; console.log('NO: ' + m); } };
const OWNER = 'andrea.prova.000001@unifg.it', RAPP = 'rappr.prova.000003@studenti.unifg.it', ALTRO = 'stud.x.000005@studenti.unifg.it';
await W.default.fetch(new Request('https://x.dev/salute'), env);   // niente: serve solo per prepara
await W.migraConta(env);
const stato = { pgen: '0', alias: {}, lez: {}, ts: Date.now(), attivo: true };
const ins = (k, v) => env.DB.prepare('INSERT OR REPLACE INTO conf (k, v) VALUES (?, ?)').bind(k, v).run();
await env.DB.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)').run();
await ins('segreto', 'segreto-di-prova-lungo-abbastanza'); await ins('stato', JSON.stringify(stato)); await ins('glob', JSON.stringify({ owner: OWNER })); await ins('chiave', 'k'.repeat(40));
const c = { segreto: 'segreto-di-prova-lungo-abbastanza', stato: stato };
const pass = async e => W.passCreaAcc(c, e);
await env.DB.prepare('INSERT INTO rappresentanti (email, nome) VALUES (?, ?)').bind(RAPP, 'R').run();
const st = [['000002', 'ROSSI', 'MARIO', 'Pari', 0], ['000004', 'BIANCHI', 'ANNA', 'Pari', 1], ['000001', 'VERDI', 'LUCA', 'Dispari', 0], ['000003', 'NERI', 'GIO', 'Dispari', 1]];
await W.migra(env, { tab: 'studenti', pieno: true, righeJ: JSON.stringify(st) });
const chiama = async (email, fn, a) => (await (await W.default.fetch(new Request('https://x.dev/v2', { method: 'POST', body: JSON.stringify({ fn, a: a || [], p: email ? await pass(email) : 'xx' }) }), env)).json());
// accesso
v((await chiama('', 'adminDati')).codice === 'ACCESSO_SCADUTO', 'senza pass');
v((await chiama(RAPP, 'adminDati')).codice === 'V2_OMBRA', 'ombra: rappresentante fuori');
let r = await chiama(OWNER, 'adminDati');
v(r.ok && r.ok.sonoProprietario && r.ok.iscritti.Pari === 2 && r.ok.lezioni.length === 0, JSON.stringify(r).slice(0, 300));
v((await chiama(OWNER, 'nonEsiste')).codice === 'V2_MANCA', 'funzione mancante');
// crea
const oggi = new Date().toISOString().slice(0, 10);
r = await chiama(OWNER, 'creaLezione', ['Anatomia  umana', oggi, 'pari', false, 'a'.repeat(20)]);
v(r.ok && r.ok.id === 'a'.repeat(20) && r.ok.aperta && r.ok.fino > Date.now(), JSON.stringify(r));
const id = r.ok.id;
r = await chiama(OWNER, 'creaLezione', ['Anatomia umana', oggi, 'pari', false, id]);
v(r.ok && r.ok.id === id && (await env.DB.prepare('SELECT COUNT(*) AS n FROM lezioni').first()).n === 1, 'stessa lezione due volte');
v((await chiama(OWNER, 'creaLezione', ['', oggi, 'pari'])).err, 'nome vuoto');
v((await chiama(OWNER, 'creaLezione', ['=HYPERLINK()', oggi, 'pari'])).ok, 'formula');
v((await env.DB.prepare("SELECT nome FROM lezioni WHERE nome LIKE '%HYPER%'").first()).nome[0] === "'", 'testo sicuro');
// interruttore
r = await chiama(OWNER, 'impostaAperta', [id, false]);
v(r.err && /bloccate aperte/.test(r.err), 'chiusura bloccata ' + JSON.stringify(r));
await env.DB.prepare('UPDATE lezioni SET creata = ?, fino = ? WHERE id = ?').bind(Date.now() - 25 * 60000, Date.now() - 5 * 60000, id).run();
r = await chiama(OWNER, 'impostaAperta', [id, false]);
v(r.ok && !r.ok.aperta && r.ok.puoRiaprire, 'chiusa ' + JSON.stringify(r));
r = await chiama(OWNER, 'impostaAperta', [id, true]);
v(r.ok && r.ok.aperta && r.ok.riaperture === 1 && !r.ok.puoRiaprire === false, 'riaperta ' + JSON.stringify(r));
await env.DB.prepare('UPDATE lezioni SET fino = ?, aperta = 1 WHERE id = ?').bind(Date.now() - 1000, id).run();
r = await chiama(OWNER, 'impostaAperta', [id, true]);
v(r.err === 'Le firme di questa lezione sono già state riaperte una volta: non si possono riaprire più.', 'seconda riapertura ' + JSON.stringify(r));
// firme
await W.migra(env, { tab: 'registro', pieno: true, righeJ: JSON.stringify([['F1', id, Date.now(), 'm.r.000002@studenti.unifg.it', 'ROSSI', 'MARIO', '000002', 'data:x', '', 'd', 'i']]) });
await W.migra(env, { tab: 'richieste', pieno: true, righeJ: JSON.stringify([['R1', id, Date.now(), 'a.b.000004@studenti.unifg.it', 'BIANCHI', 'ANNA', '000004', 'telefono morto', 'data:y', 'In attesa', 'ok', '']]) });
r = await chiama(OWNER, 'firmeLezione', [id]);
v(r.ok && r.ok.firme.length === 1 && r.ok.firme[0].cognome === 'Rossi' && r.ok.assenti.length === 1 && r.ok.assenti[0].matricola === '000004' && r.ok.richieste.length === 1 && r.ok.iscritti === 2, JSON.stringify(r).slice(0, 400));
v(r.ok.lezione.link === '' , 'link nascosto finché manca il professore');
r = await chiama(OWNER, 'adminDati');
v(r.ok.lezioni.find(l => l.id === id).firme === 1 && r.ok.richiesteAttesa === 1, 'conteggi');
r = await chiama(OWNER, 'richiesteTutte');
v(r.ok.length === 1 && r.ok[0].lezione.nome === 'Anatomia umana', JSON.stringify(r).slice(0, 200));
r = await chiama(OWNER, 'eliminaFirma', ['F1']);
v(r.ok === true && (await env.DB.prepare('SELECT COUNT(*) AS n FROM registro').first()).n === 0, 'firma eliminata');
// lezione del calendario: non si elimina
await env.DB.prepare("UPDATE lezioni SET cal = 'Anatomia Umana I' WHERE id = ?").bind(id).run();
r = await chiama(OWNER, 'eliminaLezione', [id]);
v(r.err && /calendario/.test(r.err), 'calendario protetto');
await env.DB.prepare('UPDATE lezioni SET cal = NULL WHERE id = ?').bind(id).run();
r = await chiama(OWNER, 'eliminaLezione', [id]);
v(r.ok && r.ok.nome === 'Anatomia umana' && (await env.DB.prepare('SELECT COUNT(*) AS n FROM richieste').first()).n === 0, 'lezione eliminata');
// scambio fatto: anche i rappresentanti; gli altri no
await ins('v2', '1');
v((await chiama(RAPP, 'adminDati')).ok, 'rappresentante dopo lo scambio');
v((await chiama(ALTRO, 'adminDati')).codice === 'NON_ADMIN', 'studente fuori');
console.log(ok + '/' + (ok + no));
// --- feedback, richieste, impostazioni ---
await ins('v2', '');
await W.migra(env, { tab: 'feedback', pieno: true, righeJ: JSON.stringify([['FB1', '', 1, 'Idea', 'ciao', 'x@unifg.it', 'L', 'Nuovo', '4'], ['FB2', '', 2, 'Bug', 'no', 'y@unifg.it', 'L', 'Letto', '']]) });
r = await chiama(OWNER, 'notificheAdmin'); v(r.ok.fb === 1 && r.ok.req === 0, JSON.stringify(r));
r = await chiama(OWNER, 'feedbackElenco'); v(r.ok.length === 2 && r.ok[0].id === 'FB2' && r.ok[1].voto === 4, JSON.stringify(r));
await chiama(OWNER, 'segnaFeedback', ['FB1', true]); r = await chiama(OWNER, 'notificheAdmin'); v(r.ok.fb === 0, 'letto');
v((await chiama(OWNER, 'segnaFeedback', ['ZZ', true])).err, 'feedback inesistente');
await chiama(OWNER, 'eliminaFeedback', ['FB2']); v((await chiama(OWNER, 'feedbackElenco')).ok.length === 1, 'feedback eliminato');
const id2 = (await chiama(OWNER, 'creaLezione', ['Fisiologia', oggi, 'entrambi'])).ok.id;
await W.migra(env, { tab: 'richieste', pieno: true, righeJ: JSON.stringify([['R2', id2, 5, 'a.b.000004@studenti.unifg.it', 'bianchi', 'anna', '000004', 'm', 'data:f', 'In attesa', '', '11:30'], ['R3', id2, 6, 'z@unifg.it', 'Z', 'Z', '000004', 'm', '', 'In attesa', '', '']]) });
r = await chiama(OWNER, 'approvaRichiesta', ['R2']); v(r.ok && r.ok.mail, JSON.stringify(r));
const f2 = await env.DB.prepare('SELECT * FROM registro WHERE lez = ?').bind(id2).first(); v(f2 && f2.cognome === 'Bianchi' && f2.uscita === '11:30', JSON.stringify(f2));
r = await chiama(OWNER, 'approvaRichiesta', ['R3']); v(r.err && /già firmato/.test(r.err), 'doppione');
v((await env.DB.prepare("SELECT stato FROM richieste WHERE id = 'R3'").first()).stato === 'Già firmato', 'segnata già firmato');
v((await chiama(OWNER, 'approvaRichiesta', ['R2'])).err, 'già gestita');
r = await chiama(OWNER, 'salvaAmministratori', [[RAPP, 'nuovo.rapp.000007@studenti.unifg.it', OWNER]]); v(r.ok && r.ok.length === 2, JSON.stringify(r));
v((await chiama(OWNER, 'salvaAmministratori', [['x@gmail.com']])).err, 'gmail no');
r = await chiama(OWNER, 'salvaWhatsapp', ['333 1234567']); v(r.ok === '393331234567', JSON.stringify(r));
r = await chiama(OWNER, 'registroSicurezza'); v(r.ok.some(s => s.evento === 'Eliminazione rifiutata'), 'registro');
await ins('v2', '1');
v((await chiama(RAPP, 'salvaWhatsapp', ['1'])).err === 'Solo il proprietario può farlo.', 'solo proprietario');
console.log('totale ' + ok + '/' + (ok + no));
