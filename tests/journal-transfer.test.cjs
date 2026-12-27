// Run with node --test tests/journal-transfer.test.cjs (Node 20+).
// Exercise the actual inline script with disposable in-memory browser APIs.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {webcrypto} = require('node:crypto');
const html = require('node:fs').readFileSync(require('node:path').join(__dirname,'../journal.html'),'utf8');
const script = new vm.Script(html.split('<script>')[1].split('</script>')[0], {filename:'journal.html'});
const J = 'xshan_journal', D = 'xshan_daily', M = 'xshan_journal_meta';
const timestamp = new Date(2026,9,1,12).getTime();
const row = {timestamp, content:'sample'};
const day = {date:'2026-11-01', items:[{text:'sample',done:true,other:'kept'}]};
const submit = {preventDefault(){}};

function page(initial = {}, failure = {}) {
  const db = new Map(Object.entries(initial)), controls = new Map();
  const writes = [], alerts = [], downloads = [];
  const storage = {
    getItem(key) {
      if (failure.read) throw Error('blocked');
      return db.get(key) ?? null;
    },
    setItem(key,text) {
      if (failure.write === key) throw Error('quota');
      writes.push(key);
      db.set(key,text);
    },
    removeItem(key) { db.delete(key); }
  };
  function element() {
    return {
      firstChild:{}, dataset:{}, value:'', style:{setProperty(){}},
      classList:{add(){},remove(){},toggle(){},contains(){return false}},
      addEventListener(k,h){this[k]=h;}, querySelector:()=>element(), querySelectorAll:()=>[],
      setAttribute(){}, replaceChildren(){}, showModal(){this.open=true;}, close(){this.open=false;},
      focus(){}, scrollIntoView(){}, scrollTo(){}
    };
  }
  function el(id) {
    if (id === "j-cur-sentinel") return null;
    if (!controls.has(id)) {
      assert.ok(html.includes('id="'+id+'"'), 'Missing control '+id);
      controls.set(id,element());
    }
    return controls.get(id);
  }
  const document = {...element(),documentElement:element(),body:element(),getElementById:el};
  const context = vm.createContext({
    document, window:{...element(),matchMedia:()=>({matches:false})}, navigator:{},
    crypto:webcrypto, TextEncoder, localStorage:storage, MutationObserver:class{observe(){}},
    requestAnimationFrame(){}, setTimeout(){}, clearTimeout(){}, confirm:()=>true, alert:s=>alerts.push(s),
    capture:(text,name)=>downloads.push({text,name})
  });
  const run = code => vm.runInContext(code,context);
  script.runInContext(context);
  run('exportFile = capture');
  async function preview(data) {
    const text = typeof data === 'string' ? data : JSON.stringify(data);
    await el('importFile').change({target:{files:[{text:async()=>text}]}});
  }
  function backup() {
    el('exportJsonBtn').click();
    return JSON.parse(downloads.at(-1).text);
  }
  return {el,run,preview,backup,db,writes,alerts,downloads};
}

test('preview, cancel, accept, full export, restore and re-import with no writes on duplicates',async()=>{
  const data = {journal:[{...row,id:'a',editedAt:timestamp+2,tags:['x'],unknown:{v:[1,null,true]}}],
    daily:[day],formatVersion:3,extra:{source:'fixture'}};
  const p = page();
  await p.preview('\uFEFF'+JSON.stringify(data));
  assert.match(p.el('panelBody').innerHTML,/新增碎碎念 1 条/);
  p.el('skipImport').onclick();
  assert.equal(p.writes.length,0);
  await p.preview(data);
  p.el('confirmImport').onclick();
  assert.deepEqual(p.backup(),data);
  const copy = page();
  await copy.preview(p.backup());
  copy.el('confirmImport').onclick();
  assert.deepEqual(copy.backup(),data);
  const count = copy.writes.length;
  await copy.preview(data);
  assert.match(copy.el('panelBody').innerHTML,/重复 2 条/);
  assert.doesNotMatch(copy.el('panelBody').innerHTML,/confirmImport/);
  assert.equal(copy.writes.length,count);
  copy.el('exportMdBtn').click();
  assert.match(copy.downloads.at(-1).text,/\[x\] sample/);
});

