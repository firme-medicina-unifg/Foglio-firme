# Sorgenti di Script (per le sessioni di lavoro)
- `worker_src.js`: sorgente (l'unico: il vecchio worker.js cf6 è stato tolto) del Worker Cloudflare con i segnaposto `__PAGINE__` e `'__GCID__'`.
- `build.js`: `node build.js <Codice.gs> "$(cat gcid.txt)" <uscita.js>` mette dentro le pagine prese da Codice.gs.
- `cf2/`: schema del database completo (spostamento su Cloudflare), D1 finto per le prove (node:sqlite), prove.
- `strumenti/gen_parti.py`: `python3 gen_parti.py <base.gs> <nuovo.gs>` → blocchi per aggiornare l'editor Apps Script.
- Codice.gs NON sta qui: si legge dall'editor Apps Script (è la versione pubblicata).
- Stato e piano: documenti del progetto claude.ai «Firme Lezione» (`claude/migrazione-cloudflare.md`, `claude/stato-script-e-centro.md`).
