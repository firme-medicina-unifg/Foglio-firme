// Prove del calendario sul Worker (cf13) con un University Planner finto
import { d1 } from './d1finto.mjs';
const W = await import('/tmp/w_test.mjs');
let ok = 0, no = 0; const v = (c, m) => { if (c) ok++; else { no++; console.log('NO: ' + m); } };
const FISSO = Date.parse('2026-12-09T10:00:00Z'); Date.now = () => FISSO;   // mercoledì, 11:00 a Roma
const MIN = 60000, ora = Date.now();
// eventi finti: in corso, tra 30 minuti, già finita oggi, annullata, domani, per gruppo
const ev = (nome, i, f, part, extra) => Object.assign({ nome, dataInizio: new Date(i).toISOString(), dataFine: new Date(f).toISOString(), aule: [{ descrizione: 'Aula A' }],
  docenti: [{ nome: 'MARIO', cognome: 'ROSSI' }], fattoreDiPartizione: part ? [{ partizioni: part.map(p => ({ codice: p === 'P' ? 'MATR\\PARI' : 'MATR\\DISP', descrizione: p === 'P' ? 'Matricole Pari' : 'Maricole Dispari' })) }] : [] }, extra || {});
let EVENTI = [
  ev('ANATOMIA UMANA I', ora - 20 * MIN, ora + 100 * MIN, ['P']),
  ev('FISIOLOGIA MEDICA 2 - FISIOLOGIA DEL SISTEMA NERVOSO', ora + 30 * MIN, ora + 150 * MIN, ['P', 'D']),
  ev('BIOCHIMICA', ora - 180 * MIN, ora - 60 * MIN, ['D']),
  ev('ISTOLOGIA', ora + 60 * MIN, ora + 120 * MIN, ['P'], { annullato: true }),
  ev('PATOLOGIA GENERALE', ora + 26 * 60 * MIN, ora + 28 * 60 * MIN, ['D'])
];
let chiamate = 0, giu = false;
globalThis.fetch = async (url, o) => {
  url = String(url); chiamate++;
  if (giu) return new Response('no', { status: 503 });
  if (url.includes('/Clienti/cercaPerDominio')) return new Response(JSON.stringify({ id: 'a'.repeat(24) }));
  if (url.includes('/Impegni/getImpegniCalendarioPubblico')) {
    const b = JSON.parse(o.body); const da = Date.parse(b.dataInizio), a = Date.parse(b.dataFine);
    if (b.clienteId !== 'a'.repeat(24) || b.linkCalendarioId !== '604a5c6d6a2747001c95a803') return new Response('[]', { status: 400 });
    return new Response(JSON.stringify(EVENTI.filter(e => Date.parse(e.dataInizio) >= da && Date.parse(e.dataInizio) <= a)));
  }
  return new Response('?', { status: 404 });
};
const env = { DB: d1() };
await W.default.fetch(new Request('https://x.dev/salute'), env);
await W.migraConta(env);
const OWNER = 'andrea.prova.000001@unifg.it', RAPP = 'rappr.prova.000003@studenti.unifg.it';
const stato = { pgen: '0', alias: {}, lez: {}, ts: Date.now(), attivo: true };
await env.DB.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)').run();
const ins = (k, x) => env.DB.prepare('INSERT OR REPLACE INTO conf (k, v) VALUES (?, ?)').bind(k, x).run();
await ins('segreto', 'segreto-di-prova-lungo-abbastanza'); await ins('stato', JSON.stringify(stato)); await ins('glob', JSON.stringify({ owner: OWNER })); await ins('chiave', 'k'.repeat(40));
await env.DB.prepare('INSERT INTO rappresentanti (email, nome) VALUES (?, ?)').bind(RAPP, 'R').run();
const c = { segreto: 'segreto-di-prova-lungo-abbastanza', stato };
const chiama = async (email, fn, a) => (await (await W.default.fetch(new Request('https://x.dev/v2', { method: 'POST', body: JSON.stringify({ fn, a: a || [], p: await W.passCreaAcc(c, email) }) }), env)).json());
const oggi = W.roma(ora).data;