test('distinct IDs, same-millisecond legacy rows and metadata conflicts',async()=>{
  const a = {...row,id:'a',extra:{x:1,y:'two'}};
  const p = page({[J]:JSON.stringify([a]),[D]:JSON.stringify([day])});
  await p.preview({journal:[{...a,extra:{y:'two',x:1}},{...a,editedAt:timestamp+1},
    {...a,extra:null},{...a,id:'b'},{...row,content:'two'},{...row,content:'three'}],
    daily:[{...day,items:[]}]});
  assert.match(p.el('panelBody').innerHTML,/重复 1 条，冲突 3 项/);
  p.el('confirmImport').onclick();
  assert.deepEqual(p.backup().journal,[a,{...a,id:'b'},{...row,content:'two'},{...row,content:'three'}]);
  assert.deepEqual(p.backup().daily,[day]);
  await p.preview([row,{...row,content:'two'}]);
  assert.doesNotMatch(p.el('panelBody').innerHTML,/confirmImport/);
});

test('native-style aliases, edit without tag loss, star, subset export, continue, split and rejoin',async()=>{
  const p = page();
  const a = {timestampMilliseconds:timestamp,content:'one',id:'a',thoughtThreadID:'t',isStarred:true,
    tags:['#a,b','c'],editedAt:'2026-10-01T05:00:00Z',future:{x:1}};
  await p.preview([a,{...row,timestamp:timestamp-86400000,threadID:'t'}]);
  p.el('confirmImport').onclick();
  assert.equal(p.run('groups.get("t").length'),2);
  assert.match(p.el('entries').innerHTML,/class="e-clock">\d\d:\d\d<button [^>]*>· 2<\/button>/);
  p.el('starFilter').click();
  assert.equal(p.run('filterRows(snapshot).length'),1);
  p.run('exportSelection([0],"sample")');
  p.el('subsetJSON').onclick();
  assert.deepEqual(JSON.parse(p.downloads.at(-1).text).journal,[{...a,timestamp,starred:true,threadId:'t'}]);
  p.el('panel').close();
  p.run('editEntry(0)');
  p.el('editBody').value = 'revised';
  await p.el('editForm').onsubmit(submit);
  p.run('const star = {dataset:{i:"0"}}; bindJournalEvents({querySelectorAll:q=>q===".star-btn"?[star]:[]}); star.onclick()');
  const edited = p.backup().journal[0];
  assert.equal(edited.content,'revised');
  assert.equal(edited.starred,false);
  assert.equal(edited.isStarred,false);
  assert.deepEqual(edited.tags,a.tags);
  assert.deepEqual(edited.future,a.future);
  p.run('showThread("t")');
  p.el('threadText').value = 'last';
  p.el('continueThread').onsubmit(submit);
  assert.equal(p.backup().journal[0].thoughtThreadID,'t');
  p.el('splitThread').onclick();
  assert.ok(p.backup().journal.every(e=>!e.threadId && !e.threadID && !e.thoughtThreadID));
  p.run('picked.add(0); picked.add(1)');
  p.el('join').onclick();
  const [first,second] = p.backup().journal;
  assert.ok(first.threadId && first.threadId === second.thoughtThreadID);
});

test('render external text as text across timeline, memory, tags, thread and editor',async()=>{
  const p = page();
  const text = '"<em>sample</em>&';
  await p.preview([{...row,mood:text,content:text,tags:[text],thoughtThreadID:text},
    {...row,timestamp:timestamp+1,thoughtThreadID:text}]);
  p.el('confirmImport').onclick();
  p.run('showThread(threadOf(snapshot[1])); editEntry(1)');
  for (const view of [p.el('entries').innerHTML,p.el('threadList').innerHTML,
    p.el('panelBody').innerHTML,p.run('memoryCardHTML(snapshot[1])')]) {
    assert.doesNotMatch(view,/<em>/);
    assert.match(view,/&quot;&lt;em&gt;sample&lt;\/em&gt;&amp;/);
  }
  assert.equal(p.backup().journal[1].mood,text);
});

test('invalid imports fail as a unit before any write',async()=>{
  for (const bad of ['{','null',{}, {journal:null,daily:[]},[row,null],[{...row,tags:[42]}],
    [{...row,mood:{}}],[{...row,timestamp:1e20}],[{...row,starred:false,isStarred:true}],
    [{...row,threadId:'a',thoughtThreadID:'b'}],{journal:[row],daily:[{...day,date:'2026-02-30'}]}]) {
    const p = page();
    await p.preview(bad);
    assert.equal(p.alerts.length,1);
    assert.equal(p.writes.length,0);
    assert.ok(!p.el('panel').open);
  }
});

