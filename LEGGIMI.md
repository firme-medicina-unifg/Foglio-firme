# Ramo «cloudflare»: pubblicazione automatica del Worker
Cloudflare (Workers & Pages → script-firme → Settings → Builds) è collegato a questo ramo: ogni push qui pubblica `worker.js` con `npx wrangler deploy`.
- `worker.js` = Worker già costruito (`node server/build.js Codice.gs "$(cat server/gcid.txt)" worker.js` dal ramo main).
- Non mettere qui segreti: il repository è pubblico (il segreto HMAC e i dati stanno in D1).
