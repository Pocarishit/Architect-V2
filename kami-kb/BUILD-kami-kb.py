# Kami's library v4: compressed (deflate-raw per lesson), ~1 MB files, read by HTTP range requests.
# usage: python3 BUILD-kami-kb.py kami-kb _KAMI.jsonl
import json, re, math, unicodedata, os, collections, sys, zlib
PART=1000*1000  # ~1 MB files: small enough for GitHub's web uploader
SRC=sys.argv[2] if len(sys.argv)>2 else '_KAMI.jsonl'; OUT=sys.argv[1]
STOP=set('the a an and or of to in on for with is are was were be been being my me i you your what whats which who when where how why do does did can could should would about from this that these those it its at by as have has had any all some there their them they our we us he she his her him so if but not no just like get got will one up out more then than also into very really because there here thats dont im youre theyre were going go know think want people thing things lot way make made yeah okay right well now even much'.split())
def norm(s): return unicodedata.normalize('NFKD',s.lower()).encode('ascii','ignore').decode()
def stem(w):
    for suf in ('ingly','edly','ing','ed','es','s','ly'):
        if w.endswith(suf) and len(w)-len(suf)>=3: return w[:-len(suf)]
    return w
def toks(s): return [stem(w) for w in re.findall(r"[a-z0-9]+", norm(s).replace("'",'')) if len(w)>1 and w not in STOP]
docs=[]; chunks=[]
for l in open(SRC, encoding='utf-8'):
    d=json.loads(l); text=d['text'].strip()
    title=re.sub(r'^[\d.\s]+','',d['title']).strip() or d['title']
    di=len(docs); docs.append([d['id'],title,d['course']])
    paras=[p.strip() for p in re.split(r'\n\s*\n',text) if p.strip()]
    cur=''
    def flush():
        global cur
        if cur.strip(): chunks.append((di,cur.strip()))
        cur=''
    for p in paras:
        if p.startswith('# ') and not cur: continue
        while len(p)>1800:
            cut=p.rfind('. ',0,1500); cut=cut+1 if cut>500 else 1500
            if cur and len(cur)+cut>1500: flush()
            cur+=(' ' if cur else '')+p[:cut]; flush(); p=p[cut:].strip()
        if len(cur)+len(p)>1500 and cur: flush()
        cur+=('\n' if cur else '')+p
    flush()
N=len(chunks)
tfs=[]; df=collections.Counter(); lens=[]
for di,t in chunks:
    tt=toks(docs[di][1]+' '+docs[di][1]+' '+t); c=collections.Counter(tt); tfs.append(c); lens.append(len(tt)); df.update(c.keys())
avg=sum(lens)/N
post=collections.defaultdict(list)
for i,c in enumerate(tfs):
    for t,f in c.items():
        n=df[t]
        if n<2 or n>N*0.25: continue
        idf=math.log(1+(N-n+0.5)/(n+0.5))
        post[t].append((idf*(f*2.2)/(f+1.2*(0.25+0.75*lens[i]/avg)),i))
def varint(n,out):
    while True:
        b=n&0x7f; n>>=7
        if n: out.append(b|0x80)
        else: out.append(b); return
os.makedirs(OUT,exist_ok=True)
idxs=[bytearray()]; terms={}
for t in sorted(post):
    lst=sorted(post[t],reverse=True)[:400]; lst.sort(key=lambda x:x[1])
    one=bytearray(); prev=0
    for w,i in lst: varint(i-prev,one); one.append(max(1,min(255,round(w*20)))); prev=i
    if len(idxs[-1])+len(one)>PART: idxs.append(bytearray())
    terms[t]=[len(idxs)-1,len(idxs[-1]),len(one)]; idxs[-1]+=one
for k,b in enumerate(idxs): open(f'{OUT}/index-{k+1}.bin','wb').write(b)
def deflate(b):
    c=zlib.compressobj(9,zlib.DEFLATED,-15); return c.compress(b)+c.flush()
# lessons: each lesson's passages joined by \x00 and compressed as one block; blocks packed into ~1 MB files
first={}
for ci,(di,t) in enumerate(chunks): first.setdefault(di,ci)
bydoc=collections.defaultdict(list)
for di,t in chunks: bydoc[di].append(t.encode('utf-8'))
files=[bytearray()]; dmeta=[]
for di,d in enumerate(docs):
    if di not in bydoc: dmeta.append(d+[-1,0,0,0]); continue
    blk=deflate(b'\x00'.join(bydoc[di]))
    if len(files[-1])+len(blk)>PART: files.append(bytearray())
    dmeta.append(d+[first[di],len(files)-1,len(files[-1]),len(blk)]); files[-1]+=blk
for k,f in enumerate(files): open(f'{OUT}/lib-{k+1}.bin','wb').write(f)
meta={'v':4,'n':N,'index':[f'index-{k+1}.bin' for k in range(len(idxs))],'files':[f'lib-{k+1}.bin' for k in range(len(files))],'docs':dmeta,'terms':terms}
open(f'{OUT}/meta.bin','wb').write(deflate(json.dumps(meta,separators=(',',':'),ensure_ascii=False).encode('utf-8')))
for f in sorted(os.listdir(OUT)): print(f, os.path.getsize(f'{OUT}/{f}'))