test('corrupt JSON or invalid stored structure locks writes and allows unparsed recovery',async()=>{
  for (const [key,raw,button] of [[J,'','rawJournal'],[J,'[  \n坏','rawJournal'],[J,'{}','rawJournal'],
    [J,'[null]','rawJournal'],[D,'[{"date":"bad"}]','rawDaily'],[M,'[]','rawMeta']]) {
    const p = page({[key]:raw});
    assert.equal(p.el('recovery').hidden,false);
    p.el('text').value = 'draft';
    p.el('saveBtn').click();
    await p.preview([row]);
    p.el('exportJsonBtn').click();
    assert.equal(p.downloads.length,0);
    p.el(button).onclick();
    assert.equal(p.downloads[0].text,raw);
    assert.equal(p.db.get(key),raw);
    assert.equal(p.writes.length,0);
    assert.equal(p.el('text').value,'draft');
  }
});

test('denied storage can be retried without discarding the original',()=>{
  const failure = {read:true};
  const p = page({[J]:JSON.stringify([row])},failure);
  assert.equal(p.el('saveBtn').disabled,true);
  failure.read = false;
  p.el('retryStorage').onclick();
  assert.equal(p.el('recovery').hidden,true);
  assert.deepEqual(p.backup().journal,[row]);
  assert.equal(p.writes.length,0);
});

test('a changed or newly corrupt store between preview and confirm blocks the whole import',async()=>{
  for (const [key,raw] of [[J,'['],[D,JSON.stringify([day])],[M,'{"v":2}']]) {
    const p = page();
    await p.preview([row]);
    p.db.set(key,raw);
    p.el('confirmImport').onclick();
    assert.equal(p.writes.length,0);
    assert.equal(p.el('recovery').hidden,false);
    assert.equal(p.db.get(key),raw);
  }
});

test('quota failure on any write restores exact originals and absent keys',async()=>{
  for (const key of [J,D,M]) {
    const original = { [J]:'[ ]' };
    const p = page(original,{write:key});
    await p.preview({journal:[row],daily:[day],version:1});
    p.el('confirmImport').onclick();
    assert.deepEqual(Object.fromEntries(p.db),original);
    assert.equal(p.alerts.length,1);
  }
});

test('numeric months from previous December to next January without rewriting storage',()=>{
  const year = new Date().getFullYear();
  const rows = Array.from({length:14},(_,i)=>({timestamp:new Date(year-1,11+i,15).getTime(),content:'month'+i})).reverse();
  const p = page({[J]:JSON.stringify(rows)});
  const keys = [...p.el('month-tabs').innerHTML.matchAll(/data-mk="([^"]+)"/g)].map(m=>m[1]);
  assert.deepEqual(keys,[(year-1)+'-12',...Array.from({length:12},(_,i)=>year+'-'+(i+1)),(year+1)+'-1']);
  keys.forEach((key,i)=>{
    p.run('selectedMonth='+JSON.stringify(key)+'; renderJournal()');
    assert.ok(p.el('entries').innerHTML.includes('>month'+i+'</p>'));
  });
  assert.equal(p.writes.length,0);
});

async function editBody(p, text, index=0) {
  p.run('editEntry('+index+')');
  p.el('editBody').value = text;
  await p.el('editForm').onsubmit(submit);
}
function toggleStar(p, i=0) {
  p.run('(()=>{const b={dataset:{i:'+i+'}};bindJournalEvents({querySelectorAll:q=>q===".star-btn"?[b]:[]});b.onclick()})()');
}
async function webExports() {
  const p = page({[J]:JSON.stringify([{timestamp:1700000000123,content:'  测试🌱\n第一段  ',mood:'↑'}])});
  p.run('Date.now = () => 1800000000000');
  const original = p.backup();
  assert.equal(p.writes.length,0);
  await editBody(p,'中间版本');
  await editBody(p,'修改稿');
  toggleStar(p);
  p.run('addTags([0])');
  p.el('tagEdit').value = '标签甲，标签乙';
  p.el('batchForm').onsubmit(submit);
  p.run('textEl.value="新记录";selectedMood="↓"');
  p.el('saveBtn').click();
  p.run('picked.add(0);picked.add(1)');
  p.el('join').onclick();
  const joined = p.backup();
  p.el('splitThread').onclick();
  toggleStar(p,1);
  p.run('editEntry(1)');
  p.el('tagEdit').value = '';
  await p.el('editForm').onsubmit(submit);
  await editBody(p,'新记录改稿');
  p.run('exportSelection([0,1],"test")');
  p.el('subsetJSON').onclick();
  return [original,joined,JSON.parse(p.downloads.at(-1).text)];
}