// regole pure
v(W.stessaLezione('Anatomia', 'Anatomia umana I'), 'parte del nome');
v(W.stessaLezione('Fisiologia del sistema nervoso', 'Fisiologia medica 2 - Fisiologia del sistema nervoso'), 'dentro');
v(!W.stessaLezione('Lezione di chimica', 'Lezione di fisica'), 'parole generiche');
v(W.luned('2026-12-06') === '2026-11-30' && W.luned('2026-12-07') === '2026-12-07', 'lunedì');
v(new Date(W.romaMs('2026-12-07', 0, 0)).toISOString() === '2026-12-06T23:00:00.000Z', 'mezzanotte d\'inverno');
v(new Date(W.romaMs('2026-07-01', 8, 30)).toISOString() === '2026-07-01T06:30:00.000Z', 'ora legale');
const m = W.upMappa(EVENTI);
v(m.find(e => /Fisiologia/.test(e.n)).g === 'Entrambi' && m.find(e => e.n === 'Biochimica').g === 'Dispari' && m.find(e => /Anatomia/.test(e.n)).g === 'Pari', 'gruppi ' + JSON.stringify(m.map(e => e.g)));
v(m.find(e => e.n === 'Istologia').x === true && m[0].d === 'Mario Rossi' && m[0].a === 'Aula A', 'annullata, docente, aula');
v(m.find(e => /Fisiologia/.test(e.n)).n === 'Fisiologia medica 2 - Fisiologia del sistema nervoso', 'frase');

// settimana
let r = await chiama(OWNER, 'calendarioSettimana', [0]);
v(r.ok && r.ok.da === W.luned(oggi) && r.ok.eventi.length >= 4, JSON.stringify(r).slice(0, 300));
const prima = chiamate;
r = await chiama(OWNER, 'calendarioSettimana', [0]);
v(r.ok && chiamate === prima, 'copia di 2 ore: nessuna nuova chiamata');
// suggerimenti
r = await chiama(OWNER, 'suggerimentiLezione');
v(r.ok && r.ok.some(s => /Anatomia/.test(s.nome) && s.inCorso) && !r.ok.some(s => s.nome === 'Biochimica') && !r.ok.some(s => s.nome === 'Istologia'), JSON.stringify(r).slice(0, 400));
// gruppo
r = await chiama(OWNER, 'gruppoDaCalendario', ['Fisiologia', oggi]);
v(r.ok && r.ok.gruppo === 'Entrambi' && r.ok.aula === 'Aula A', JSON.stringify(r));
r = await chiama(OWNER, 'gruppoDaCalendario', ['Anatomia', oggi]); v(r.ok.gruppo === 'Pari', JSON.stringify(r));
r = await chiama(OWNER, 'gruppoDaCalendario', ['Chimica organica', oggi]); v(r.ok.gruppo === '', 'non trovata');

