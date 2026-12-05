// uso: node build.js <Codice.gs> <GCID> <uscita.js>  — mette le pagine e l'ID client dentro il Worker
const fs=require('fs'),vm=require('vm');
const [,,codice,gcid,out]=process.argv;
const ctx={};vm.createContext(ctx);
vm.runInContext(fs.readFileSync(codice,'utf8')+'\n;this.PV=PAGINA_VELOCE;this.PF=PAGINA_FIRMA;this.A=PAGINA_AREA;this.AD=PAGINA_ADMIN;this.PR=PAGINA_PROF;this.V=VERSIONE;',ctx);
const js=v=>JSON.stringify(v).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
const ID='AKfycbyMDpKsNIQHZ7FkmWdZuUFmAM0nVY86Nu1LbCH1PC0gcWp-Ks4Hh7GDWhcgrWWxZx1J-A';
const cfg={api:'https://script.google.com/macros/s/'+ID+'/exec',home:'https://script.google.com/a/unifg.it/macros/s/'+ID+'/exec',vers:ctx.V,gcid};
const P={
 '/': ctx.PV.replace('/*CONFIG*/','var CFG='+js(cfg)+';').replace('/*PAGINA*/','var TPL='+js(ctx.PF)+';'),
 '/riservata/': ctx.A.replace('/*CONFIG*/','var CFG='+js(Object.assign({},cfg,{area:'r'}))+';').replace('/*PAGINA*/','var TPL='+js(ctx.AD)+';'),
 '/professore/': ctx.A.replace('/*CONFIG*/','var CFG='+js(Object.assign({},cfg,{area:'p'}))+';').replace('/*PAGINA*/','var TPL='+js(ctx.PR)+';'),
  '/privacy/': fs.readFileSync(__dirname+'/privacy.html','utf8'),
};
let w=fs.readFileSync(__dirname+'/worker_src.js','utf8');
if(w.split("'__GCID__'").length!==2||w.split('__PAGINE__').length!==2) throw new Error('segnaposto');
w=w.replace("'__GCID__'",JSON.stringify(gcid)).replace('__PAGINE__',JSON.stringify(P));
fs.writeFileSync(out,w);
for(const k in P) console.log(k,P[k].length);
console.log('worker',w.length,'byte');