test('old and new entries keep identity across full and selected web exports',async()=>{
  const [original,joined,split] = await webExports();
  const [fresh,old] = joined.journal;
  assert.equal(old.timestamp,original.journal[0].timestamp);
  assert.equal(old.legacyContentHashes.length,2);
  assert.equal(old.legacyContentHashes[0],require('node:crypto').createHash('sha256').update('1700000000123\n测试🌱\n第一段').digest('hex'));
  assert.equal(old.editedAt,1800000000004);
  assert.deepEqual(old.tags,['标签甲','标签乙']);
  assert.equal(old.starred,true);
  assert.ok(fresh.id && fresh.threadId === old.thoughtThreadID);
  assert.equal(split.journal[1].id,fresh.id);
  assert.equal(split.journal[1].content,'新记录改稿');
  assert.equal(split.journal[0].starred,false);
  assert.deepEqual(split.journal[0].tags,[]);
  assert.ok(split.journal.every(e=>e.threadId === null && !e.thoughtThreadID));
  assert.ok(split.journal[0].editedAt > old.editedAt && split.journal[1].editedAt > fresh.editedAt);
});

test('deleting or detaching a thread member revises the single survivor but not unrelated entries',()=>{
  for (const deleteRow of [true,false]) {
    const p = page({[J]:JSON.stringify([{...row,threadId:'t'}, {...row,timestamp:timestamp+1,threadID:'t'}, {...row,timestamp:timestamp+2}])});
    if (deleteRow) p.run('removeEntry(0)');
    else {
      p.run('showThread("t")');
      p.el('threadList').onclick({target:{closest:()=>({dataset:{leave:'0'},hasAttribute:()=>false})}});
    }
    const records = p.backup().journal;
    assert.equal(records.length,deleteRow?2:3);
    assert.equal(records.at(-1).editedAt,undefined);
    assert.ok(records.slice(0,-1).every(e=>e.threadId === null && e.editedAt > e.timestamp));
  }
});

test('unchanged tags do not advance edit time and missing crypto never blocks writing',async()=>{
  const p = page({[J]:JSON.stringify([{...row,tags:['x']}])});
  p.run('addTags([0])');
  p.el('tagEdit').value = 'x';
  p.el('batchForm').onsubmit(submit);
  assert.equal(p.backup().journal[0].editedAt,undefined);
  p.run('crypto = {}');
  await editBody(p,'safe');
  assert.equal(p.backup().journal[0].content,'safe');
  assert.equal(p.backup().journal[0].legacyContentHashes,undefined);
});

test('async legacy edit does not write after closing the form or a concurrent change',async()=>{
  for (const close of [true,false]) {
    const p = page({[J]:JSON.stringify([row])});
    const saving = editBody(p,'changed');
    if (close) p.el('panel').close();
    else p.db.set(J,'[]');
    await saving;
    assert.equal(p.writes.length,0);
  }
});

test('legacy history keeps the original and recent text only, and avoids ambiguous timestamps',async()=>{
  const p = page({[J]:JSON.stringify([row])});
  await editBody(p,'v1');
  const original = p.backup().journal[0].legacyContentHashes[0];
  for (let i=2; i<=20; i++) await editBody(p,'v'+i);
  const hashes = p.backup().journal[0].legacyContentHashes;
  assert.equal(hashes.length,16);
  assert.equal(hashes[0],original);
  assert.equal(hashes.at(-1),require('node:crypto').createHash('sha256').update(timestamp+'\nv19').digest('hex'));
  const ambiguous = page({[J]:JSON.stringify([row,{...row,content:'two'}])});
  await editBody(ambiguous,'changed');
  assert.equal(ambiguous.backup().journal[0].legacyContentHashes,undefined);
});

