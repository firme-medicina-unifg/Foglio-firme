// Prove cf21: riserva di Jarvis dal server (AI pubbliche finte), Jarvis dell'area riservata, note, novità, adminDati
import { d1 } from './d1finto.mjs';
import { createHash } from 'node:crypto';
{ const d0 = crypto.subtle.digest.bind(crypto.subtle); crypto.subtle.digest = async (alg, data) => (String(alg).toUpperCase() === 'MD5' ? new Uint8Array(createHash('md5').update(Buffer.from(data)).digest()).buffer : d0(alg, data)); }
const W = await import('/tmp/w_test.mjs');
let ok = 0, no = 0; const v = (c, m) => { if (c) ok++; else { no++; console.log('NO: ' + m); } };
let ORA = Date.parse('2026-12-09T10:00:00Z'); Date.now = () => ORA;
// AI pubbliche finte: OVH risponde 429 (piena), LLM7 risponde. Il copione decide cosa dice il modello.
let copione = [], visti = [], ovh = 429;
globalThis.fetch = async (url, o) => {
  url = String(url);
  if (url.includes('kepler.ai.cloud.ovh.net')) { visti.push('ovh'); return new Response('{}', { status: ovh }); }
  if (url.includes('kilo.ai')) { visti.push('kilo'); return new Response('{}', { status: 503 }); }
  if (url.includes('llm7.io') || url.includes('pollinations')) {
    const b = JSON.parse(o.body); visti.push('llm7:' + b.messages.length);
    const t = typeof copione[0] === 'function' ? copione.shift()(b) : copione.shift();
    return new Response(JSON.stringify({ choices: [{ message: { content: t || '' } }] }));
  }
  if (url.includes('wikipedia.org') && url.includes('list=search')) return new Response(JSON.stringify({ query: { search: [{ title: 'Università di Foggia', snippet: '<b>UNIFG</b>' }] } }));
  if (url.includes('wikipedia.org')) return new Response(JSON.stringify({ query: { pages: { 1: { extract: 'L\'Università di Foggia è…' } } } }));
  return new Response('[]', { status: 404 });
};
const env = { DB: d1() };
await W.default.fetch(new Request('https://x.dev/salute'), env);
await W.migraConta(env);
const OWNER = 'andrea.portesi.000001@unifg.it', RAPP = 'rapp.uno.000009@studenti.unifg.it', SEG = 'segreto-di-prova-lungo-abbastanza';
const stato = { pgen: '0', alias: {} };
await env.DB.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)').run();
const ins = (k, x) => env.DB.prepare('INSERT OR REPLACE INTO conf (k, v) VALUES (?, ?)').bind(k, x).run();
await ins('segreto', SEG); await ins('stato', JSON.stringify(stato)); await ins('glob', JSON.stringify({ owner: OWNER, novita: {} })); await ins('chiave', 'k'.repeat(40)); await ins('v2', '1');
await env.DB.prepare('INSERT INTO rappresentanti (email, nome) VALUES (?, ?)').bind(RAPP, 'Uno Rapp').run();
await W.migra(env, { tab: 'studenti', pieno: true, righeJ: JSON.stringify([['000002', 'ROSSI', 'MARIO', 'Pari', 0], ['000004', 'BIANCHI', 'ANNA', 'Pari', 1], ['000009', 'RAPP', 'UNO', 'Dispari', 0]]) });
await W.migra(env, { tab: 'lezioni', pieno: true, righeJ: JSON.stringify([['L1', 'Anatomia', '2026-12-09', ORA - 5 * 60000, 1, 'Pari', 'mario.verdi@unifg.it', 0, ORA + 15 * 60000, 0, null, null]]) });
await W.migra(env, { tab: 'registro', pieno: true, righeJ: JSON.stringify([['F2', 'L1', ORA, 'mario_rossi.000002@studenti.unifg.it', 'ROSSI', 'MARIO', '000002', 'x', '', '', '']]) });
const T = await W.tesseraCrea({ segreto: SEG, stato: { gen: '0' } }, 'mario_rossi.000002@studenti.unifg.it', 'devdevdevdevdevdev00');
const pag = async (fn, a) => (await (await W.default.fetch(new Request('https://x.dev/', { method: 'POST', body: JSON.stringify({ fn, a, t: T, d: 'devdevdevdevdevdev00' }) }), env)).json());
const area = async (fn, a, email) => (await (await W.default.fetch(new Request('https://x.dev/v2', { method: 'POST', body: JSON.stringify({ fn, a: a || [], p: await W.passCreaAcc({ segreto: SEG, stato }, email || RAPP) }) }), env)).json());
// riserva studenti: risposta pronta, poi AI con uno strumento e un dato oscurato
let r = await pag('chiediJarvis', ['L1', [{ r: 'user', t: 'ho firmato?' }], {}]); v(r.ok.modello === 'pronta' && /Sì, la tua firma/.test(r.ok.testo), 'ho firmato? senza AI');
let sistemaVisto = '';
copione = [b => { sistemaVisto = b.messages[0].content + b.messages[1].content; return '<<STRUMENTO>>{"nome":"cambia_orario_uscita","args":{"orario":"12:30"}}'; },
  b => { const ris = b.messages[b.messages.length - 1].content; return /"fatto":true/.test(ris) ? 'Fatto! Ora la tua uscita è alle 12:30, ' + (ris.match(/Nome_\d{4}/) || [''])[0] + '.' : 'errore'; }];
