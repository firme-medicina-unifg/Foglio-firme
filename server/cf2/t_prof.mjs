// Prove cf15: area del professore sul Worker
import { d1 } from './d1finto.mjs';
const W = await import('/tmp/w_test.mjs');
let ok = 0, no = 0; const v = (c, m) => { if (c) ok++; else { no++; console.log('NO: ' + m); } };
let ORA = Date.parse('2026-12-09T10:00:00Z'); Date.now = () => ORA;   // mercoledì 11:00 a Roma
const MIN = 60000;
globalThis.fetch = async () => new Response('[]', { status: 503 });   // calendario giù: nessun blocco
const env = { DB: d1() };
await W.default.fetch(new Request('https://x.dev/salute'), env);
await W.migraConta(env);
const OWNER = 'andrea.portesi.000001@unifg.it', RAPP = 'rappr.prova.000003@studenti.unifg.it', PROF = 'mario.rossi@unifg.it', ALTRO = 'luigi.verdi@unifg.it';
const stato = { pgen: '0', alias: { '900002': '000002' }, lez: {}, ts: Date.now(), attivo: true };
await env.DB.prepare('CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT)').run();
const ins = (k, x) => env.DB.prepare('INSERT OR REPLACE INTO conf (k, v) VALUES (?, ?)').bind(k, x).run();
await ins('segreto', 'segreto-di-prova-lungo-abbastanza'); await ins('stato', JSON.stringify(stato)); await ins('glob', JSON.stringify({ owner: OWNER })); await ins('chiave', 'k'.repeat(40));
await env.DB.prepare('INSERT INTO rappresentanti (email, nome) VALUES (?, ?)').bind(RAPP, 'R').run();
await W.migra(env, { tab: 'studenti', pieno: true, righeJ: JSON.stringify([['000002', 'ROSSI', 'MARIO', 'Pari', 0], ['000004', 'BIANCHI', 'ANNA', 'Pari', 1], ['000006', 'BIANCHI', 'LUCA', 'Pari', 2], ['000001', 'VERDI', 'LUCA', 'Dispari', 0]]) });
const c = { segreto: 'segreto-di-prova-lungo-abbastanza', stato };
const chiama = async (email, fn, a) => (await (await W.default.fetch(new Request('https://x.dev/v2', { method: 'POST', body: JSON.stringify({ fn, a: a || [], p: await W.passCreaAcc(c, email) }) }), env)).json());
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
await ins('v2', '1');   // per provare anche i professori (dopo lo scambio)
const oggi = W.roma(ORA).data;
const id = (await chiama(OWNER, 'creaLezione', ['Anatomia', oggi, 'Pari'])).ok.id;
// accesso
let r = await chiama(PROF, 'profDati', [id]); v(r.codice === 'NON_PROF', 'senza area: no ' + JSON.stringify(r));
await env.DB.prepare('UPDATE lezioni SET prof = ? WHERE id = ?').bind(PROF, id).run();
r = await chiama(PROF, 'apriProf', [id]);
v(r.ok && r.ok.l === id && JSON.parse(r.ok.pre).saluto === 'Gentile Prof./Prof.ssa Mario Rossi,' && r.ok.titolo === 'Area del professore · Anatomia', JSON.stringify(r).slice(0, 300));
v((await chiama(ALTRO, 'apriProf', [id])).codice === 'NON_PROF', 'altro prof');
v((await chiama(RAPP, 'profDati', [id])).codice === 'NON_PROF', 'rappresentante: no area prof');
v((await chiama(OWNER, 'profDati', [id])).ok, 'proprietario sì');
v((await chiama(PROF, 'adminDati')).codice === 'NON_ADMIN', 'prof non entra nell\'area riservata');
r = await chiama(PROF, 'profDati', [id]);
const pd = r.ok;
v(pd.iscritti === 3 && pd.firme === 0 && pd.restanti === 1 && pd.cpDa === pd.ora - 0 + 10 * MIN - (pd.ora - (ORA)) && pd.qrPronto.codici.length === 42 && pd.qrPronto.base === 'https://x.dev/?f=AKfycbyMDpKsNIQHZ7FkmWdZuUFmAM0nVY86Nu1LbCH1PC0gcWp-Ks4Hh7GDWhcgrWWxZx1J-A&l=' + id + '&q=' && pd.qrProntoCp.base.endsWith('&c=1&q=') && pd.invioA === PROF, JSON.stringify(pd).slice(0, 500));
// i codici del QR sono quelli che la firma accetta
const [passo, cod] = pd.qrPronto.codici[1];
v(await W.qrOk(c, id, cod, ORA), 'codice QR valido per la firma');
// firma qui
r = await chiama(PROF, 'profFirmaQui', [id, { matricola: '000002', firma: PNG }]); v(r.ok && r.ok.studente === 'Rossi Mario', JSON.stringify(r));
r = await chiama(PROF, 'profFirmaQui', [id, { matricola: '900002', firma: PNG }]); v(r.err && /ha già firmato/.test(r.err), 'matricola vecchia = stessa persona ' + JSON.stringify(r));
r = await chiama(PROF, 'profFirmaQui', [id, { matricola: '000001', firma: PNG }]); v(r.err === 'La matricola 000001 è del gruppo dispari: questa lezione è per il gruppo pari.', JSON.stringify(r));
r = await chiama(PROF, 'profFirmaQui', [id, { nomeIntero: 'Bianchi', firma: PNG }]); v(r.err && /nome e cognome/.test(r.err), 'solo cognome');
r = await chiama(PROF, 'profFirmaQui', [id, { nomeIntero: 'anna bianchi', firma: PNG, uscita: '11.30' }]); v(r.ok && r.ok.uscita === '11:30', JSON.stringify(r));
r = await chiama(PROF, 'profFirmaQui', [id, { nomeIntero: 'Luca Bianchi', firma: PNG, uscita: '10:00' }]); v(r.err && /già passato/.test(r.err), 'uscita passata');
r = await chiama(PROF, 'profFirmaQui', [id, { nomeIntero: 'Luca Bianchi', firma: 'x' }]); v(r.err && /Manca la firma/.test(r.err), 'senza firma');
await W.migra(env, { tab: 'registro', pieno: false, righeJ: JSON.stringify([['T1', id, ORA - MIN, 'luca.bianchi.000006@studenti.unifg.it', 'BIANCHI', 'LUCA', '000006', PNG, '', 'd', 'i']]) }).catch(() => {});
v((await env.DB.prepare('SELECT COUNT(*) AS n FROM registro WHERE lez = ?').bind(id).first()).n === 3, 'tre firme');
// firme dal vivo
r = await chiama(PROF, 'profFirme', [id, [], true]);
v(r.ok && r.ok.firme.length === 3 && r.ok.firme.every(f => f.firma === PNG) && r.ok.firme.find(f => f.matricola === '000002').pc === 1 && r.ok.iscritti === 3, JSON.stringify(r).slice(0, 300));
const gen = r.ok.gen;
r = await chiama(PROF, 'profFirme', [id, r.ok.firme.map(f => f.id), { gen }]); v(r.ok && r.ok.uguale, 'niente di nuovo');
r = await chiama(PROF, 'profFirme', [id, ['T1'], {}]); v(r.ok.firme.find(f => f.id === 'T1').firma === '' && r.ok.firme.filter(f => f.firma).length === 2, 'immagini solo delle nuove');
// apri/chiudi
r = await chiama(PROF, 'profApriFirme', [id, false]); v(r.err && /bloccate aperte/.test(r.err), 'chiusura bloccata');
ORA += 21 * MIN;
r = await chiama(PROF, 'profApriFirme', [id, false]); v(r.ok && !r.ok.aperta, 'chiusa');
r = await chiama(PROF, 'profApriFirme', [id, true]); v(r.ok && r.ok.aperta, 'riaperta');
// contrappello: troppo presto per il prof (10 min dalla creazione, cf36)
ORA -= 12 * MIN;
r = await chiama(PROF, 'avviaContrappello', [id]); v(r.err && /si può fare dalle 11:10/.test(r.err), 'troppo presto ' + JSON.stringify(r));
ORA += 22 * MIN;   // 11:31
r = await chiama(PROF, 'avviaContrappello', [id]);
v(r.ok && r.ok.n === 1 && r.ok.qr && r.ok.qr.cp === 1 && r.ok.qr.codici.length === 28 && r.ok.bloccoMs === 60000, JSON.stringify(r).slice(0, 200));
v(!(await env.DB.prepare('SELECT aperta FROM lezioni WHERE id = ?').bind(id).first()).aperta, 'firme chiuse dal contrappello');
r = await chiama(PROF, 'avviaContrappello', [id]); v(r.ok && r.ok.n === 1, 'stesso contrappello aperto');
const [p2, cod2] = r.ok.qr.codici[1]; v(await W.qrOk(c, id + '~c1', cod2, ORA), 'QR del contrappello valido');
r = await chiama(PROF, 'qrDati', [id, 1]); v(r.ok && r.ok.cp === 1 && r.ok.firme === 0, 'qrDati cp');
// rifirma sul computer del prof
r = await chiama(PROF, 'profFirmaCpQui', [id, { matricola: '000002', firma: PNG }]); v(r.ok && r.ok.n === 1, JSON.stringify(r));
r = await chiama(PROF, 'profFirmaCpQui', [id, { matricola: '000002', firma: PNG }]); v(r.err && /già rifirmato/.test(r.err), 'già rifirmato');
r = await chiama(PROF, 'profFirmaCpQui', [id, { matricola: '000004', firma: PNG }]); v(r.err && /aveva indicato l'uscita alle 11:30/.test(r.err), 'già uscita ' + JSON.stringify(r));
r = await chiama(PROF, 'profFirmaCpQui', [id, { matricola: '000001', firma: PNG }]); v(r.err && /non risulta tra chi ha firmato/.test(r.err), 'non ha firmato');
await env.DB.prepare("INSERT INTO rifirme_reg (id, lez, n, ora, email, cognome, nome, matricola, firma) VALUES ('RF6', ?, 1, ?, 'luca.bianchi.000006@studenti.unifg.it', 'BIANCHI', 'LUCA', '000006', ?)").bind(id, ORA, PNG).run();
r = await chiama(PROF, 'chiudiContrappello', [id, 1]); v(r.err && /si può chiudere tra/.test(r.err), 'chiusura dopo 1 minuto');
ORA += 61000;
r = await chiama(PROF, 'chiudiContrappello', [id, 1]);
v(r.ok && r.ok.senzaFirme && !r.ok.aperto && r.ok.firme.length === 2 && r.ok.firme[0].cognome === 'Bianchi' && r.ok.firme.find(f => f.matricola === '000002').pc && r.ok.usciti.length === 1 && r.ok.usciti[0].uscita === '11:30' && r.ok.usciti[0].firma === '', JSON.stringify(r).slice(0, 500));
r = await chiama(RAPP, 'elencoContrappello', [id, 1]); v(r.ok && r.ok.usciti[0].firma === PNG && r.ok.firme.every(f => f.firma === PNG), 'rappresentante vede l\'elenco con le firme');
r = await chiama(PROF, 'avviaContrappello', [id]); v(r.err && /se ne può fare uno solo/.test(r.err), 'uno solo');
r = await chiama(PROF, 'qrDati', [id, 1]); v(r.err === 'Questo contrappello è chiuso.', 'qr chiuso');
r = await chiama(PROF, 'profDati', [id]); v(r.ok.contrappelli[0].firme === 2 && r.ok.restanti === 0 && r.ok.qrProntoCp === null, 'profDati dopo');
// togli dal contrappello = assente (firma + rifirme)
r = await chiama(PROF, 'profEliminaCp', [id, 1, 'RF6']); v(r.ok && r.ok.anche_firma && r.ok.matricola === '000006', JSON.stringify(r));
v(!(await env.DB.prepare("SELECT 1 FROM registro WHERE id = 'T1'").first()) && !(await env.DB.prepare("SELECT 1 FROM rifirme_reg WHERE id = 'RF6'").first()), 'firma e rifirma tolte');
v(await W.toltoV2(env.DB, c, id, '000006', '') && await W.toltoV2(env.DB, c, id, '', 'luca.bianchi.000006@studenti.unifg.it') && !(await W.toltoV2(env.DB, c, id, '000002', '')), 'segnato tolto');
const fid = (await env.DB.prepare("SELECT id FROM registro WHERE matricola = '000002'").first()).id;
r = await chiama(PROF, 'profEliminaFirma', [id, fid]); v(r.ok && r.ok.studente === 'Rossi Mario', JSON.stringify(r));
v((await env.DB.prepare('SELECT COUNT(*) AS n FROM rifirme_reg WHERE lez = ?').bind(id).first()).n === 0, 'rifirma PC tolta con la firma');
r = await chiama(PROF, 'profEliminaFirma', [id, 'nonc']); v(r.ok && r.ok.gia, 'già tolta');
// elenco classe, PDF
r = await chiama(PROF, 'profElencoClasse', [id]); v(r.ok && r.ok.gruppo === 'Pari' && r.ok.s.length === 3 && r.ok.s[0][0] === 'Rossi', JSON.stringify(r));
r = await chiama(PROF, 'profInviaPdf', [{ id, b64: btoa('ciao mondo') }]); v(r.err && /solo il PDF/.test(r.err), 'non pdf');
r = await chiama(PROF, 'profInviaPdf', [{ id, b64: btoa('%PDF-1.4 prova'), cp: 1 }]); v(r.ok && r.ok.a === PROF, JSON.stringify(r));
const m = await env.DB.prepare('SELECT * FROM posta ORDER BY rowid DESC').first();
v(m.a === PROF && m.oggetto === 'Contrappello 1 · Anatomia del 9 dicembre 2026' && JSON.parse(m.allegati)[0].nome === 'Contrappello 1 - Anatomia - 2026-12-09.pdf' && !m.rispondi, JSON.stringify(m).slice(0, 300));
// scadenza a mezzanotte (il proprietario entra sempre)
ORA += 24 * 60 * MIN;
r = await chiama(PROF, 'profDati', [id]); v(r.err && /scaduto a mezzanotte/.test(r.err), 'scaduto');
v((await chiama(OWNER, 'profDati', [id])).ok, 'proprietario anche dopo');
// ombra: con v2 spento il professore non entra
await ins('v2', '');
v((await chiama(PROF, 'apriProf', [id])).codice === 'V2_OMBRA', 'ombra');
console.log('t_prof ' + ok + '/' + (ok + no));