function chooseFont(p,index) {
  p.el('fontDropdown').click({stopPropagation(){},target:{closest:()=>({dataset:{idx:String(index)}})}});
}
test('Mincho is applied to the page and survives a reload without writing journal data',async()=>{
  const p=page();
  p.run('document.fonts={load:async()=>[{status:"loaded"}]}');
  chooseFont(p,3);
  await p.run('minchoLoading');
  assert.equal(p.run('minchoReady'),true);
  assert.equal(p.el('fontStatus').hidden,true);
  assert.equal(p.db.get('xshan_font3'),'mincho');
  assert.equal(page(Object.fromEntries(p.db)).run('FONTS[fontIdx].key'),'mincho');
  assert.deepEqual(p.writes,['xshan_font3']);
});
test('failed CSS font can recover in place and repeated failures offer a non-blocking retry',async()=>{
  const p=page();
  p.run(`let canLoad=false,urls=[],installed=[];
    document.fonts={load:async()=>{throw Error('offline')},add:face=>installed.push(face)};
    class FontFace {constructor(name,url){urls.push(url)} async load(){if(!canLoad)throw Error('offline')}}
  `);
  chooseFont(p,3);
  await p.run('minchoLoading');
  assert.equal(p.el('fontStatus').hidden,false);
  assert.equal(p.el('retryFont').hidden,false);
  assert.deepEqual(p.alerts,[]);
  p.run('canLoad=true');
  p.el('retryFont').onclick();
  await p.run('minchoLoading');
  assert.equal(p.run('installed.length'),1);
  assert.equal(p.run('new Set(urls).size'),2);
  assert.match(p.run('FONTS[fontIdx].family'),/^'Huiwen Mincho Retry'/);
  assert.equal(p.el('fontStatus').hidden,true);
  assert.deepEqual(p.writes,['xshan_font3']);
});
test('late Mincho load never overrides the next choice',async()=>{
  const p=page();
  p.run('let finish; document.fonts={load:()=>new Promise(resolve=>{finish=resolve})}');
  chooseFont(p,3);
  chooseFont(p,1);
  p.run('finish([{status:"loaded"}])');
  await p.run('minchoLoading');
  assert.equal(p.run('FONTS[fontIdx].key'),'system');
  assert.equal(p.el('fontStatus').hidden,true);
});

const workerSource = require('node:fs').readFileSync(require('node:path').join(__dirname,'../sw.js'),'utf8');
const baseURL = 'https://example.invalid/Sylumina/';
const fontURL = new URL('汇文明朝体.woff2',baseURL).href;
function fontWorker(previous,network) {
  const saved = new Map(), listeners = {};
  const caches = {
    async open(){return {
      async match(url){return saved.get(url)?.clone()},
      async put(url,response){saved.set(url,response)}, async add(){}
    }},
    async match(url){if(url===fontURL)return previous?.clone()},
    async keys(){return ['sylumina-journal-v30']},async delete(){previous=null}
  };
  const self={location:new URL('sw.js',baseURL),skipWaiting(){},clients:{claim(){}},
    addEventListener:(name,fn)=>listeners[name]=fn};
  vm.runInNewContext(workerSource,{self,caches,URL,fetch:network});
  return {
    saved,
    async install(){
      for(const event of ['install','activate']){
        let task;
        listeners[event]({waitUntil:promise=>task=promise});
        await task;
      }
    },
    get(suffix=''){
      let task;
      listeners.fetch({request:{url:fontURL+suffix,destination:'font'}, respondWith:promise=>task=promise});
      return task;
    }
  };
}
test('worker preserves the existing Mincho file through an offline page upgrade',async()=>{
  let hits=0;
  const w=fontWorker(new Response('cached',{headers:{'Content-Type':'font/woff2'}}),async()=>{hits++;throw Error('offline')});
  await w.install();
  assert.equal(await (await w.get()).text(),'cached');
  assert.equal(hits,0);
});
test('worker bypasses stale font on retry and caches the recovered response under the original URL',async()=>{
  let hits=0;
  const w=fontWorker(new Response('bad'),async(url,options)=>{
    hits++; assert.equal(url,fontURL);assert.equal(options.cache,'reload');
    return new Response('new',{headers:{'Content-Type':'font/woff2'}});
  });
  await w.install();
  assert.equal(await (await w.get('?retry=1')).text(),'new');
  assert.equal(await (await w.get()).text(),'new');
  assert.equal(hits,1);
});
test('worker does not store an error page instead of the font',async()=>{
  const w=fontWorker(null,async()=>new Response('oops',{headers:{'Content-Type':'text/html'}}));
  await w.install();
  assert.equal(w.saved.size,0);
});