visti = [];
r = await pag('chiediJarvis', ['L1', [{ r: 'user', t: 'esco alle 12 e mezza, sono Mario Rossi' }], {}]);
v(r.ok && r.ok.ok && /12:30/.test(r.ok.testo) && r.ok.eventi.uscita === '12:30' && /^llm7:/.test(r.ok.modello), JSON.stringify(r).slice(0, 300));
v(visti[0] === 'ovh' && !/Rossi|000002|mario_rossi/.test(sistemaVisto), 'OVH pieno → si passa oltre; all\'AI niente dati veri ' + visti.join(','));
v((await env.DB.prepare("SELECT uscita FROM registro WHERE id = 'F2'").first()).uscita === '12:30', 'uscita scritta davvero');
visti = []; copione = ['Ciao di nuovo'];
r = await pag('chiediJarvis', ['L1', [{ r: 'user', t: 'come funziona il contrappello?' }], {}]); v(r.ok.ok && visti[0] !== 'ovh', 'OVH pieno saltato per un minuto ' + visti.join(','));
v((await env.DB.prepare("SELECT v FROM memoria WHERE k = 'pub_ok'").first()).v.indexOf('llm7') === 0, 'ricorda chi ha risposto');
copione = ['Risposta [[IMPARA: L\'aula 5 è al secondo piano del plesso nuovo.]]'];
r = await pag('chiediJarvis', ['L1', [{ r: 'user', t: 'dove è l\'aula 5?' }], {}]); v(r.ok.ok && r.ok.testo === 'Risposta', 'tag IMPARA tolto ' + JSON.stringify(r));
v((await env.DB.prepare("SELECT stato FROM impara WHERE testo LIKE '%aula 5%'").first()).stato === 'Da approvare', 'nota da approvare');
copione = ['<<STRUMENTO>>{"nome":"rompi","args":{}', '<<STRUMENTO>>{"nome":"rompi"}', '', '', '', '', '', '', '', ''];
r = await pag('chiediJarvis', ['L1', [{ r: 'user', t: 'boh qualcosa di strano' }], {}]); v(r.ok && r.ok.ok === false, 'tutte le AI rotte: ok false ' + JSON.stringify(r));
// riserva prof
copione = ['<<STRUMENTO>>{"nome":"stato_lezione","args":{}}', b => /"firme":1/.test(b.messages[b.messages.length - 1].content) ? 'Ha 1 firma su 2 iscritti.' : 'no'];
r = await area('chiediJarvisProf', ['L1', [{ r: 'user', t: 'quante firme?' }]], 'mario.verdi@unifg.it'); v(r.ok && r.ok.ok && r.ok.testo === 'Ha 1 firma su 2 iscritti.', JSON.stringify(r));
// Jarvis dell'area riservata (strada del dispositivo)
r = await area('jarvisAdminPrepara', [[{ r: 'user', t: 'chi manca ad Anatomia?' }], 'abcdef0123456789abcd', false]);
v(r.ok && /area riservata/.test(r.ok.sis) && !/Uno Rapp|Rapp Uno/.test(r.ok.sis) && r.ok.nomi.indexOf('ricorda') >= 0, JSON.stringify(r).slice(0, 200));
r = await area('jarvisAdminStrumento', ['dettaglio_lezione', { lezione: 'anatomia' }, 'abcdef0123456789abcd', ['chi manca?']]);
const det = r.ok && JSON.parse(r.ok.ris); v(det && det.presenti === 1 && det.assenti.length === 1 && !/Bianchi|000004/.test(r.ok.ris) && Object.values(r.ok.mappa).includes('Bianchi'), r.ok && r.ok.ris);
r = await area('jarvisAdminStrumento', ['presenze_studente', { studente: '000002' }, 'abcdef0123456789abcd', []]); v(JSON.parse(r.ok.ris).presenze === 1, r.ok.ris);
r = await area('jarvisAdminStrumento', ['apri_pagina', { url: 'https://evil.example.com/x' }, 's', ['leggi questo']]); v(/non lo apro/.test(JSON.parse(r.ok.ris).errore), 'sito non scritto nella chat');
r = await area('jarvisAdminStrumento', ['cerca_wikipedia', { query: 'unifg' }, 's', []]); v(JSON.parse(r.ok.ris).riassunto_primo_risultato.indexOf('Foggia') > 0, 'wikipedia');
r = await area('jarvisAdminStrumento', ['ricorda', { cosa: 'Il ricevimento della segreteria è il lunedì.' }, 's', ['che tempo fa']]); v(/esplicitamente/.test(JSON.parse(r.ok.ris).errore), 'ricorda solo su richiesta');
r = await area('jarvisAdminStrumento', ['ricorda', { cosa: 'Il ricevimento della segreteria è il lunedì.' }, 's', ['ricorda che il ricevimento della segreteria è il lunedì']]); v(JSON.parse(r.ok.ris).fatto, 'ricordato');
r = await area('jarvisAdminStrumento', ['stato_sito', {}, 's', []]); v(/server cf\d+/.test(JSON.parse(r.ok.ris).versione), r.ok.ris.slice(0, 120));
// riserva dell'area
copione = ['<<STRUMENTO>>{"nome":"elenco_lezioni","args":{}}', b => /Anatomia/.test(b.messages[b.messages.length - 1].content) ? 'C\'è Anatomia.' : 'no'];
r = await area('chiediJarvisAdmin', [[{ r: 'user', t: 'che lezioni ci sono?' }]]); v(r.ok && r.ok.ok && r.ok.testo === 'C\'è Anatomia.', JSON.stringify(r));
// note da approvare
r = await area('imparaElenco'); const nota = r.ok.find(y => /aula 5/.test(y.testo)); v(r.ok[0].stato === 'Da approvare' && nota, 'elenco: prima quelle da approvare');
r = await area('imparaSegna', [nota.id, true]); v(r.ok.find(y => y.id === nota.id).stato === 'Approvata' && r.ok.find(y => y.id === nota.id).da === RAPP, 'approvata');
r = await pag('pacchettoJarvis', ['L1', {}]); v(/aula 5 è al secondo piano/.test(r.ok.sis) && /ricevimento della segreteria/.test(r.ok.sis), 'le note approvate arrivano subito a Jarvis');
v((await area('imparaAggiungi', ['L\'insulina abbassa la glicemia nel sangue.'])).err, 'medicina rifiutata');
r = await area('imparaElimina', [nota.id]); v(!r.ok.some(y => y.id === nota.id), 'eliminata');
// novità, adminDati
r = await area('adminDati'); v(r.ok.ai.configurata && r.ok.novita && r.ok.novita.versione === '12.5' && r.ok.novita.storia.length > 0 && !r.ok.novita.visto && r.ok.nomi[RAPP] === 'Uno Rapp' && r.ok.emailRimaste === null, JSON.stringify(r.ok).slice(0, 300));
v((await area('segnaNovitaViste', ['admin'])).ok === true && (await area('adminDati')).ok.novita.visto, 'novità viste');
// il postino comunica le email rimaste
await W.default.fetch(new Request('https://x.dev/sync', { method: 'POST', headers: { 'x-chiave': 'k'.repeat(40) }, body: JSON.stringify({ op: 'posta', max: 5, rimaste: 1234 }) }), env);
v((await area('adminDati')).ok.emailRimaste === 1234, 'email rimaste dal postino');
v((await area('salvaChiaveAI', ['x'], OWNER)).err && (await area('creaPaginaVeloce', [], OWNER)).err, 'impostazioni di Google: messaggio chiaro');
console.log('t_riserva ' + ok + '/' + (ok + no));
