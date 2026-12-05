-- Script su Cloudflare: database completo (D1 = SQLite).
-- Sostituisce il foglio Google «Foglio firme lezioni». Le tabelle «firme»/«rifirme»/«conf» del Worker attuale
-- restano come sono finché il foglio è acceso (coda verso il foglio); queste sono le tabelle «vere».
-- Date e ore: millisecondi UTC (INTEGER). Date di calendario: testo 'yyyy-MM-dd' (fuso Europe/Rome).
-- Portabile: SQLite standard (sul server dell'università va bene SQLite o, con poche modifiche, Postgres).

-- «Elenco lezioni»
CREATE TABLE IF NOT EXISTS lezioni (
  id          TEXT PRIMARY KEY,
  nome        TEXT NOT NULL,
  data        TEXT NOT NULL,            -- yyyy-MM-dd
  creata      INTEGER NOT NULL,         -- ms
  aperta      INTEGER NOT NULL DEFAULT 0,   -- interruttore «Firme aperte»
  gruppo      TEXT NOT NULL DEFAULT 'Entrambi',   -- Pari | Dispari | Entrambi
  prof        TEXT NOT NULL DEFAULT '', -- email del professore
  solo_qr     INTEGER NOT NULL DEFAULT 0,
  fino        INTEGER,                  -- «Aperta fino a» (ms)
  riaperture  INTEGER NOT NULL DEFAULT 0,
  cal         TEXT,                     -- nome della lezione del calendario (LEZCAL_), NULL = nome libero
  prof_fisso  TEXT                      -- PROFFISSO_: email del professore del calendario
);
CREATE INDEX IF NOT EXISTS lezioni_data ON lezioni (data);

-- «Registro firme»
CREATE TABLE IF NOT EXISTS registro (
  id          TEXT PRIMARY KEY,
  lez         TEXT NOT NULL,
  ora         INTEGER NOT NULL,
  email       TEXT NOT NULL DEFAULT '',
  cognome     TEXT NOT NULL DEFAULT '',
  nome        TEXT NOT NULL DEFAULT '',
  matricola   TEXT NOT NULL,
  firma       TEXT NOT NULL DEFAULT '', -- data:image/png;base64,…
  uscita      TEXT NOT NULL DEFAULT '', -- HH:mm facoltativo
  dispositivo TEXT NOT NULL DEFAULT '',
  impronta    TEXT NOT NULL DEFAULT '',
  idem        TEXT                      -- cf16: la stessa firma rimandata
);
CREATE UNIQUE INDEX IF NOT EXISTS registro_lez_mat ON registro (lez, matricola);
CREATE INDEX IF NOT EXISTS registro_mat ON registro (matricola);

-- «Contrappello» (rifirme) + contrappelli avviati (prima: proprietà CP_<lezione>)
CREATE TABLE IF NOT EXISTS contrappelli (
  lez     TEXT NOT NULL,
  n       INTEGER NOT NULL,
  inizio  INTEGER NOT NULL,
  fine    INTEGER,
  margine INTEGER NOT NULL DEFAULT 0,
  dati    TEXT,                          -- altro (JSON) come in cpLista_
  PRIMARY KEY (lez, n)
);
CREATE TABLE IF NOT EXISTS rifirme_reg (
  id          TEXT PRIMARY KEY,
  lez         TEXT NOT NULL,
  n           INTEGER NOT NULL,
  ora         INTEGER NOT NULL,
  email       TEXT NOT NULL DEFAULT '',
  cognome     TEXT NOT NULL DEFAULT '',
  nome        TEXT NOT NULL DEFAULT '',
  matricola   TEXT NOT NULL,
  firma       TEXT NOT NULL DEFAULT '',
  dispositivo TEXT NOT NULL DEFAULT '',
  impronta    TEXT NOT NULL DEFAULT '',
  idem        TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS rifirme_reg_lez_n_mat ON rifirme_reg (lez, n, matricola);

-- «Elenco pari» + «Elenco dispari»
CREATE TABLE IF NOT EXISTS studenti (
  matricola TEXT PRIMARY KEY,
  cognome   TEXT NOT NULL,
  nome      TEXT NOT NULL,
  gruppo    TEXT NOT NULL CHECK (gruppo IN ('Pari', 'Dispari')),
  ordine    INTEGER NOT NULL DEFAULT 0     -- posizione nell'elenco
);
CREATE INDEX IF NOT EXISTS studenti_gruppo ON studenti (gruppo, ordine);

-- «Richieste» (firma fuori tempo / problemi, approvate dai rappresentanti)
CREATE TABLE IF NOT EXISTS richieste (
  id        TEXT PRIMARY KEY,
  lez       TEXT NOT NULL,
  inviata   INTEGER NOT NULL,
  email     TEXT NOT NULL DEFAULT '',
  cognome   TEXT NOT NULL DEFAULT '',
  nome      TEXT NOT NULL DEFAULT '',
  matricola TEXT NOT NULL DEFAULT '',
  motivo    TEXT NOT NULL DEFAULT '',
  firma     TEXT NOT NULL DEFAULT '',
  stato     TEXT NOT NULL DEFAULT '',
  controllo TEXT NOT NULL DEFAULT '',
  uscita    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS richieste_lez ON richieste (lez);

-- «Feedback»
CREATE TABLE IF NOT EXISTS feedback (
  id        TEXT PRIMARY KEY,
  lez       TEXT NOT NULL DEFAULT '',
  inviato   INTEGER NOT NULL,
  tipo      TEXT NOT NULL DEFAULT '',
  messaggio TEXT NOT NULL DEFAULT '',
  email     TEXT NOT NULL DEFAULT '',
  lezione   TEXT NOT NULL DEFAULT '',
  stato     TEXT NOT NULL DEFAULT '',
  voto      TEXT NOT NULL DEFAULT ''
);

-- «Matricole vecchie»
CREATE TABLE IF NOT EXISTS alias (
  vecchia     TEXT PRIMARY KEY,
  nuova       TEXT NOT NULL,
  nome        TEXT NOT NULL DEFAULT '',
  aggiunta_da TEXT NOT NULL DEFAULT ''
);

-- «Rappresentanti» (chi entra nell'area riservata)
CREATE TABLE IF NOT EXISTS rappresentanti (
  email TEXT PRIMARY KEY,
  nome  TEXT NOT NULL DEFAULT ''
);

-- «Archivio presenze» (lezioni tolte dopo 30 giorni)
CREATE TABLE IF NOT EXISTS archivio (
  lez       TEXT PRIMARY KEY,
  nome      TEXT NOT NULL,
  data      TEXT NOT NULL,
  gruppo    TEXT NOT NULL DEFAULT '',
  presenze  TEXT NOT NULL DEFAULT '',   -- come nel foglio: «matricola → uscita»
  archiviata INTEGER
);

-- «Sicurezza» (registro)
CREATE TABLE IF NOT EXISTS sicurezza (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  quando   INTEGER NOT NULL,
  account  TEXT NOT NULL DEFAULT '',
  evento   TEXT NOT NULL DEFAULT '',
  dettaglio TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sicurezza_quando ON sicurezza (quando);

-- «Jarvis impara»
CREATE TABLE IF NOT EXISTS impara (
  id          TEXT PRIMARY KEY,
  creata      INTEGER NOT NULL,
  fonte       TEXT NOT NULL DEFAULT '',
  testo       TEXT NOT NULL DEFAULT '',
  stato       TEXT NOT NULL DEFAULT '',
  approvata_da TEXT NOT NULL DEFAULT ''
);

-- Proprietà dello script (PropertiesService): impostazioni, temi, chiavi, tessere v1 (TV_)…
CREATE TABLE IF NOT EXISTS proprieta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

-- Memoria a scadenza (CacheService) quando conta per la correttezza: limiti anti-spam, «tolto dal prof», ecc.
CREATE TABLE IF NOT EXISTS memoria (
  k     TEXT PRIMARY KEY,
  v     TEXT NOT NULL,
  scade INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS memoria_scade ON memoria (scade);

-- Coda delle email per il «postino» su Google
CREATE TABLE IF NOT EXISTS posta (
  id        TEXT PRIMARY KEY,
  creata    INTEGER NOT NULL,
  a         TEXT NOT NULL,        -- destinatari (solo @unifg.it)
  oggetto   TEXT NOT NULL,
  html      TEXT NOT NULL,
  allegati  TEXT,                 -- JSON [{nome, tipo, b64}]
  tentativi INTEGER NOT NULL DEFAULT 0,
  stato     INTEGER NOT NULL DEFAULT 0,   -- 0 in coda, 1 mandata, 2 rinuncia
  errore    TEXT,
  rispondi  TEXT,                 -- «rispondi a» (cf14)
  ccn       TEXT,                 -- copia nascosta (cf14)
  nome      TEXT                  -- nome del mittente (cf14)
);
CREATE INDEX IF NOT EXISTS posta_stato ON posta (stato, creata);