// creaLezione con il calendario
r = await chiama(OWNER, 'creaLezione', ['Anatomia', oggi, 'Pari']);
v(r.ok && r.ok.cal === true, 'in corso: si crea e ha il segno ' + JSON.stringify(r));
v((await env.DB.prepare('SELECT cal FROM lezioni WHERE id = ?').bind(r.ok.id).first()).cal === 'Anatomia umana i', 'cal salvato');
r = await chiama(OWNER, 'creaLezione', ['Fisiologia', oggi, 'Entrambi']);
v(r.err && /^Troppo presto: Fisiologia medica 2/.test(r.err) && /5 minuti prima/.test(r.err), 'troppo presto ' + JSON.stringify(r));
r = await chiama(OWNER, 'creaLezione', ['Biochimica', oggi, 'Dispari']);
v(r.err && /è già finita \(alle /.test(r.err), 'già finita ' + JSON.stringify(r));
r = await chiama(OWNER, 'creaLezione', ['Istologia', oggi, 'Pari']);
v(r.ok && !r.ok.cal, 'annullata: nome libero ' + JSON.stringify(r));
r = await chiama(OWNER, 'creaLezione', ['Fisiologia', oggi, 'Dispari']);
v(r.err && /Troppo presto/.test(r.err), 'gruppo dispari dentro una lezione in comune');
r = await chiama(OWNER, 'creaLezione', ['Laboratorio di inglese', oggi, 'Pari']);
v(r.ok && !r.ok.cal, 'nome libero');
// cf28: i rappresentanti solo lezioni del calendario
await ins('v2', '1');
r = await chiama(RAPP, 'creaLezione', ['Laboratorio di inglese', oggi, 'Pari']);
v(r.err && /solo le lezioni del calendario/.test(r.err), 'rappresentante: nome libero no ' + JSON.stringify(r));
r = await chiama(RAPP, 'creaLezione', ['Anatomia', oggi, 'Pari']);
v(r.ok && r.ok.cal === true, 'rappresentante: lezione del calendario sì ' + JSON.stringify(r));
await ins('v2', '');
const domani = W.roma(ora + 26 * 60 * MIN).data;
r = await chiama(OWNER, 'creaLezione', ['Patologia', domani, 'Dispari']);
v(r.err && /Troppo presto/.test(r.err) && (domani === oggi || /di quel giorno/.test(r.err)), 'domani ' + JSON.stringify(r));
// calendario giù: non si blocca nessuno (copie tolte)
await env.DB.prepare('DELETE FROM memoria').run(); giu = true;
r = await chiama(OWNER, 'creaLezione', ['Fisiologia', oggi, 'Entrambi']);
v(r.ok && !r.ok.cal, 'calendario giù: si crea ' + JSON.stringify(r).slice(0, 200));
r = await chiama(OWNER, 'calendarioSettimana', [0]); v(r.err === 'Non riesco a leggere il calendario di University Planner in questo momento.', 'errore chiaro');
r = await chiama(OWNER, 'provaCalendario'); v(r.ok && r.ok.ok === false && r.ok.predefinito, JSON.stringify(r));
giu = false;
// riapertura troppo presto: lezione Fisiologia creata col calendario giù, ora il calendario risponde
const idF = r && (await env.DB.prepare("SELECT id FROM lezioni WHERE nome = 'Fisiologia'").first()).id;
await env.DB.prepare('UPDATE lezioni SET aperta = 0, creata = ?, fino = ? WHERE id = ?').bind(Date.now() - 22 * MIN, Date.now() - 2 * MIN, idF).run();
r = await chiama(OWNER, 'impostaAperta', [idF, true]); v(r.err && /Troppo presto/.test(r.err), 'riapertura troppo presto ' + JSON.stringify(r));
// prova e salva calendario
r = await chiama(OWNER, 'provaCalendario'); v(r.ok && r.ok.ok && r.ok.lezioni >= 4 && r.ok.log.length >= 1, JSON.stringify(r));
r = await chiama(OWNER, 'salvaCalendario', ['https://example.com/x']); v(r.err && /University Planner/.test(r.err), 'link sbagliato');
r = await chiama(OWNER, 'salvaCalendario', ['https://unifg.prod.up.cineca.it/calendarioPubblico/linkCalendarioId=' + 'b'.repeat(24)]);
v(r.ok && r.ok.ok === false && !r.ok.predefinito, 'link nuovo (vuoto per il finto) ' + JSON.stringify(r));
r = await chiama(OWNER, 'salvaCalendario', ['']); v(r.ok && r.ok.ok && r.ok.predefinito, 'torna al predefinito');
await ins('v2', '1');
v((await chiama(RAPP, 'salvaCalendario', [''])).err === 'Solo il proprietario può farlo.', 'solo proprietario');
v((await chiama(RAPP, 'suggerimentiLezione')).ok, 'rappresentante: suggerimenti');
console.log('t_cal ' + ok + '/' + (ok + no));
