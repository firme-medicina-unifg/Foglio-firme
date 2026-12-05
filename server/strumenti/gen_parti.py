import difflib,base64,json,sys,hashlib
base,nuovo=sys.argv[1],sys.argv[2]
a=open(base,encoding='utf-8').read().rstrip('\n').split('\n'); b=open(nuovo,encoding='utf-8').read().rstrip('\n').split('\n')
def djb(s):
    h=5381;u=s.encode('utf-16-le')
    for k in range(0,len(u),2): h=((h*33)&0xffffffff)^(u[k]|(u[k+1]<<8))
    return h
ops=[]
for tag,i1,i2,j1,j2 in difflib.SequenceMatcher(None,a,b,autojunk=False).get_opcodes():
    if tag=='equal':continue
    old=''.join(l+'\n' for l in a[i1:i2]); new=''.join(l+'\n' for l in b[j1:j2])
    ops.append([i1+1,i2+1,len(old.encode('utf-16-le'))//2,djb(old),base64.b64encode(new.encode()).decode()])
ops.sort(key=lambda o:-o[0])
hb=hashlib.sha256(open(base,'rb').read().rstrip(b'\n')).hexdigest()[:16]
hn=hashlib.sha256(open(nuovo,'rb').read().rstrip(b'\n')).hexdigest()[:16]
parti=[[]];
for o in ops:
    if parti[-1] and sum(len(x[4]) for x in parti[-1])+len(o[4])>5500: parti.append([])
    parti[-1].append(o)
CORPO=""";const m=monaco.editor.getModels().find(x=>x.getValue().length>100000);
const dj=s=>{let h=5381;for(let i=0;i<s.length;i++)h=(Math.imul(h,33)^s.charCodeAt(i))>>>0;return h;};
const dec=s=>new TextDecoder().decode(Uint8Array.from(atob(s),c=>c.charCodeAt(0)));
const hash=async()=>{let v=m.getValue();const N=String.fromCharCode(10);while(v.endsWith(N))v=v.slice(0,-1);const d=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v));return [...new Uint8Array(d)].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,16)+' '+v.split(N).length;};
const err=[];for(const [sl,el,len,h] of OPS){const t=m.getValueInRange(new monaco.Range(sl,1,el,1));if(t.length!==len||dj(t)!==h)err.push(sl);}
if(err.length)'CONTROLLO FALLITO righe '+err.join(',');else{m.pushEditOperations([],OPS.map(([sl,el,len,h,n])=>({range:new monaco.Range(sl,1,el,1),text:dec(n)})),()=>null);'fatto: '+(await hash())+' (atteso alla fine HASHN)';}"""
for i,p in enumerate(parti):
    js='const OPS='+json.dumps(p)+CORPO.replace('HASHN',hn)
    if i==0: js=js.replace(";const m=",";const m0=monaco.editor.getModels().find(x=>x.getValue().length>100000);let v0=m0.getValue();while(v0.endsWith(String.fromCharCode(10)))v0=v0.slice(0,-1);const h0=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v0)))].map(b=>b.toString(16).padStart(2,'0')).join('').slice(0,16);if(h0!=='"+hb+"')throw new Error('editor diverso: '+h0);const m=m0;",1).replace(";const m=monaco.editor.getModels().find(x=>x.getValue().length>100000);","",1) if False else js
    assert '\\' not in js
    open('parte%d.js'%i,'w').write(js)
print(len(ops),'blocchi',len(parti),'parti',[len(open('parte%d.js'%i).read()) for i in range(len(parti))],'base',hb,'nuovo',hn)
