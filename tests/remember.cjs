const {test}=require('node:test');
const assert=require('node:assert/strict');
module.exports=function({boot,settings,cartTrial,base,transport,forms,consent,flush,proof,identity,caps,stock,envelope}){
const key='pantry.saved.v1',bundle=!!process.env.BUNDLE;
const MAX_ACCESS_SECONDS=4*60*60, MAX_ACCESS_MS=MAX_ACCESS_SECONDS*1000;
function prefs(){
  const map=new Map([['unrelated','unchanged']]),writes=[];
  return {map,writes,getItem(k){return map.has(k)?map.get(k):null;},
    setItem(k,v){writes.push('set');map.set(k,v);},removeItem(k){writes.push('remove');map.delete(k);}};
}
function runtime(store,enabled=true){
  const b=boot(bundle,enabled);b.env.__localStorageShimmed=true;b.env.localStorage=store;b.events.ready();
  b.status=()=>b.config({op:'status'});return b;
}
function record(input=consent()){return JSON.stringify({v:1,base:input.base,login:input.login,pass:input.pass,uid:'demo'});}
const marker='phone-v1';
async function saveSetup(b){
  const {check}=forms(),start={...check,idle:true,edit:'cart-v2',save:marker};
  const verified=await b.config(start);assert.match(verified,/^verifiedSave:[A-F0-9]{8}$/);
  const {Hint:label,Token:event}=b.out.at(-1),proceed={op:'proceed',base,ticket:check.ticket,label,edit:'cart-v2',save:marker};
  assert.equal(await b.config(proceed),'waiting');assert.equal(b.watch('approveCart',2,event).State,'approvedCart');
  assert.equal(await b.config(proceed),'allowedSave');
  return {event,msg:{...consent(),op:'connectSave',ticket:check.ticket,label,save:marker,editConsent:true,returns:true},
    status:{op:'saveStatus',ticket:check.ticket,label}};
}
test('one-tap: save is verified before shopping access and has a request-specific receipt',async()=>{
  const store=prefs(),b=runtime(store),setup=await saveSetup(b),c=await cartTrial(b);
  assert.deepEqual(store.writes,[]);
  assert.equal(await b.config(setup.msg),'acceptedSave');await flush();
  assert.equal(await b.config(setup.status),'save:saved');
  assert.deepEqual(store.writes,['set']);assert.equal(store.map.get(key),shoppingRecord(record(setup.msg)));
  assert.equal(b.out.at(-1).State,'linked');assert.ok(!b.out.at(-1).Action);assert.equal(c.posts.length,0);
  const card=await c.send('sync');assert.ok(card.Action);assert.equal(card.Token,MAX_ACCESS_SECONDS);
  let page=card;for(let i=0;i<3;i++){page=await c.send('check',page.Action);assert.equal(page.Buzz,1);}
  assert.equal(page.Title,'All collected');assert.equal(c.sim.session.live,true);assert.equal(c.posts.length,3);
  const warm=await launchTrial(store,b);warm.sim.session=null;
  assert.equal((await warm.send('launch')).State,'none');assert.deepEqual(store.writes,['set']);
  const cold=await launchTrial(store);assert.equal(await cold.config(setup.status),'save:unknown');
  assert.equal(cold.requests.length,0);assert.equal(cold.watch('sync',99).State,'setup');
  const next=await cold.send('launch');assert.equal(next.Title,'New trip');assert.equal(next.Hint,'SHOP');assert.ok(next.Action&&!next.Undo&&!next.Buzz);
  assert.equal((await cold.send('check',card.Action)).State,'stale');assert.equal(cold.posts.length,0);
  assert.equal(await cold.config(await prepare(cold)),'forgotten');assert.deepEqual(store.writes,['set','remove']);
  assert.equal((await cold.send('launch')).State,'noLogin');
});
test('one-tap: minimum version, storage preflight, and an eligible empty live trip are distinct',async()=>{
  const unsupported=stock('0.38.0'),store=prefs(),b=runtime(store);let seen=[];
  b.env.fetch=async (url,opt)=>{seen.push(opt);return {url,status:200,redirected:false,text:async()=>envelope(unsupported)};};
  assert.equal(await b.config({...forms().check,idle:true,edit:'cart-v2',save:marker}),'unsupported');
  assert.equal(seen.length,1);assert.equal(seen[0].headers.Authorization,undefined);assert.deepEqual(store.writes,[]);
  assert.ok(!b.out.some(x=>x.State==='confirmCart'));
  b.env.__localStorageShimmed=false;
  assert.equal(await b.config({...forms().check,idle:true,edit:'cart-v2',save:marker}),'noStorage');assert.equal(seen.length,1);
  const {c,go}=await initiate(store);c.sim.items.length=0;c.sim.cart[0].items.length=0;
  assert.equal(await go(),'save:saved');assert.deepEqual(store.writes,['set']);
  const empty=await c.send('sync');assert.equal(empty.Title,'All collected');assert.ok(!empty.Action);assert.equal(c.posts.length,0);
});
test('one-tap: stale staged storage consent and unmarked handoffs cannot save',async()=>{
  const store=prefs(),b=runtime(store),{msg}=await grant(b);
  for(const remember of [true,'shop-v2'])assert.equal(await b.config({...msg,remember}),'blocked');
  for(const op of ['remember','saveShop'])assert.equal(await b.config({op,ticket:msg.ticket,label:msg.label}),'blocked');
  assert.equal(await b.config({...msg,op:'connectSave',save:marker}),'blocked');
  assert.ok(!b.out.some(x=>x.State==='linked'));assert.deepEqual(store.writes,[]);
});
async function grant(b,mode='fresh'){
  const cart=mode!=='view',start={...forms().check,idle:true};
  if(cart)start.edit='cart-v2';if(mode!=='fresh')start.saved=true;
  const answer=await b.config(start);assert.match(answer,cart?/^verifiedEdit:[A-F0-9]{8}$/:/^verified:[A-F0-9]{8}$/);
  const ask=b.out.at(-1);assert.equal(ask.State,cart?'confirmCart':'confirm');
  const {idle,...next}=start;next.op='proceed';next.label=ask.Hint;
  assert.equal(await b.config(next),'waiting');assert.equal(b.watch(cart?'approve':'approveCart',2,ask.Token).State,'stale');
  assert.equal(b.watch(cart?'approveCart':'approve',3,ask.Token).State,cart?'approvedCart':'approved');
  assert.equal(await b.config(next),cart?'allowedEdit':'allowed');
  const {edit,saved,...remaining}=next;
  const msg={...remaining,op:saved?'restore':'connect',consent:true};
  if(!saved)Object.assign(msg,consent());if(cart)Object.assign(msg,{editConsent:true,returns:true});
  return {msg,ask};
}
test('remember: unmarked temporary sign-in never saves and is not a new setup option',async()=>{
  const store=prefs(),b=runtime(store);assert.equal(await b.status(),'none:empty');
  const {msg}=await grant(b);assert.equal(await b.config(msg),'linked');
  const c=await cartTrial(b);assert.equal((await c.send('sync')).Hint,'EDIT');
  assert.equal(await b.status(),'temporary:empty');assert.deepEqual(store.writes,[]);assert.equal(c.posts.length,0);
});
test('remember: simulated disabled gate cannot touch preferences or accept any saved command',async()=>{
  const store=prefs();store.map.set(key,record());let reads=0;
  const b=runtime(store,false);Object.defineProperty(b.env,'localStorage',{get(){reads++;throw Error('disabled');}});
  assert.equal(await b.status(),'none');const {msg}=await grant(b);
  for(const m of [{...msg,remember:true},{op:'prepareForget',ticket:proof()},{op:'forget',ticket:proof(),label:'ABCDEF01'},
    {...forms().check,idle:true,saved:true},{...msg,op:'restore'}])assert.equal(await b.config(m),'blocked');
  assert.equal(await b.config(msg),'linked');const c=await cartTrial(b);
  assert.equal((await c.send('sync')).Hint,'EDIT');assert.equal(reads,0);assert.deepEqual(store.writes,[]);
});
test('remember: opted-in storage is strictly scoped and never migrated, exposed or written on status',async()=>{
  const store=prefs(),b=runtime(store);assert.equal(await b.status(),'none:empty');
  const valid=JSON.parse(record());store.map.set(key,JSON.stringify(valid));assert.equal(await b.status(),'none:saved');
  for(const change of [{v:2},{uid:''},{uid:'bad\nname'},{login:'a:b'},{pass:''},{base:'http://cloud.example.test'},
    {base:base+'/..'},{base:base+'/'},{base:base+'?query'},{editConsent:true},{queue:[]},{undo:1}]){
    store.map.set(key,JSON.stringify({...valid,...change}));assert.equal(await b.status(),'none:invalid');
  }
  for(const bad of ['','not json','null','[]',' '.repeat(4000),JSON.stringify(valid)+' ']){
    store.map.set(key,bad);assert.equal(await b.status(),'none:invalid');
  }
  store.getItem=()=>{throw Error('denied');};assert.equal(await b.status(),'none:unavailable');
  assert.deepEqual(store.writes,[]);assert.equal(b.env.calls.length,0);assert.equal(b.timers.size,0);
  assert.deepEqual(b.out,[{State:'ready'}]);
});
async function initiate(store){
  const b=runtime(store);let now=1000;b.env.now=()=>now;b.advance=ms=>now+=ms;
  const setup=await saveSetup(b),c=await cartTrial(b);
  async function go(){assert.equal(await b.config(setup.msg),'acceptedSave');await flush();return b.config(setup.status);}
  return {b,c,go,...setup};
}
for(const teardown of ['timer','disconnect'])test('review 087: rollback during pending save status cannot break '+teardown,async()=>{
  const store=prefs(),{b,c,msg,status,event}=await initiate(store),network=c.env.fetch;
  let release,signal,clock=1000;
  c.env.fetch=(url,opt)=>{signal=opt.signal;return new Promise(r=>release=()=>r(network(url,opt)));};
  assert.equal(await b.config(msg),'acceptedSave');await flush();assert.ok(release);
  const timer=[...b.timers].find(([,delay])=>delay===18000)[0];
  const times=[1010,1010,1009]; // Last sample regresses while status is being answered.
  b.env.now=()=>times.length?times.shift():clock;
  assert.match(await b.config(status),/^save:(pending|unknown|expired)$/);
  clock=19000;
  if(teardown==='timer')assert.doesNotThrow(timer);
  else assert.equal(await b.config({op:'disconnect'}),'disconnected');
  assert.equal(signal.aborted,true);assert.equal(b.timers.size,0);
  const expected=teardown==='timer'?['save:timeout','save:expired','save:unknown']:['save:cancelled','save:expired','save:unknown'];
  assert.ok(expected.includes(await b.config(status)));
  const settlements=()=>b.out.filter(x=>x.State==='saveFailed'&&x.Token===event);
  assert.ok(settlements().length<=1);const before=b.out.length;
  timer();release();await flush();assert.equal(b.out.length,before);
  assert.equal(await b.config(msg),'blocked');assert.deepEqual(store.writes,[]);
  assert.ok(!b.out.some(x=>x.State==='linked'||x.Action));
});
test('review 087: an observed rollback settles pending save once, even if the clock recovers',async()=>{
  const store=prefs(),{b,c,msg,status,event}=await initiate(store);
  let release,signal;const fetch=c.env.fetch;
  c.env.fetch=(url,opt)=>{signal=opt.signal;return new Promise(r=>release=()=>r(fetch(url,opt)));};
  assert.equal(await b.config(msg),'acceptedSave');await flush();
  b.advance(500);assert.equal(await b.config(status),'save:pending');
  b.advance(-1);assert.equal(await b.config(status),'save:unknown');assert.ok(signal.aborted);
  b.advance(1);const n=b.out.length;release();await flush();
  assert.equal(await b.config(status),'save:unknown');assert.equal(b.out.length,n);
  assert.deepEqual(b.out.filter(x=>x.State==='saveFailed'),[{State:'saveFailed',Hint:'expired',Token:event}]);
  assert.deepEqual(store.writes,[]);assert.ok(!b.out.some(x=>x.State==='linked'||x.Action));
});
for(const end of [119999,120000,122000])test('review 087: slow preflight, save finishes at '+end+' ms from Check address',async()=>{
  const store=prefs(),b=runtime(store),fetch=b.env.fetch;let time=1000,sent=time;
  b.env.now=()=>time;b.env.fetch=(url,opt)=>{time+=7000;return fetch(url,opt);};
  const {msg,status}=await saveSetup(b),c=await cartTrial(b);
  assert.equal(time-sent,7000);assert.equal(b.env.calls.length,1);assert.ok(!b.env.calls[0].options.headers.Authorization);
  time=sent+119000;let release;
  c.sim.intercept=()=>new Promise(r=>{delete c.sim.intercept;release=r;});
  assert.equal(await b.config(msg),'acceptedSave');await flush();assert.ok(release);
  time=sent+end;release();await flush();
  const timely=end<120000;
  assert.deepEqual(store.writes,timely?['set']:[], 'setup cutoff is measured from before preflight');
  assert.equal(await b.config(status),timely?'save:saved':'save:expired');
  assert.equal(b.out.some(x=>x.State==='linked'),timely);assert.equal(c.posts.length,0);
  if(timely)assert.ok((await c.send('sync')).Action);
  else assert.ok(!(await c.send('sync')).Action);
});
for(const phase of ['preflight','approval','proceed','credentials'])test('review 087: setup rollback latches during '+phase,async()=>{
  const store=prefs(),b=runtime(store),fetch=b.env.fetch;let clock=1000,release,signal;
  b.env.now=()=>clock;
  b.env.fetch=(url,opt)=>{signal=opt.signal;return new Promise(r=>release=()=>r(fetch(url,opt)));};
  const verify={...forms().check,idle:true,edit:'cart-v2',save:marker},waiting=b.config(verify);
  assert.ok(release);clock+=7000;
  if(phase==='preflight'){
    assert.equal(await b.status(),'pending');clock--;
    assert.equal(await b.status(),'none:empty');clock++;
    release();assert.equal(await waiting,'expired');assert.ok(!b.out.some(x=>x.State==='confirmCart'));
  }else{
    release();assert.match(await waiting,/^verifiedSave:/);
    const {Hint:label,Token:event}=b.out.at(-1),proceed={op:'proceed',base,ticket:verify.ticket,label,edit:'cart-v2',save:marker};
    if(phase!=='approval')assert.equal(b.watch('approveCart',2,event).State,'approvedCart');
    if(phase==='credentials')assert.equal(await b.config(proceed),'allowedSave');
    clock+=500;assert.equal(await b.status(),'pending');clock--;
    assert.equal(await b.status(),'none:empty');clock++;
    if(phase==='approval')assert.equal(b.watch('approveCart',2,event).State,'expired');
    else if(phase==='proceed')assert.equal(await b.config(proceed),'blocked');
    else assert.equal(await b.config({...consent(),op:'connectSave',ticket:verify.ticket,label,save:marker,editConsent:true,returns:true}),'blocked');
  }
  assert.equal(b.env.calls.length,1);assert.ok(!signal.aborted||phase==='preflight');
  assert.equal(b.timers.size,0);assert.deepEqual(store.writes,[]);
});
test('new save: changing the saved record invalidates even the original shopping action',async()=>{
  const store=prefs(),{b,c,go}=await initiate(store);assert.equal(await go(),'save:saved');
  const item=await c.send('sync');store.map.set(key,record());
  assert.equal((await c.send('check',item.Action)).State,'replaced');assert.equal(c.posts.length,0);
});
test('new save: exact approval, bounded receipt and a single canonical write',async()=>{
  const store=prefs(),{b,c,msg,status,go}=await initiate(store);
  for(const forged of [{label:'bad'},{ticket:proof()},{save:'shop-v2'},{op:'connect'},{returns:false}])
    assert.equal(await b.config({...msg,...forged}),'blocked');
  assert.equal(c.trace.length,0);assert.deepEqual(store.writes,[]);
  assert.equal(await go(),'save:saved');assert.equal(c.trace.length,8);
  for(const forged of [{label:'bad'},{ticket:proof()},{pass:msg.pass},{base}])assert.equal(await b.config({...status,...forged}),'save:unknown');
  assert.equal(await b.config(msg),'blocked');assert.deepEqual(store.writes,['set']);
  assert.equal(store.map.get(key),shoppingRecord(record(msg)));assert.equal(await b.status(),'temporary:saved');
  assert.equal(await b.config({op:'disconnect'}),'disconnected');assert.equal(await b.status(),'none:saved');
  b.advance(120000);assert.equal(await b.config(status),'save:unknown');assert.equal(c.posts.length,0);
  for(const s of [msg.pass,msg.login,msg.base,msg.ticket])assert.ok(!JSON.stringify(b.out).includes(s));
});
test('new save: validation time counts toward the four-hour cap and no action precedes a fresh sync',async()=>{
  const {b,c,go}=await initiate(prefs());
  c.sim.intercept=()=>{delete c.sim.intercept;b.advance(2000);};
  assert.equal(await go(),'save:saved');
  assert.equal((await c.send('list')).State,'stale');
  assert.equal((await c.send('sync')).Token,MAX_ACCESS_SECONDS-2);
  b.advance(MAX_ACCESS_MS-2100);
  const item=await c.send('sync');assert.equal(item.Token,1);assert.ok(item.Action);
  b.advance(100);
  assert.equal((await c.send('check',item.Action)).State,'expired');assert.equal(c.posts.length,0);
});
for(const [fault,result] of Object.entries({denied:'auth',membership:'invalid',redirect:'blocked',invalid:'invalid',none:'none',
    disconnect:'cancelled',cancel:'cancelled',expiry:'expired',timeout:'timeout',rollback:'expired',replaced:'replaced',
    noStorage:'noStorage',changedTrip:'replaced',changedUser:'auth',savedLate:'savedInactive',compareExpiry:'expired'}))
  test('new save: '+fault+' cannot leave a shopping grant or queue a save',async()=>{
    const store=prefs(),{b,c,msg,event,status}=await initiate(store);let release;
    if(fault==='denied')c.sim.status=401;
    if(fault==='membership')c.sim.session.memberIds.push('');
    if(fault==='redirect'){const fetch=c.env.fetch;c.env.fetch=async(...a)=>({...await fetch(...a),redirected:true});}
    if(fault==='invalid')c.sim.items[0].quantity={};
    if(fault==='none')c.sim.session=null;
    if(fault==='savedLate'){const set=store.setItem;store.setItem=(k,v)=>{set(k,v);b.advance(119999);};}
    if(fault==='compareExpiry'){const get=store.getItem;store.getItem=k=>{b.advance(119999);return get(k);};}
    if(fault==='changedTrip'||fault==='changedUser')c.sim.intercept=(p,data,calls)=>{
      if(calls.length===6){if(fault==='changedTrip')c.sim.session.id=72;else c.sim.account='another';}
    };
    if(['disconnect','cancel','expiry','timeout','rollback','replaced','noStorage'].includes(fault))
      c.sim.intercept=()=>new Promise(r=>{delete c.sim.intercept;release=r;});
    if(fault==='expiry'||fault==='savedLate'||fault==='compareExpiry')b.advance(1);
    assert.equal(await b.config(msg),'acceptedSave');await flush();
    if(release){
      assert.equal(await b.config(status),'save:pending');assert.equal((await c.send('launch')).State,'busy');
      assert.ok(!(await c.send('sync')).Action);assert.deepEqual(store.writes,[]);
      if(fault==='disconnect')await b.config({op:'disconnect'});
      if(fault==='cancel')assert.equal(c.watch('cancel',333,event).State,'setup');
      if(fault==='expiry')b.advance(119999);
      if(fault==='timeout')b.advance(18000);
      if(fault==='rollback')b.advance(-1);
      if(fault==='replaced')store.map.set(key,shoppingRecord(record()));
      if(fault==='noStorage')b.env.__localStorageShimmed=false;
      release();await flush();
    }
    assert.equal(c.out.findLast(x=>x.State==='saveFailed')?.Hint,result==='cancelled'?undefined:result);
    assert.equal(await b.config(status),'save:'+(fault==='rollback'?'unknown':result));
    assert.deepEqual(store.writes,fault==='savedLate'?['set']:[]);
    assert.ok(!c.out.some(x=>x.State==='linked'||x.Action));assert.equal(c.posts.length,0);
    assert.equal(await b.config(msg),'blocked');c.sim.session=null;
    assert.ok(!(await c.send('sync')).Action);assert.deepEqual(store.writes,fault==='savedLate'?['set']:[]);
  });
test('remember: recreation restores nothing automatically; saved view is read only and shopping requires new approval',async()=>{
  const store=prefs(),{c:prior,status,msg:input,go}=await initiate(store);
  assert.equal(await go(),'save:saved');
  const previous=await prior.send('sync'),receipt=await prior.send('check',previous.Action);assert.ok(receipt.Undo);
  for(const mode of ['view','shop']){
    const b=runtime(store);let now=20;b.env.now=()=>now;
    assert.equal(b.watch('sync').State,'setup');assert.equal(await b.status(),'none:saved');
    assert.equal(await b.config(input),'blocked');assert.equal(await b.config(status),'save:unknown');assert.equal(b.env.calls.length,0);
    const {msg}=await grant(b,mode);assert.equal(b.env.calls.length,1);
    assert.equal(b.env.calls[0].options.headers.Authorization,undefined);assert.equal(b.env.calls[0].url,base+caps+'?format=json');
    for(const bad of [{login:input.login},{pass:input.pass},{base:base+'/other'},{consent:false},{op:'connect',login:input.login,pass:input.pass},
      {remember:true},mode==='view'?{editConsent:true,returns:true}:{returns:false}])assert.equal(await b.config({...msg,...bad}),'blocked');
    assert.equal(await b.config(msg),'linked');assert.equal(await b.config(msg),'blocked');assert.equal(b.env.calls.length,1);
    const c=await cartTrial(b),network=c.env.fetch;let validated=0;
    c.env.fetch=async(url,opt)=>{
      assert.ok(url.startsWith(base+'/ocs/'));assert.equal(opt.redirect,'error');assert.equal(opt.credentials,'omit');
      assert.ok(opt.headers.Authorization==='Basic '+btoa(input.login+':'+input.pass));validated++;return network(url,opt);
    };
    const item=await c.send('sync');assert.equal(item.State,'item');assert.equal(item.Token,MAX_ACCESS_SECONDS);assert.equal(validated,8);
    assert.equal(item.Undo,undefined);assert.equal(!!item.Action,mode==='shop');assert.notEqual(item.Action,previous.Action);
    for(const op of ['undo','check','return'])assert.equal((await c.send(op,receipt.Action,receipt.Ref)).State,'stale');
    assert.equal(c.posts.length,0);assert.deepEqual(store.writes,['set']);
    if(mode==='shop'){assert.equal((await c.send('check',item.Action)).Buzz,1);assert.equal(c.posts.length,1);}
    now+=MAX_ACCESS_MS;assert.equal(await b.status(),'none:saved');assert.equal(b.watch('sync').State,'expired');
    for(const s of [input.pass,input.login,base])assert.ok(!JSON.stringify(b.out).includes(s));
  }
});
test('remember: address must match exactly, identity mismatch stops before trip, no silent fallback',async()=>{
  const store=prefs();store.map.set(key,record());
  for(const mode of ['view','shop']){
    const b=runtime(store);
    for(const changed of ['https://other.example.test',base+'/wrong',base+'/',base+'#',base.slice(0,-1)]){
      assert.equal(await b.config({...forms().check,base:changed,saved:true,idle:true}),'blocked');
    }
    assert.equal(b.env.calls.length,0);const {msg}=await grant(b,mode);
    assert.equal(await b.config(msg),'linked');const c=await cartTrial(b);c.sim.account='other';
    assert.equal((await c.send('sync')).State,'auth');assert.deepEqual(c.trace,[['GET',identity]]);
    assert.equal(await b.status(),'none:saved');assert.deepEqual(store.writes,[]);
  }
});
test('remember: approval cannot change saved scope, inherit consent or survive record replacement',async()=>{
  for(const fault of ['different','deleted','malformed','storage','expired','cancel','disconnect','redirect','missingFetch']){
    const store=prefs();store.map.set(key,record());const b=runtime(store);
    if(fault==='redirect'||fault==='missingFetch'){
      const old=b.env.fetch;b.env.fetch=fault==='redirect'?async(...a)=>({...await old(...a),redirected:true}):undefined;
      assert.equal(await b.config({...forms().check,saved:true,idle:true}),'blocked');
      assert.ok(!b.out.some(x=>x.State==='confirm'));assert.ok(!b.env.calls.some(x=>x.options.headers.Authorization));continue;
    }
    const {msg,ask}=await grant(b,'shop');
    if(fault==='different')store.map.set(key,record());
    if(fault==='deleted')store.map.delete(key);
    if(fault==='malformed')store.map.set(key,'invalid');
    if(fault==='storage')store.getItem=()=>{throw Error('denied');};
    if(fault==='expired')[...b.timers.keys()][0]();
    if(fault==='cancel')b.watch('cancel',7,ask.Token);
    if(fault==='disconnect')await b.config({op:'disconnect'});
    assert.equal(await b.config(msg),'blocked',fault);assert.equal(b.watch('sync').State,'setup');
    assert.equal(b.env.calls.length,1);assert.deepEqual(store.writes,[]);
  }
});
async function prepare(b){
  const ticket=proof(),reply=await b.config({op:'prepareForget',ticket});
  assert.match(reply,/^forget:[0-9a-f]{32}$/);return {op:'forget',ticket,token:reply.slice(7)};
}
for(const method of ['GET','POST'])test('remember: stale Forget leaves a restored shopping '+method+' and original TTL intact',async()=>{
  const store=prefs(),first=record(),replacement=record();assert.ok(first!==replacement);store.map.set(key,first);
  const b=runtime(store);let now=1000;b.env.now=()=>now;
  const {msg}=await grant(b,'shop');assert.equal(await b.config(msg),'linked');
  const c=await cartTrial(b),item=await c.send('sync');assert.ok(item.Action);assert.equal(item.Token,MAX_ACCESS_SECONDS);
  now+=60000;
  let release,signal;const network=c.env.fetch;
  c.env.fetch=(url,opt)=>{
    if(!signal && opt.method===method){
      signal=opt.signal;
      return new Promise(resolve=>{release=resolve;}).then(()=>network(url,opt));
    }
    return network(url,opt);
  };
  c.watch(method==='POST'?'check':'sync',809,method==='POST'?item.Action:undefined);await flush();assert.ok(signal && !signal.aborted);
  const timers=[...b.timers],n=b.out.length,requests=c.trace.length,remove=await prepare(b);
  store.map.set(key,replacement);
  assert.equal(await b.config(remove),'blocked');assert.equal(await b.config(remove),'blocked');
  assert.ok(store.map.get(key)===replacement);assert.deepEqual(store.writes,[]);
  assert.deepEqual(b.out.slice(n),[],'no reset notice for a stale confirmation');
  assert.equal(signal.aborted,false);assert.deepEqual([...b.timers],timers);assert.equal(c.trace.length,requests);
  assert.equal(await b.status(),'temporary:saved');
  // The stale Forget did not affect the transport; only the exact approved
  // record can still complete it. A changed record is covered separately.
  store.map.set(key,first);
  release();await flush();const replies=b.out.slice(n);assert.equal(replies.length,1);
  assert.equal(replies[0].Seq,809);assert.equal(replies[0].Hint,'EDIT');assert.equal(replies[0].Token,MAX_ACCESS_SECONDS-60);
  assert.equal(!!replies[0].Buzz,method==='POST');assert.equal(c.posts.length,Number(method==='POST'));
  now+=(MAX_ACCESS_MS-60000);assert.equal(await b.status(),'none:saved');assert.equal(c.watch('sync',810).State,'expired');
});
test('remember: ambiguous Forget still ends shopping and aborts held work without claiming deletion',async()=>{
  for(const fault of ['denied','silent','after']){
    const store=prefs();store.map.set(key,record());const b=runtime(store),{msg}=await grant(b,'shop');
    assert.equal(await b.config(msg),'linked');const c=await cartTrial(b);await c.send('sync');
    let release,signal;c.env.fetch=(url,opt)=>{signal=opt.signal;return new Promise(r=>release=r);};
    c.watch('sync',811);await flush();const remove=await prepare(b),n=b.out.length;
    if(fault==='denied')store.getItem=()=>{throw Error('denied');};
    if(fault==='silent')store.removeItem=()=>{};
    if(fault==='after')store.removeItem=k=>{store.map.delete(k);throw Error('lost');};
    assert.equal(await b.config(remove),'forgetUnknown');assert.equal(await b.config(remove),'blocked');
    assert.ok(signal.aborted);assert.equal(b.timers.size,0);release({});await flush();
    assert.deepEqual(b.out.slice(n),[{State:'setup'}]);assert.equal(b.watch('sync',812).State,'setup');
    assert.equal(store.map.has(key),fault!=='after');assert.equal(c.posts.length,0);
  }
});
test('remember: explicit offline Forget removes only the saved key, drops session and ignores late reads',async()=>{
  const store=prefs();store.map.set(key,record());const b=runtime(store),{msg}=await grant(b,'shop');
  assert.equal(await b.config(msg),'linked');const c=await cartTrial(b),item=await c.send('sync');
  let release,signal;c.env.fetch=(url,opt)=>{signal=opt.signal;return new Promise(r=>release=r);};
  c.watch('sync',400);await flush();const n=c.trace.length;
  const remove=await prepare(b);assert.deepEqual(store.writes,[]);assert.ok(!signal.aborted);
  for(const other of [{ticket:proof()},{token:proof()},{pass:'x'}])assert.equal(await b.config({...remove,...other}),'blocked');
  assert.equal(await b.config(remove),'forgotten');assert.equal(b.out.at(-1).State,'setup');
  const count=b.out.length;assert.ok(signal.aborted);release({});await flush();assert.equal(b.out.length,count);
  assert.equal(await b.config(remove),'blocked');assert.equal(b.watch('check',401,item.Action).State,'setup');
  assert.equal(c.posts.length,0);assert.equal(c.trace.length,n);assert.equal(b.timers.size,0);
  assert.deepEqual(store.writes,['remove']);assert.deepEqual([...store.map],[['unrelated','unchanged']]);
  const fresh=runtime(store);assert.equal(await fresh.status(),'none:empty');assert.equal(fresh.env.calls.length,0);
});
test('remember: Forget is one-shot, short lived, retires approval, reports unverified removal and never sends requests',async()=>{
  for(const fault of ['silent','throw','denied','after','expiry','rollback','replaced','pending','discard','invalid']){
    const store=prefs();store.map.set(key,fault==='invalid'?'bad':record());const b=runtime(store);
    let now=1000;b.env.now=()=>now;
    const pending=fault==='pending'?await grant(b,'view'):null;
    const remove=await prepare(b),calls=b.env.calls.length;
    if(fault==='silent')store.removeItem=()=>{};
    if(fault==='throw')store.removeItem=()=>{throw Error('private-detail');};
    if(fault==='denied')store.getItem=()=>{throw Error('private-detail');};
    if(fault==='after')store.removeItem=k=>{store.map.delete(k);throw Error('private-detail');};
    if(fault==='expiry')now+=30000;
    if(fault==='rollback')now--;
    if(fault==='replaced')await b.config({op:'disconnect'});
    if(fault==='discard')assert.equal(await b.config({...remove,op:'cancelForget'}),'discarded');
    const result=await b.config(remove);
    assert.equal(result,['silent','throw','denied','after'].includes(fault)?'forgetUnknown':pending||fault==='invalid'?'forgotten':'blocked',fault);
    assert.equal(await b.config(remove),'blocked');assert.equal(await b.config({op:'prepareForget',ticket:remove.ticket}),'blocked');
    if(pending)assert.equal(await b.config(pending.msg),'blocked');
    if(result==='blocked')assert.ok(store.map.has(key));
    assert.equal(b.env.calls.length,calls);assert.equal(store.map.get('unrelated'),'unchanged');
  }
});
async function phone(b,handler=b.config,input={}){
  const ui=settings(input,handler,b.config);ui.event.ready({target:'pkjs'});await flush();
  ui.tap=async id=>{ui.get(id).onclick();await flush();};return ui;
}
async function freshForm(b,handler,env){
  const p=await phone(b,handler,env),{get,tap}=p;get('base').value=base;await tap('verify');
  b.watch('approveCart',2,b.out.at(-1).Token);await tap('proceed');
  assert.equal(get('access').disabled,false);const input=consent();get('login').value=input.login;get('pass').value=input.pass;
  return p;
}
test('one-tap phone: one submission, no credentials retained, and a delayed/lost handoff still gets its own receipt',async()=>{
  for(const mode of ['held','rejected','dismissed','replaced','unknown']){
    const store=prefs(),b=runtime(store);let late,release,replacement,clock=1000;
    const p=await freshForm(b,m=>{
      if(m.op==='saveStatus' && mode==='unknown')return Promise.resolve('save:unknown');
      if(m.op==='saveStatus' && replacement)return replacement.config(m);
      if(m.op!=='connectSave')return b.config(m);
      if(mode==='unknown')return new Promise(()=>{});
      return b.config(m).then(code=>mode==='rejected'?Promise.reject(Error('internal detail')):new Promise(r=>late=()=>r(code)));
    },{Date:{now:()=>clock}});
    const {get,tap,calls,html,event,timers}=p,c=await cartTrial(b);
    for(const text of ['Sign in and save','plain text','preferences','not a vault','Backups','dedicated','revocable'])assert.ok(html.includes(text),text);
    c.sim.intercept=()=>new Promise(r=>{delete c.sim.intercept;release=r;});
    await tap('connect');await tap('connect');
    const handoff=calls.find(([,m])=>m.pass)[1];assert.equal(handoff.op,'connectSave');assert.equal(handoff.save,marker);
    assert.equal(get('pass').value+get('login').value+get('base').value,'');
    assert.ok(get('credentials').hidden && get('access').disabled);assert.deepEqual(store.writes,[]);
    assert.doesNotMatch(get('status').textContent,/sign-in saved/i);
    if(mode==='dismissed')event.pagehide();
    if(release){release();await flush();}
    if(mode==='dismissed'){
      const p2=await phone(c);assert.match(p2.get('status').textContent,/saved sign-in is on this phone/i);
      assert.doesNotMatch(p2.get('status').textContent,/Sign-in saved\./i);event.pageshow();
    }else if(mode==='replaced'){
      replacement=runtime(store);
      // The new runtime sees the stored preference but cannot recover the old request's receipt.
      assert.equal(await replacement.status(),'none:saved');event.ready({target:'pkjs'});await flush();clock+=25000;
    }else if(mode==='unknown')clock+=25000;
    [...timers.keys()][0]?.();if(late)late();await flush();
    if(mode==='unknown'||mode==='replaced'){
      assert.match(get('status').textContent,/couldn.t confirm/i);
      assert.deepEqual(store.writes,mode==='replaced'?['set']:[]);
    }
    else{assert.match(get('status').textContent,/Sign-in saved\./i);assert.deepEqual(store.writes,['set']);}
    assert.equal(c.posts.length,0);assert.equal(calls.filter(([,m])=>m.pass).length,1);
    for(const [,m] of calls.filter(([,m])=>m.op==='saveStatus')){
      assert.deepEqual(Object.keys(m).sort(),['label','op','ticket']);
      assert.equal(m.ticket,handoff.ticket);assert.equal(m.label,handoff.label);
    }
  }
});
test('remember: saved phone sign-in has one cart flow with explicit scope and confirmation',async()=>{
  const store=prefs(),first=runtime(store),a=await freshForm(first);
  await cartTrial(first);await a.tap('connect');[...a.timers.keys()][0]();await flush();
  const prior=a.calls.find(([,m])=>m.pass)[1];assert.ok(store.map.get(key)===shoppingRecord(record(prior)));
  for(const legacy of [false,true]){
    if(legacy)store.map.set(key,record(prior));
    const b=runtime(store),{get,tap,calls}=await phone(b);assert.equal(get('shop').disabled,false);
    assert.match(get('status').textContent,/saved.*not signed in/i);assert.equal(get('base').value,'');
    assert.equal(b.env.calls.length,0);assert.equal(calls.length,0);await tap('shop');assert.equal(calls.length,0);
    get('base').value=base;await tap('shop');
    assert.equal(calls[0][1].saved,true);assert.equal(calls[0][1].edit,'cart-v2');
    const ask=b.out.at(-1);assert.equal(ask.State,'confirmCart');
    assert.equal(get('cartScope').hidden,false);
    await tap('proceed');assert.equal(get('restore').disabled,true);
    b.watch('approveCart',2,ask.Token);await tap('proceed');
    assert.equal(get('restore').disabled,false);assert.equal(get('access').disabled,true);
    assert.equal(get('credentials').hidden,true);assert.equal(get('bound').textContent,base);
    assert.match(get('restoreScope').textContent,/add.*return selected.*undo/i);
    await tap('connect');assert.equal(b.env.calls.length,1);
    await tap('restore');await tap('restore');assert.equal(get('restore').disabled,true);
    assert.deepEqual(calls.map(([,m])=>m.op),['verify','proceed','proceed','restore']);
    assert.ok(!calls.some(([,m])=>'pass' in m||'login' in m));
    assert.equal(get('base').value+get('bound').textContent,'');assert.equal(b.env.calls.length,1);
    assert.match(get('status').textContent,/watch/i);assert.doesNotMatch(get('status').textContent,/signed in/i);
    const c=await cartTrial(b),item=await c.send('sync');assert.ok(item.Action);assert.equal(c.posts.length,0);
    await tap('disconnect');assert.equal(get('shop').disabled,false);assert.deepEqual(store.writes,['set']);
    assert.ok(!JSON.stringify(calls).includes(prior.pass));
  }
});
test('remember: phone refuses new sign-in if storage is unavailable or a record must be forgotten',async()=>{
  for(const fault of ['invalid','denied']){
    const store=prefs();if(fault==='invalid')store.map.set(key,'broken');else store.getItem=()=>{throw Error('denied');};
    const b=runtime(store),{get,tap}=await phone(b);assert.match(get('status').textContent,/unavailable|invalid/i);
    get('base').value=base;await tap('shop');await tap('verify');await tap('connect');
    assert.equal(b.env.calls.length,0);assert.equal(get('verify').disabled,true);
    assert.equal(get('forget').disabled,fault==='denied');assert.deepEqual(store.writes,[]);
  }
});
test('remember: phone Forget is explicit, offline, scoped, cancellable and recoverable',async()=>{
  for(const fault of ['ok','active','invalid','cancel','hide','timer','replace','silent','lost','newRuntime']){
    const store=prefs();store.map.set(key,fault==='invalid'?'bad':record());const b=runtime(store);
    if(fault==='active'){const a=await grant(b,'view');await b.config(a.msg);}
    let late;const {get,tap,calls,event,timers,html}=await phone(b,m=>m.op==='forget'&&fault==='lost'?new Promise(r=>late=r):b.config(m));
    const n=b.env.calls.length;
    assert.match(html,/backup.*revoke.*Security/i);assert.equal(get('forget').disabled,false);
    await tap('confirmForget');assert.equal(calls.length,0);await tap('forget');assert.equal(calls.length,1);
    assert.equal(get('confirmForget').disabled,false);assert.equal(get('verify').disabled,true);
    assert.deepEqual(store.writes,[]);assert.match(get('title').textContent,/forget/i);
    if(fault==='timer')[...timers.keys()][0]();
    if(fault==='cancel')await tap('keep');
    if(fault==='hide'){event.pagehide();event.pageshow();await flush();}
    if(fault==='newRuntime'){event.ready({target:'pkjs'});await flush();}
    if(fault==='replace')store.map.set(key,record());
    if(fault==='silent')store.removeItem=()=>{};
    await tap('confirmForget');await tap('confirmForget');
    if(fault==='lost'){[...timers.keys()][0]();late('forgotten');await flush();}
    if(['ok','active','invalid'].includes(fault)){
      assert.deepEqual(store.writes,['remove']);assert.match(get('status').textContent,/removed/i);
      assert.equal(get('verify').disabled,false);assert.equal(await b.status(),'none:empty');
    }else{
      assert.ok(store.map.has(key));assert.deepEqual(store.writes,[]);
      if(['replace','silent','lost'].includes(fault))assert.match(get('status').textContent,/couldn.t confirm/i);
      else assert.ok(!calls.some(([,m])=>m.op==='forget'));
    }
    assert.equal(get('confirmForget').disabled,true);assert.equal(b.env.calls.length,n);
  }
});
test('one-tap phone: delayed status cannot settle newer setup or report a stale success',async()=>{
  const store=prefs(),b=runtime(store);let late;
  const p=await freshForm(b,m=>m.op==='saveStatus'?new Promise(r=>late=r):m.op==='connectSave'?Promise.resolve('acceptedSave'):b.config(m));
  await p.tap('connect');[...p.timers.keys()][0]();assert.ok(late);
  await p.tap('disconnect');p.get('base').value=base;await p.tap('verify');
  const code=p.get('code').textContent;assert.match(code,/^[A-F0-9]{8}$/);
  late('save:saved');await flush();assert.equal(p.get('code').textContent,code);
  assert.equal(p.get('approval').hidden,false);assert.deepEqual(store.writes,[]);
  assert.doesNotMatch(p.get('status').textContent,/Sign-in saved\./i);
});
test('remember: a detached settings reply cannot break teardown, resurrect a grant or leak an error',async()=>{
  const store=prefs();store.map.set(key,record());const b=runtime(store);
  let signal,release;const old=b.env.fetch;
  b.env.fetch=(url,opt)=>{signal=opt.signal;return new Promise(r=>release=()=>r(old(url,opt)));};
  const request={...forms().check,saved:true,idle:true};let response;
  const respond=code=>{response=code;throw Error('detached');};
  b.events.configmessage({data:request,respond});const removal=await prepare(b);
  assert.equal(await b.config(removal),'forgotten');assert.equal(response,'blocked');assert.ok(signal.aborted);
  release();await flush();assert.equal(await b.status(),'none:empty');assert.equal(b.out.at(-1).State,'setup');
  assert.doesNotThrow(()=>b.events.configmessage({data:{op:'status'},respond}));
});
test('remember: Forget cancels an authoritative read or a held POST without a late reply, replay or receipt',async()=>{
  for(const submitted of [false,true]){
    const store=prefs();store.map.set(key,record());const b=runtime(store),{msg}=await grant(b,'shop');
    assert.equal(await b.config(msg),'linked');const c=await cartTrial(b),item=await c.send('sync');
    let release;const delay=()=>new Promise(r=>release=r);
    if(submitted)c.sim.before=delay;else c.sim.intercept=p=>p===identity?delay():undefined;
    c.watch(submitted?'check':'sync',808,submitted?item.Action:undefined);await flush();assert.ok(release);
    assert.equal(c.posts.length,Number(submitted));
    assert.equal(await b.config(await prepare(b)),'forgotten');const n=c.trace.length;
    release();await flush();assert.equal(c.posts.length,Number(submitted));assert.equal(c.trace.length,n);
    assert.ok(!c.out.some(x=>x.Seq===808||x.Buzz));assert.equal(c.watch('sync',809).State,'setup');
    assert.equal(await b.status(),'none:empty');assert.equal(b.timers.size,0);
  }
});
test('temporary shopping from a saved sign-in cannot use a replaced saved record',async()=>{
  for(const phase of ['before','pending']){
    const store=prefs();store.map.set(key,record());const b=runtime(store),{msg}=await grant(b,'shop');
    assert.equal(await b.config(msg),'linked');const c=await cartTrial(b),item=await c.send('sync');
    let release;
    if(phase==='pending') {
      c.sim.after=()=>new Promise(r=>release=r);c.watch('check',808,item.Action);await flush();assert.ok(release);
    }
    store.map.set(key,record());
    if(release){release();await flush();}
    else {c.watch('check',808,item.Action);await flush();}
    assert.deepEqual(c.out.filter(x=>x.Seq===808),[{State:'replaced',Seq:808}]);
    assert.equal(c.posts.length,Number(phase==='pending'));
    assert.equal((await c.send('sync')).State,'setup');
  }
});
test('remember: missing, ambiguous or pending replies never claim that a saved record is absent',async()=>{
  const store=prefs();store.map.set(key,record());const b=runtime(store);const {msg}=await grant(b,'view');
  const p=await phone(b);assert.match(p.get('title').textContent,/setup/i);
  assert.equal(p.get('temporary').hidden,true);assert.equal(p.get('shop').disabled,true);
  assert.equal(await b.config(msg),'linked');await p.tap('check');assert.equal(p.get('temporary').hidden,true);
  assert.equal(p.get('forget').disabled,false);assert.equal(p.get('shop').disabled,true);
  for(const answer of ['none:saved:extra','temporary:wrong',undefined,{saved:true}]){
    const ui=settings({},b.config,async()=>answer);ui.event.ready({target:'pkjs'});await flush();
    assert.match(ui.get('title').textContent,/unknown/i);assert.equal(ui.get('temporary').hidden,true);
    assert.equal(ui.get('shop').disabled,true);assert.equal(ui.get('forget').disabled,true);
  }
});
test('remember: UI requires current approval even on saved account; lost restore needs deliberate Disconnect',async()=>{
  for(const fault of ['change','lost','cancel']){
    const store=prefs();store.map.set(key,record());const b=runtime(store);let late;
    const p=await phone(b,m=>m.op==='restore'&&fault==='lost'?new Promise(r=>late=r):b.config(m));
    p.get('base').value=base;await p.tap('shop');const token=b.out.at(-1).Token;
    b.watch('approveCart',2,token);await p.tap('proceed');
    if(fault==='change')p.get('base').value=base+'/wrong';if(fault==='cancel')b.watch('cancel',3,token);
    await p.tap('restore');await p.tap('restore');assert.equal(b.env.calls.length,1);
    if(fault==='lost'){
      [...p.timers.keys()][0]();late('linked');await flush();assert.match(p.get('title').textContent,/uncertain/i);
      assert.equal(p.get('check').disabled,true);assert.equal(p.get('shop').disabled,true);await p.tap('disconnect');
    }
    assert.equal(p.get('verify').disabled,true);assert.equal(await b.status(),'none:saved');
    assert.equal(p.calls.filter(([,m])=>m.op==='restore').length,fault==='change'?0:1);
  }
});
test('remember: no fallback to browser storage without the supported PKJS shim',async()=>{
  const store=prefs();store.map.set(key,record());
  for(const flag of [false,null,undefined,1,'true']){
    const b=runtime(store);let reads=0;b.env.__localStorageShimmed=flag;
    Object.defineProperty(b.env,'localStorage',{get(){reads++;return store;}});
    assert.equal(await b.status(),'none:unavailable');
    assert.equal(await b.config({...forms().check,idle:true,saved:true}),'blocked');
    assert.equal(await b.config({op:'prepareForget',ticket:proof()}),'blocked');
    assert.equal(reads,0);assert.equal(b.env.calls.length,0);
    const {msg}=await grant(b);assert.equal(await b.config(msg),'linked');
  }
  const {b,go}=await initiate(prefs());
  delete b.env.__localStorageShimmed;assert.equal(await go(),'save:noStorage');
  const other=runtime(store),remove=await prepare(other);other.env.__localStorageShimmed=false;
  assert.equal(await other.config(remove),'forgetUnknown');assert.deepEqual(store.writes,[]);
});
if(process.env.PANTRY_086_PBW)test('upgrade 086: retained staged settings cannot consent; an existing v2 record still works',async()=>{
  const {execFileSync}=require('node:child_process'),pbw=process.env.PANTRY_086_PBW;
  const part=name=>execFileSync('unzip',['-p',pbw,name],{encoding:'utf8'});
  assert.equal(JSON.parse(part('appinfo.json')).versionLabel,'0.8.6');
  const store=prefs(),first=runtime(store),oldPage=settings({},first.config,first.config,part('settings.html'));
  const {get,event}=oldPage,click=async id=>{get(id).onclick();await flush();};
  event.ready({target:'pkjs'});await flush();get('base').value=base;await click('verify');
  first.watch('approveCart',2,first.out.at(-1).Token);await click('proceed');
  const input=consent();get('login').value=input.login;get('pass').value=input.pass;await click('optIn');await click('save');
  const attempted=oldPage.calls.find(([,m])=>m.remember)[1];assert.equal(attempted.remember,'shop-v2');
  assert.equal(await first.config({op:'saveShop',ticket:attempted.ticket,label:attempted.label}),'blocked');
  assert.ok(!first.out.some(x=>x.State==='linked'||x.Action));assert.deepEqual(store.writes,[]);assert.equal(first.env.calls.length,1);
  const old=boot(true,true,part('pebble-js-app.js'),env=>{env.localStorage=store;});old.events.ready();
  const {msg}=await grant(old);assert.equal(await old.config({...msg,remember:'shop-v2'}),'linked');
  const previous=await (await cartTrial(old)).send('sync');assert.ok(previous.Action);
  assert.equal(await old.config({op:'saveShop',ticket:msg.ticket,label:msg.label}),'saved');
  assert.equal(store.map.get(key),shoppingRecord(record(msg)));
  const next=await launchTrial(store),view=await next.send('launch');
  assert.equal(view.Hint,'SHOP');assert.ok(view.Action && view.Action!==previous.Action && !view.Undo && !view.Buzz);
  assert.equal((await next.send('check',previous.Action)).State,'stale');assert.equal(next.posts.length,0);
  assert.deepEqual(store.writes,['set']);
});
// Exercise both saved schemas written by the previous PBW, without live
// accounts or persistent fixtures. Both bridge scripts come out of the ZIPs.
if(process.env.PANTRY_082_PBW)test('upgrade 082: saved views require consent, approved shopping carries only its preference',async()=>{
  const {execFileSync}=require('node:child_process'),path=require('node:path');
  const previous=process.env.PANTRY_082_PBW,current='build/'+path.basename(process.cwd())+'.pbw';
  const part=(file,name)=>execFileSync('unzip',['-p',file,name],{encoding:'utf8'});
  const a=JSON.parse(part(previous,'appinfo.json')),b=JSON.parse(part(current,'appinfo.json'));
  assert.equal(a.versionLabel,'0.8.2');assert.equal(b.versionLabel,require('../package.json').version);
  for(const name of ['uuid','usesPermissions','displayName'])assert.deepEqual(a[name],b[name]);
  assert.deepEqual(b.messageKeys,{...a.messageKeys,Route:10016,Shared:10017,DetailPage:10018,Article:10019,Launch:10020});
  function replace(file,store){
    const vm=boot(true,true,part(file,'pebble-js-app.js'),env=>{env.__localStorageShimmed=true;env.localStorage=store;});
    vm.events.ready();return vm;
  }
  for(const already of [false,true]){
    const store=prefs(),old=replace(previous,store),{msg}=await grant(old);
    assert.equal(await old.config({...msg,remember:true}),'linked');const oldTrip=await cartTrial(old);
    const initial=await oldTrip.send('sync');assert.ok(initial.Action);
    assert.equal(await old.config({op:'remember',ticket:msg.ticket,label:msg.label}),'saved');
    let action=initial.Action;
    if(already){
      const earlier=await launchTrial(store,replace(previous,store)),p=await earlier.send('launch');
      const active=await earlier.send('rememberShop',p.Hint.slice(1));assert.ok(active.Action);action=active.Action;
    }
    const before=store.map.get(key),fresh=await launchTrial(store,replace(current,store));fresh.sim.session.id=71;
    let page=await fresh.send('launch');assert.ok(store.map.get(key)===before);
    if(!already){
      assert.match(page.Hint,/^V/);assert.ok(!page.Action);assert.equal((await fresh.send('check',action)).State,'stale');
      page=await fresh.send('rememberShop',page.Hint.slice(1));
    }
    assert.equal(page.Hint,'SHOP');assert.ok(page.Action&&page.Action!==action&&!page.Undo&&!page.Buzz);
    assert.equal((await fresh.send('check',action)).State,'stale');assert.equal(fresh.posts.length,0);
    assert.deepEqual(store.writes,['set','set']);const restarted=await launchTrial(store,replace(current,store));
    const next=await restarted.send('launch');assert.equal(next.Hint,'SHOP');assert.ok(next.Action!==page.Action);
    assert.deepEqual(store.writes,['set','set']);assert.equal(restarted.posts.length,0);
  }
});
// Optional offline compatibility check. Uses the public, pinned stock shim
// with a simulated native bridge. Never write credential data to disk.
if(process.env.PANTRY_UPGRADE==='1')test('remember: archived upgrade and stock shim across replaced VM contexts',async()=>{
  const {execFileSync}=require('node:child_process'),fs=require('node:fs'),vm=require('node:vm');
  const path=require('node:path'),candidate='build/'+path.basename(process.cwd())+'.pbw';
  const workspace=process.env.PANTRY_ARCHIVE_ROOT||'../..';
  const prior=path.join(workspace,'final/Pantry-for-Pebble-0.7.2.pbw');
  const zip=(file,part)=>execFileSync('unzip',['-p',file,part],{encoding:'utf8'});
  assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(prior)).digest('hex'),
    'f130b1d42b437dfffdbbd00d1785480e69f5055d3e99c9de0d987f6ce30f2534');
  const a=JSON.parse(zip(prior,'appinfo.json')),b=JSON.parse(zip(candidate,'appinfo.json'));
  for(const field of ['uuid','displayName','usesPermissions','targetPlatforms','configPage'])assert.deepEqual(a[field],b[field]);
  assert.deepEqual(b.messageKeys,{...a.messageKeys,Route:10016,Shared:10017,DetailPage:10018,Article:10019,Launch:10020});
  assert.equal(b.versionLabel,require('../package.json').version);assert.equal(a.versionLabel,'0.7.2');
  assert.equal(zip(candidate,'settings.html'),fs.readFileSync('settings.html','utf8'));
  const commit='aa974e3c254be34e2346d9dd92037bf133f5bde2';
  const file='libpebble3/src/androidMain/kotlin/io/rebble/libpebblecommon/js/WebViewJSLocalStorageInterface.kt';
  const kotlin=execFileSync('git',['-C',path.join(workspace,'companion-candidate/source'),'show',commit+':'+file],{encoding:'utf8'});
  const install=new vm.Script(kotlin.match(/\bINSTALL_JS: String = """([\s\S]+?)"""\.trimIndent\(\)/)[1]);
  const stores=new Map();
  function replace(pbw,enabled,scope){
    const namespace=scope||JSON.parse(zip(pbw,'appinfo.json')).uuid;
    if(!stores.has(namespace))stores.set(namespace,new Map());const map=stores.get(namespace);
    const current=boot(true,enabled,zip(pbw,'pebble-js-app.js'),env=>{
      env.window=env;
      env._localStorage={getLength:()=>map.size,key:i=>[...map.keys()][i]??null,
        getItem:k=>JSON.stringify(map.get(k)??null),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k),clear:()=>assert.fail('broad erase')};
      install.runInNewContext(env,{timeout:1000});assert.equal(env.__localStorageShimmed,true);
    });
    current.events.ready();current.status=()=>current.config({op:'status'});
    assert.equal(current.watch('sync').State,'setup');assert.equal(current.env.calls.length,0);return current;
  }
  const before=replace(prior,true),old=await grant(before);assert.equal(await before.config(old.msg),'linked');
  const priorItem=await (await cartTrial(before)).send('sync');assert.ok(priorItem.Action);
  assert.equal(stores.get(a.uuid).size,0);
  const unchanged=replace(candidate,false);assert.equal(await unchanged.status(),'none');
  assert.equal(await unchanged.config(old.msg),'blocked');assert.equal(unchanged.env.calls.length,0);
  const first=replace(candidate,true);assert.equal(await first.status(),'none:empty');
  assert.equal(await first.config(old.msg),'blocked');assert.equal(first.env.calls.length,0);
  const p=await freshForm(first);await cartTrial(first);await p.tap('connect');[...p.timers.keys()][0]();await flush();
  assert.equal(await first.status(),'temporary:saved');assert.deepEqual([...stores.get(a.uuid).keys()],[key]);
  for(const ns of [a.uuid+'-config','other'])assert.equal(await replace(candidate,true,ns).status(),'none:empty');
  const disabled=replace(candidate,false);assert.equal(await disabled.status(),'none');assert.equal(disabled.env.calls.length,0);
  const fresh=replace(candidate,true);assert.equal(await fresh.status(),'none:saved');
  assert.equal(fresh.watch('check',7,priorItem.Action).State,'setup');assert.equal(fresh.env.calls.length,0);
  const cold=await launchTrial(null,replace(candidate,true)),view=await cold.send('launch');
  assert.equal(view.Title,'New trip');assert.ok(view.Action&&!view.Undo&&!view.Buzz);assert.equal(view.Hint,'SHOP');
  assert.equal(cold.posts.length,0);
  const {msg}=await grant(fresh,'view');assert.equal(await fresh.config(msg),'linked');
  const read=await cartTrial(fresh);assert.equal((await read.send('sync')).Action,undefined);assert.equal(read.posts.length,0);
  assert.equal(await fresh.config(await prepare(fresh)),'forgotten');
  assert.equal(await replace(candidate,true).status(),'none:empty');assert.equal(stores.get(a.uuid).size,0);
});
async function launchTrial(store,b=runtime(store)){
  const publicGet=boot(bundle).env.fetch,c=await cartTrial(b),privateGet=b.env.fetch,requests=[];
  const offset=b.out.length?Math.max(0,...b.out.map(x=>x.Seq||0)):0;let seq=offset+1000;
  c.send=async(op,token,ref)=>{const id=++seq;c.watch(op,id,token,ref);await flush();return c.out.find(x=>x.Seq===id);};
  b.env.fetch=async(url,opt)=>{
    requests.push({url,opt});
    if(url===base+caps+'?format=json')return publicGet(url,opt);
    // Route the second trip to the same simulated backend with different rows.
    const response=await privateGet(url.replace('/sessions/72/','/sessions/71/'),opt);
    return {...response,url};
  };
  c.sim.session.id=72;c.sim.items[0].name='New trip';c.requests=requests;return c;
}
test('launch: legacy saved account after a completed trip and cold runtime opens the new trip read-only',async()=>{
  const store=saved(),b=runtime(store),{msg}=await grant(b,'shop');
  assert.equal(await b.config(msg),'linked');const prior=await cartTrial(b);let p=await prior.send('sync');
  const action=p.Action,ref=p.Rows;
  for(let i=0;i<3;i++)p=await prior.send('check',p.Action);
  assert.equal(p.State,'done');assert.ok(p.Undo);
  const c=await launchTrial(store);assert.equal(await c.status(),'none:saved');
  assert.equal(c.watch('sync',80).State,'setup','0.8.1 plain sync reproduces the cold setup page');
  assert.equal(c.requests.length,0);assert.equal(await c.config({op:'launch'}),'blocked');
  const view=await c.send('launch');assert.equal(view.State,'item');assert.equal(view.Title,'New trip');
  assert.ok(!view.Action&&!view.Undo&&!view.Buzz&&view.Rows!==ref);assert.match(view.Hint,/^V[a-f0-9]{32}$/);
  assert.equal(c.requests.length,9);assert.ok(c.requests[0].url===base+caps+'?format=json');
  c.requests.forEach(({url,opt},i)=>{assert.equal(opt.method,'GET');assert.equal(opt.redirect,'error');assert.equal(opt.credentials,'omit');
    assert.ok(url.startsWith(base+'/ocs/'));assert.equal(!!opt.headers.Authorization,i!==0);});
  assert.ok(c.requests.some(x=>x.url.includes('/sessions/72/items?')));
  for(const op of ['check','undo','return'])assert.equal((await c.send(op,action)).State,'stale');
  assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);
  for(const s of [consent().pass,consent().login,msg.base])assert.ok(!JSON.stringify(c.out).includes(s));
});
function saved(){const store=prefs();store.map.set(key,record());return store;}
function shoppingRecord(raw){return JSON.stringify({...JSON.parse(raw),v:2,shopping:true});}
async function timedShopping(mode) {
  const store=mode==='ordinary'?prefs():saved(),b=runtime(store);
  let now=1000;b.env.now=()=>now;
  if(mode==='remembered')store.map.set(key,shoppingRecord(store.map.get(key)));
  else assert.equal(await b.config((await grant(b,mode==='ordinary'?'fresh':'shop')).msg),'linked');
  const c=mode==='remembered'?await launchTrial(store,b):await cartTrial(b);
  return {c,store,setAge:ms=>{now=1000+ms;},open:()=>c.send(mode==='remembered'?'launch':'sync')};
}
for(const mode of ['ordinary','saved restore','remembered'])test('four-hour access: '+mode+' works past ten minutes and stops at the original cap',async()=>{
  const {c,store,setAge,open}=await timedShopping(mode),first=await open();
  assert.equal(first.State,'item');assert.ok(first.Action);assert.equal(c.posts.length,0);
  setAge(11*60*1000);
  const refreshed=await c.send('sync');assert.equal(refreshed.State,'item');
  assert.equal(first.Token,MAX_ACCESS_SECONDS);
  assert.equal(refreshed.Token,MAX_ACCESS_SECONDS-11*60);
  const receipt=await c.send('check',refreshed.Action);
  assert.equal(receipt.Buzz,1);assert.equal(c.posts.length,1);
  setAge(MAX_ACCESS_MS-1000);
  const last=await c.send('sync');assert.equal(last.Token,1);assert.ok(last.Action);
  const requests=c.trace.length;
  setAge(MAX_ACCESS_MS);
  assert.equal(await c.status(),mode==='ordinary'?'none:empty':'none:saved');
  assert.equal((await c.send('check',last.Action)).State,'expired');
  assert.equal((await c.send('sync')).State,'setup');
  assert.equal(c.posts.length,1);assert.equal(c.trace.length,requests);assert.deepEqual(store.writes,[]);
});
for(const mode of ['ordinary','remembered'])test('four-hour access: '+mode+' relaunch rotates actions without renewing access',async()=>{
  const {c,store,setAge,open}=await timedShopping(mode),first=await open();
  const [expiry]=c.timers.keys();assert.equal(c.timers.get(expiry),MAX_ACCESS_MS);
  const added=await c.send('check',first.Action);assert.ok(added.Undo);
  setAge(60*1000);
  const early=await c.send('launch');assert.equal(early.Token,first.Token-60);
  setAge(2*60*60*1000);
  const reopened=await c.send('launch');assert.equal(reopened.Hint,'SHOP');assert.equal(reopened.Token,2*60*60);
  assert.ok(reopened.Action&&reopened.Action!==early.Action&&reopened.Action!==added.Action&&!reopened.Buzz&&!reopened.Undo);
  assert.equal((await c.send('undo',added.Action)).State,'stale');assert.equal(c.posts.length,1);
  setAge(MAX_ACCESS_MS-1000);
  const last=await c.send('launch');assert.equal(last.Token,1);
  assert.deepEqual([...c.timers.keys()],[expiry]);
  setAge(MAX_ACCESS_MS);assert.equal((await c.send('check',last.Action)).State,'expired');
  assert.equal((await c.send('sync')).State,'setup');
  const restarted=await c.send('launch');
  if(mode==='remembered'){
    assert.equal(restarted.Token,MAX_ACCESS_SECONDS);assert.ok(restarted.Action&&!restarted.Undo);
    assert.equal((await c.send('check',last.Action)).State,'stale');
  }else assert.equal(restarted.State,'noLogin');
  assert.equal(c.posts.length,1);assert.deepEqual(store.writes,[]);
});
for(const mode of ['ordinary','remembered'])test('review deadline: '+mode+' fails closed on a rollback within the active range',async()=>{
  const {c,store,setAge,open}=await timedShopping(mode),first=await open();
  setAge(MAX_ACCESS_MS-2000);
  const last=await c.send('sync');assert.equal(last.Token,2);assert.ok(last.Action);
  const requests=()=>mode==='remembered'?c.requests.length:c.trace.length;
  const count=requests();
  setAge(MAX_ACCESS_MS-62000);
  const rolled=await c.send(mode==='remembered'?'launch':'sync');
  assert.ok(Number.isInteger(rolled.Launch) && rolled.Launch>0);
  if(mode==='ordinary')assert.equal(rolled.Launch,last.Launch);else assert.notEqual(rolled.Launch,last.Launch);
  assert.deepEqual(rolled,{Seq:rolled.Seq,State:'expired',Launch:rolled.Launch});
  assert.equal((await c.send('launch')).State,'expired');
  // Merely catching up to the last observed time does not revive anything.
  setAge(MAX_ACCESS_MS-2000);
  assert.equal((await c.send('launch')).State,'expired');
  assert.ok(!(await c.send('check',last.Action)).Action);
  assert.equal(requests(),count);assert.equal(c.posts.length,0);
  setAge(MAX_ACCESS_MS);
  if(mode==='ordinary')assert.equal((await c.send('launch')).State,'noLogin');
  else {
    c.sim.account='changed';
    assert.equal((await c.send('launch')).State,'auth');
    const calls=c.requests.slice(count);
    assert.equal(calls.length,2);assert.ok(calls[0].url.startsWith(base+caps));
    assert.equal(calls[0].opt.headers.Authorization,undefined);assert.ok(calls[1].url.startsWith(base+identity));
    c.sim.account='demo';
    setAge(MAX_ACCESS_MS-1);
    assert.equal((await c.send('launch')).State,'expired');assert.equal(c.requests.length,count+2);
    setAge(MAX_ACCESS_MS);
    const reopened=await c.send('launch');
    assert.equal(reopened.Token,MAX_ACCESS_SECONDS);assert.ok(reopened.Action&&reopened.Action!==last.Action);
    assert.equal((await c.send('check',first.Action)).State,'stale');
    assert.equal((await c.send('check',last.Action)).State,'stale');
  }
  assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);
});
test('review deadline: status latches expiry so a rollback cannot revive the old action',async()=>{
  const {c,store,setAge,open}=await timedShopping('remembered'),first=await open();
  const count=c.requests.length,events=c.out.length,timers=[...c.timers];
  setAge(MAX_ACCESS_MS);assert.equal(await c.status(),'none:saved');
  assert.equal(c.requests.length,count);assert.equal(c.out.length,events);assert.deepEqual([...c.timers],timers);
  setAge(MAX_ACCESS_MS-2000);
  assert.equal(await c.status(),'none:saved');
  assert.equal((await c.send('check',first.Action)).State,'expired');
  assert.equal((await c.send('launch')).State,'expired');
  assert.equal(c.requests.length,count);assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);
});
for(const stage of ['read','submitted'])test('review deadline: rollback during held '+stage+' cannot advance the operation',async()=>{
  const {c,store,setAge,open}=await timedShopping('remembered'),first=await open();
  setAge(MAX_ACCESS_MS-2000);
  let release;
  if(stage==='submitted')c.sim.before=()=>new Promise(r=>release=r);
  else c.sim.intercept=()=>new Promise(r=>release=r);
  const seq=first.Seq+100;
  c.watch(stage==='read'?'sync':'check',seq,stage==='read'?undefined:first.Action);await flush();
  assert.ok(release);
  const count=c.requests.length;
  // Roll back less than the time since this operation started. Its own
  // request budget still looks valid; the access clock must catch it.
  setAge(MAX_ACCESS_MS-1000);assert.equal(await c.status(),'temporary:saved');
  setAge(MAX_ACCESS_MS-1500);release();await flush();
  assert.deepEqual(c.out.filter(x=>x.Seq===seq),[{Seq:seq,State:'expired',...(stage==='read'?{Launch:first.Launch}:{})}]);
  assert.equal((await c.send('launch')).State,'expired');assert.equal(c.requests.length,count);
  assert.equal(c.posts.length,Number(stage==='submitted'));assert.deepEqual(store.writes,[]);
});
test('review deadline: reaching the exact cutoff while checking the saved record blocks the next request',async()=>{
  const {c,store,setAge,open}=await timedShopping('remembered'),first=await open();
  const count=c.requests.length,read=store.getItem;let reads=0;
  setAge(MAX_ACCESS_MS-1);
  store.getItem=k=>{if(++reads===2)setAge(MAX_ACCESS_MS);return read(k);};
  const response=await c.send('check',first.Action);
  assert.equal(response.State,'expired');assert.equal(c.requests.length,count);
  assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);
});
test('review deadline: repeated saved relaunches in the final millisecond never start a fresh window',async()=>{
  const {c,store,setAge,open}=await timedShopping('remembered');await open();
  const timers=[...c.timers];
  setAge(MAX_ACCESS_MS-1);
  const pages=[await c.send('launch'),await c.send('launch')];
  assert.deepEqual(pages.map(x=>[x.State,x.Token]),[['item',1],['item',1]]);
  assert.ok(pages[0].Action&&pages[1].Action&&pages[0].Action!==pages[1].Action);
  assert.deepEqual([...c.timers],timers);
  const count=c.requests.length;
  setAge(MAX_ACCESS_MS);
  assert.equal((await c.send('check',pages[1].Action)).State,'expired');
  assert.equal(c.requests.length,count);assert.equal(c.posts.length,0);
  const fresh=await c.send('launch');assert.equal(fresh.Token,MAX_ACCESS_SECONDS);assert.ok(fresh.Action);
  assert.equal((await c.send('check',pages[1].Action)).State,'stale');assert.deepEqual(store.writes,[]);
});
const retryCases=[
  ['capabilities HTTP 503','offline',caps,503],
  ['capabilities HTTP 401','auth',caps,401],
  ['capabilities invalid body','invalid',caps,'invalid'],
  ['capabilities unsupported version','unsupported',caps,'unsupported'],
  ['capabilities timeout','timeout',0,8000],
  ['identity HTTP 401','auth',identity,401],
  ['current trip HTTP 503','offline','/sessions/current',503],
  ['current trip closed','closed','/sessions/current','closed'],
  ['items HTTP 503','offline','/items',503],
  ['review invalid body','invalid','/review','invalid'],
  ['held whole read timeout','timeout',8,18000],
  ['unavailable saved record','noStorage'],
  ['invalid saved record','badSave'],
  ['consecutive failures and lost delivery','offline'],
];
for(const [name,state,path,fault] of retryCases)test('re-review: '+name+' does not renew a saved relaunch',async()=>{
  const {c,store,setAge,open}=await timedShopping('remembered'),first=await open();
  const raw=store.map.get(key),network=c.env.fetch;
  setAge(MAX_ACCESS_MS-500);
  async function rejectAt(suffix,value) {
    c.env.fetch=async (url,opt)=>{
      const response=await network(url,opt);
      if(!url.endsWith(suffix+'?format=json'))return response;
      if(value==='invalid')return {...response,text:async()=>'{'};
      if(value==='unsupported')return {...response,text:async()=>envelope(stock('0.38.0'))};
      if(value==='closed')return {...response,text:async()=>envelope({...c.sim.session,live:false})};
      return {...response,status:value};
    };
    const refused=await c.send('launch');c.env.fetch=network;return refused;
  }
  let refused;
  if(typeof path==='number'){
    const held=await heldLaunch(c,870,path),timeout=[...c.timers].find(([,delay])=>delay===fault)[0];
    timeout();await flush();assert.ok(held.signal.aborted);
    const requests=c.requests.length;held.release();await flush();assert.equal(c.requests.length,requests);
    const replies=c.out.filter(x=>x.Seq===870);assert.equal(replies.length,1);[refused]=replies;
  }else if(path)refused=await rejectAt(path,fault);
  else if(state==='noStorage'){
    const read=store.getItem;store.getItem=()=>{throw Error('unavailable');};
    refused=await c.send('launch');store.getItem=read;
  }else if(state==='badSave'){
    store.map.set(key,'invalid');refused=await c.send('launch');store.map.set(key,raw);
  }else {
    refused=await rejectAt(caps,503);
    assert.equal((await rejectAt(identity,401)).State,'auth');
    assert.equal((await rejectAt('/review','invalid')).State,'invalid');
    const send=c.env.Pebble.sendAppMessage;
    c.env.Pebble.sendAppMessage=()=>{throw Error('lost delivery');};
    assert.equal(await rejectAt(caps,503),undefined);c.env.Pebble.sendAppMessage=send;
  }
  assert.equal(refused.State,state);
  assert.ok(!refused.Action&&!refused.Rows&&!refused.Undo&&!refused.Buzz);
  assert.equal(await c.status(),'none:saved');assert.equal(c.timers.size,0);
  assert.equal((await c.send('check',first.Action)).State,'setup');
  if(name==='consecutive failures and lost delivery'){
    const send=c.env.Pebble.sendAppMessage;
    c.env.Pebble.sendAppMessage=()=>{throw Error('lost successful page');};
    assert.equal(await c.send('launch'),undefined);c.env.Pebble.sendAppMessage=send;
    assert.deepEqual([...c.timers.values()],[500]);
  }
  const start=c.requests.length,retry=await c.send('launch');
  assert.equal(retry.State,'item');assert.equal(retry.Token,1);
  assert.deepEqual([...c.timers.values()],[500]);
  assert.ok(retry.Action&&retry.Action!==first.Action&&!retry.Undo&&!retry.Buzz);
  const reads=c.requests.slice(start);
  assert.equal(reads.length,9);assert.ok(reads[0].url.startsWith(base+caps));
  assert.ok(reads[1].url.startsWith(base+identity));
  assert.ok(reads.every(({opt},i)=>opt.method==='GET'&&!!opt.headers.Authorization===!!i));
  assert.equal((await c.send('check',first.Action)).State,'stale');
  setAge(MAX_ACCESS_MS);
  assert.equal((await c.send('check',retry.Action)).State,'expired');
  const fresh=await c.send('launch');assert.equal(fresh.Token,MAX_ACCESS_SECONDS);assert.ok(fresh.Action!==retry.Action);
  assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);
});
test('re-review: rollback after failed revalidation cannot replace the retained cutoff',async()=>{
  const {c,store,setAge,open}=await timedShopping('remembered'),first=await open(),network=c.env.fetch;
  setAge(MAX_ACCESS_MS-500);
  c.env.fetch=async (url,opt)=>({...await network(url,opt),status:503});
  assert.equal((await c.send('launch')).State,'offline');c.env.fetch=network;
  const count=c.requests.length;
  setAge(MAX_ACCESS_MS-60500);
  assert.equal((await c.send('launch')).State,'expired');assert.equal(c.requests.length,count);
  setAge(MAX_ACCESS_MS);
  const fresh=await c.send('launch');assert.equal(fresh.Token,MAX_ACCESS_SECONDS);assert.ok(fresh.Action!==first.Action);
  assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);
});
for(const flow of ['watch disconnect','phone disconnect','explicit sign-in'])test('re-review control: '+flow+' still ends the old clock deliberately',async()=>{
  const {c,store,setAge,open}=await timedShopping('remembered'),first=await open(),network=c.env.fetch;
  setAge(MAX_ACCESS_MS-500);
  c.env.fetch=async (url,opt)=>({...await network(url,opt),status:503});
  assert.equal((await c.send('launch')).State,'offline');c.env.fetch=network;
  if(flow==='watch disconnect')assert.equal((await c.send('disconnect')).State,'setup');
  if(flow==='phone disconnect')assert.equal(await c.config({op:'disconnect'}),'disconnected');
  if(flow==='explicit sign-in')assert.equal(await c.config((await grant(c,'shop')).msg),'linked');
  const fresh=await c.send(flow==='explicit sign-in'?'sync':'launch');
  assert.equal(fresh.Token,MAX_ACCESS_SECONDS);assert.ok(fresh.Action!==first.Action);
  assert.equal((await c.send('check',first.Action)).State,'stale');
  assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);
});
for(const fault of ['trip','identity','denied'])test('four-hour access: observing server '+fault+' stops old actions after eleven minutes',async()=>{
  const {c,store,setAge,open}=await timedShopping('remembered'),first=await open();
  setAge(11*60*1000);
  if(fault==='trip')c.sim.session.id=71;
  if(fault==='identity')c.sim.account='other';
  if(fault==='denied')c.sim.status=401;
  const refused=await c.send('sync');
  assert.equal(refused.State,fault==='trip'?'replaced':'auth');
  assert.equal((await c.send('check',first.Action)).State,'setup');
  assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);
});
test('four-hour access: collecting the last item leaves the live trip and Undo intact',async()=>{
  const {c,setAge,open}=await timedShopping('ordinary');
  let page=await open();setAge(11*60*1000);
  for(let i=c.sim.items.length;i>0;i--)page=await c.send('check',page.Action);
  assert.equal(page.Title,'All collected');assert.equal(page.State,'done');assert.ok(page.Buzz&&page.Undo);
  assert.equal(c.sim.session.live,true);assert.ok(c.posts.every(({url})=>url.endsWith('/check?format=json')));
  const undone=await c.send('undo',page.Action);assert.equal(undone.State,'item');
  assert.ok(c.posts.at(-1).url.endsWith('/uncheck?format=json'));
});
for(const stage of ['read','submitted'])test('four-hour access: suspended clock expiry during '+stage+' blocks further requests and receipts',async()=>{
  const {c,setAge,open}=await timedShopping('ordinary'),first=await open();
  setAge(MAX_ACCESS_MS-1000);
  let release;
  if(stage==='submitted')c.sim.before=()=>new Promise(r=>release=r);
  else c.sim.intercept=()=>new Promise(r=>release=r);
  const seq=860;
  c.watch(stage==='read'?'sync':'check',seq,stage==='read'?undefined:first.Action);await flush();
  assert.ok(release,'request held just before the cap');
  const requests=c.trace.length;
  setAge(MAX_ACCESS_MS);release();await flush();
  assert.deepEqual(c.out.filter(x=>x.Seq===seq),[{Seq:seq,State:'expired',...(stage==='read'?{Launch:first.Launch}:{})}]);
  assert.equal(c.trace.length,requests);assert.equal(c.posts.length,Number(stage==='submitted'));
  assert.equal((await c.send('sync')).State,'setup');assert.equal(c.timers.size,0);
});
test('shopping preference: explicit watch choice only, then each launch issues a new solo action without a POST',async()=>{
  const store=saved(),raw=store.map.get(key),a=await launchTrial(store);let now=500;a.env.now=()=>now;
  const first=await a.send('launch');assert.match(first.Hint,/^V/);assert.ok(!first.Action);
  const one=await a.send('shop',first.Hint.slice(1));assert.ok(one.Action);assert.deepEqual(store.writes,[]);
  const view=await a.send('launch');assert.match(view.Hint,/^V/);const ticket=view.Hint.slice(1);
  assert.equal(await a.config({op:'rememberShop',ticket,token:ticket}),'blocked');
  assert.equal((await a.send('rememberShop',one.Action)).State,'stale');assert.deepEqual(store.writes,[]);
  now+=60000;const item=await a.send('rememberShop',ticket);
  assert.equal(item.Hint,'SHOP');assert.equal(item.Token,MAX_ACCESS_SECONDS-60);assert.ok(item.Action&&item.Action!==one.Action);
  assert.ok(!item.Buzz&&!item.Undo);assert.equal(a.posts.length,0);assert.deepEqual(store.writes,['set']);
  assert.ok(store.map.get(key)===shoppingRecord(raw));assert.deepEqual([...store.map.keys()],['unrelated',key]);
  assert.equal((await a.send('rememberShop',ticket)).State,'stale');
  const added=await a.send('check',item.Action);assert.equal(added.Buzz,1);assert.ok(added.Undo);
  now+=30000;const warm=await a.send('launch');assert.equal(warm.Hint,'SHOP');assert.equal(warm.Token,MAX_ACCESS_SECONDS-90);
  assert.ok(!warm.Undo&&!warm.Buzz&&warm.Action!==added.Action);assert.equal(a.posts.length,1);
  const b=await launchTrial(store);b.sim.session.id=71;b.sim.items[0].name='Later trip';
  const fresh=await b.send('launch');assert.equal(fresh.Hint,'SHOP');assert.equal(fresh.Title,'Later trip');
  assert.ok(fresh.Action&&fresh.Action!==warm.Action&&!fresh.Undo&&!fresh.Buzz);assert.equal(b.requests.length,9);
  assert.ok(b.requests.every(({opt},i)=>opt.method==='GET'&&opt.redirect==='error'&&opt.credentials==='omit'&&!!opt.headers.Authorization===!!i));
  for(const old of [ticket,one.Action,added.Action,warm.Action])assert.equal((await b.send('check',old)).State,'stale');
  assert.equal(b.posts.length,0);assert.equal((await b.send('check',fresh.Action)).Buzz,1);assert.equal(b.posts.length,1);
  assert.deepEqual(store.writes,['set']);assert.equal(await b.config(await prepare(b)),'forgotten');
  assert.deepEqual(store.writes,['set','remove']);assert.equal((await b.send('launch')).State,'noLogin');
});
test('shopping preference: no stale recovery, Settings payload, or superseded launch may finish approval',async()=>{
  const store=saved(),c=await launchTrial(store),view=await c.send('launch'),token=view.Hint.slice(1);
  c.events.appmessage({payload:{Op:'rememberShop',Seq:123,Token:token,Other:1}});await flush();
  assert.ok(!c.out.find(x=>x.Seq===123));assert.equal((await c.send('rememberShop',token,'extra')).State,'stale');
  let release;c.sim.intercept=()=>new Promise(r=>{delete c.sim.intercept;release=r;});
  c.watch('rememberShop',124,token);await flush();assert.ok(release);
  assert.equal((await c.send('sync','recover')).State,'busy');assert.deepEqual(store.writes,[]);
  const fresh=await c.send('launch');assert.match(fresh.Hint,/^V/);release();await flush();
  assert.equal((await c.send('rememberShop',token)).State,'stale');assert.deepEqual(store.writes,[]);
  assert.ok(!c.out.some(x=>x.Action||x.Seq===124));assert.equal(c.posts.length,0);
});
test('shopping preference: view choice on phone is not escalated on a warm launch',async()=>{
  const store=saved();store.map.set(key,shoppingRecord(record()));const b=runtime(store);
  let now=1000;b.env.now=()=>now;const {msg}=await grant(b,'view');assert.equal(await b.config(msg),'linked');
  const c=await launchTrial(store,b);assert.ok(!(await c.send('sync')).Action);now+=60000;
  const p=await c.send('launch');assert.equal(p.State,'item');assert.ok(!p.Action&&!p.Hint);assert.equal(p.Token,MAX_ACCESS_SECONDS-60);
  assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);
});
test('shopping preference: only exact opt-in records survive; bad or extra fields never authorize',async()=>{
  const ok=JSON.parse(shoppingRecord(record()));
  for(const delta of [{v:1},{v:3},{shopping:'true'},{shopping:1},{shopping:false},{uid:''},{action:'old'},{approval:true},{queue:[]},{undo:1}]){
    const store=saved();store.map.set(key,JSON.stringify({...ok,...delta}));const c=await launchTrial(store);
    assert.equal((await c.send('launch')).State,'badSave');assert.equal(c.requests.length,0);assert.deepEqual(store.writes,[]);
  }
});
test('shopping preference: denied, late, interrupted or changed approvals do not write',async()=>{
  for(const fault of ['scope','store','owner','member','account','late','stale','expire','fraction','replace','forget','disconnect','remove','timeout']){
    const store=saved(),c=await launchTrial(store);let now=500;c.env.now=()=>now;
    let p=await c.send('launch');
    if(fault==='fraction'){now+=MAX_ACCESS_MS-2000;p=await c.send('sync');assert.equal(p.Token,2);now+=1500;}
    const token=p.Hint.slice(1);
    if(fault==='scope')c.sim.session.id=71;
    if(fault==='store')c.sim.session.activeStoreId=999;
    if(fault==='owner')c.sim.session.userId='stranger';
    if(fault==='member')c.sim.session.memberIds=['second'];
    if(fault==='account')c.sim.account='other';
    if(fault==='stale')await c.send('sync');
    if(fault==='late')now+=119999;
    const hold=['late','expire','fraction','replace','forget','disconnect','remove','timeout'].includes(fault);
    if(hold){
      let release,n=0;c.sim.intercept=()=>{if(++n===8)return new Promise(r=>release=r);};
      c.watch('rememberShop',790,token);await flush();assert.ok(release);assert.deepEqual(store.writes,[]);
      if(fault==='late')now++;
      if(fault==='expire')now+=MAX_ACCESS_MS;
      if(fault==='fraction')now+=500;
      if(fault==='replace')store.map.set(key,record());
      if(fault==='remove')store.map.delete(key);
      if(fault==='forget')assert.equal(await c.config(await prepare(c)),'forgotten');
      if(fault==='disconnect')await c.config({op:'disconnect'});
      if(fault==='timeout')[...c.timers].find(([,ms])=>ms===18000)[0]();
      release();await flush();
    }else await c.send('rememberShop',token);
    assert.deepEqual(store.writes,fault==='forget'?['remove']:[],fault);
    assert.ok(!c.out.some(x=>x.Action||x.Hint==='SHOP'),fault);assert.equal(c.posts.length,0);
    assert.ok(!(await c.send('rememberShop',token)).Action);
  }
});
test('shopping preference: absent or ambiguous save acknowledgement never returns an action or retries',async()=>{
  for(const fault of ['denied','silent','after','replace']){
    const store=saved(),c=await launchTrial(store),view=await c.send('launch');let count=0;
    const replacement=record();store.setItem=(k,v)=>{
      count++;if(fault==='denied')throw Error('refused');if(fault==='silent')return;
      store.map.set(k,fault==='replace'?replacement:v);if(fault==='after')throw Error('late');
    };
    const page=await c.send('rememberShop',view.Hint.slice(1));assert.equal(page.State,'saveUnknown');
    assert.ok(!page.Action&&!page.Rows);assert.equal(c.timers.size,0);
    assert.equal((await c.send('sync')).State,'setup');assert.ok(!(await c.send('rememberShop',view.Hint.slice(1))).Action);
    assert.equal(count,1);assert.equal(c.posts.length,0);if(fault==='replace')assert.ok(store.map.get(key)===replacement);
  }
});
test('saved shopping, legacy upgrade and new phone save all need separate shared approval without persisting it',async()=>{
  for(const kind of ['saved','legacy','new']) {
    let c,offer,store;
    if(kind==='new') {
      store=prefs();const setup=await initiate(store);c=setup.c;
      c.sim.session.memberIds.push('peer');assert.equal(await setup.go(),'save:saved');offer=await c.send('sync');
    }else{
      store=saved();if(kind==='saved')store.map.set(key,shoppingRecord(record()));
      c=await launchTrial(store);c.sim.session.memberIds.push('peer');
      offer=await c.send('launch');
      if(kind==='legacy'){
        assert.match(offer.Hint,/^V/);assert.ok(!offer.Action && !offer.Shared);
        assert.equal((await c.send('allowShared',offer.Token)).State,'stale');
        offer=await c.send('rememberShop',offer.Hint.slice(1));
      }
      assert.equal(offer.Hint,'SHOP');
    }
    const raw=store.map.get(key),writes=store.writes.slice();
    assert.equal(offer.Shared,'ask');assert.ok(offer.Action && !offer.Buzz && !offer.Undo);
    assert.equal((await c.send('check',offer.Action)).State,'stale');assert.equal(c.posts.length,0);
    assert.equal((await c.send('sharedBack',offer.Action)).State,'setup');
    if(kind!=='new'){
      const again=await c.send('launch');assert.equal(again.Shared,'ask');
      assert.equal((await c.send('allowShared',offer.Action)).State,'stale');
      const approved=await c.send('allowShared',again.Action);assert.equal(approved.Shared,'yes');
      assert.equal((await c.send('sync')).Shared,'yes');
    }
    assert.equal(store.map.get(key),raw);assert.deepEqual(store.writes,writes);
    assert.equal(c.posts.length,0);
  }
});
test('shopping preference: opening a new trip validates identity, ownership, store, both scope reads and controls',async()=>{
  for(const fault of ['identity','noTrip','member','owner','store','closed','changed','controls','replaced','downgrade','timeout']){
    const store=saved();store.map.set(key,shoppingRecord(record()));const c=await launchTrial(store);
    if(fault==='identity')c.sim.account='changed';
    if(fault==='noTrip')c.sim.session=null;
    if(fault==='member')c.sim.session.memberIds.push(null);
    if(fault==='owner')c.sim.session.userId='other';
    if(fault==='store')c.sim.session.activeStoreId=999;
    if(fault==='closed')c.sim.session.live=false;
    if(fault==='controls')delete c.env.Request;
    if(fault==='changed')c.sim.intercept=p=>{if(p.endsWith('/review'))c.sim.session.id=71;};
    if(['replaced','downgrade','timeout'].includes(fault)){
      const a=await heldLaunch(c,775,8);
      if(fault==='timeout')[...c.timers].find(([,ms])=>ms===18000)[0]();
      else store.map.set(key,fault==='downgrade'?record():shoppingRecord(record()));
      a.release();await flush();
    }else await c.send('launch');
    const p=c.out.at(-1);assert.ok(!p.Hint&&!p.Action&&!p.Buzz&&!p.Rows,fault);
    assert.equal(p.State,({identity:'auth',noTrip:'none',member:'invalid',owner:'invalid',store:'invalid',closed:'closed',changed:'replaced',controls:'blocked',replaced:'replaced',downgrade:'replaced',timeout:'timeout'})[fault],fault);
    if(fault==='identity')assert.equal(c.requests.length,2);
    assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);assert.equal(c.timers.size,0);
  }
});
test('shopping preference: held POST never grants a stale receipt after interruption or record replacement',async()=>{
  for(const fault of ['restart','forget','downgrade','expire','recoveryTrip']){
    const store=saved();store.map.set(key,shoppingRecord(record()));const c=await launchTrial(store);
    let now=500;c.env.now=()=>now;const p=await c.send('launch');assert.ok(p.Action);
    let release;c.sim.after=()=>new Promise(r=>{delete c.sim.after;release=r;});
    const seq=p.Seq+100;c.watch('check',seq,p.Action);await flush();assert.ok(release);
    const post=c.posts[0];assert.ok(post && !post.opt.signal.aborted);
    if(fault==='restart') {
      const page=await c.send('launch');assert.ok(page.Action && page.Action!==p.Action && !page.Undo && !page.Buzz);
      assert.ok(post.opt.signal.aborted);
    }
    if(fault==='forget')assert.equal(await c.config(await prepare(c)),'forgotten');
    if(fault==='downgrade')store.map.set(key,record());
    if(fault==='expire')now+=MAX_ACCESS_MS;
    if(fault==='recoveryTrip'){
      c.sim.session.id=71;c.watch('sync',seq+1,'recover');await flush();
      assert.equal(c.out.find(x=>x.Seq===seq+1).State,'replaced');assert.ok(post.opt.signal.aborted);
    }
    release();await flush();assert.equal(c.posts.length,1,fault);assert.ok(!c.out.some(x=>x.Buzz||x.Undo));
    const reply=c.out.find(x=>x.Seq===seq);
    if(fault==='expire'||fault==='downgrade')assert.equal(reply.State,fault==='expire'?'expired':'replaced');else assert.equal(reply,undefined);
    assert.ok(!(await c.send('check',p.Action)).Buzz);assert.equal(c.posts.length,1);
  }
});
test('opening during an unresolved saved POST never changes the pinned trip or saved account',async()=>{
  for(const changed of ['trip','account']) {
    const store=saved();store.map.set(key,shoppingRecord(record()));const c=await launchTrial(store),p=await c.send('launch');
    let release;c.sim.after=()=>new Promise(r=>release=r);
    c.watch('check',p.Seq+100,p.Action);await flush();assert.ok(release);
    if(changed==='trip')c.sim.session.id=71;else store.map.set(key,shoppingRecord(record()));
    const n=c.requests.length,r=await c.send('launch');
    assert.equal(r.State,'replaced',changed);assert.ok(!r.Action && !r.Buzz && !r.Undo);
    const reads=c.requests.slice(n);assert.equal(reads.length,changed==='trip'?2:0);
    assert.ok(reads.every(x=>x.opt.method==='GET'));assert.ok(c.posts[0].opt.signal.aborted);
    release();await flush();assert.equal(c.posts.length,1);assert.ok(!c.out.find(x=>x.Seq===p.Seq+100));
  }
});
test('shopping preference: expired by delivery after readback returns no grant',async()=>{
  const store=saved(),c=await launchTrial(store);let now=500;c.env.now=()=>now;
  const p=await c.send('launch'),write=store.setItem;store.setItem=(k,v)=>{write(k,v);now+=MAX_ACCESS_MS;};
  const page=await c.send('rememberShop',p.Hint.slice(1));assert.equal(page.State,'expired');
  assert.ok(!page.Action&&!page.Rows);assert.deepEqual(store.writes,['set']);assert.equal(c.timers.size,0);
  assert.equal((await c.send('sync')).State,'setup');assert.equal(c.posts.length,0);
});
// Replay the actual bridge dictionaries through the native callbacks. No
// credentials or server input: the same simulated backend as the other tests.
test('cart wait: delayed bridge replies keep the aisle on screen without granting or repeating a change',async t=>{
  const {execFileSync}=require('node:child_process'),fs=require('node:fs'),path=require('node:path');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'pantry-wait-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const bin=path.join(dir,'aisle'),keys=require('../package.json').pebble.messageKeys;
  execFileSync('cc',['-std=c11','-Itests','tests/aisle.c','-o',bin]);
  for(const mode of ['ordinary','saved','remember','returning','newSave','temporary'])await t.test(mode,async()=>{
    const packets=[];let c,seq=0;
    if(mode==='ordinary'){
      const b=runtime(prefs()),{ask,msg}=await grant(b);
      packets.push(ask,b.out.at(-1));assert.equal(await b.config(msg),'linked');
      packets.push(b.out.at(-1));seq=3;c=await cartTrial(b);
    }else if(mode==='newSave'){
      const store=prefs(),first=runtime(store),setup=await freshForm(first);
      const prior=await cartTrial(first);await setup.tap('connect');[...setup.timers.keys()][0]();await flush();
      assert.equal(prior.posts.length,0);assert.deepEqual(store.writes,['set']);c=await launchTrial(store);
    }else if(mode==='temporary'){
      const b=runtime(prefs());await b.config((await grant(b)).msg);c=await cartTrial(b);
      c.watch('sync',100);await flush();assert.ok(c.out.at(-1).Action);c.out.length=0; // new watch, unrelated sequence space
    }else {
      const store=saved();if(mode==='returning')store.map.set(key,shoppingRecord(record()));
      c=await launchTrial(store);
    }
    c.sim.items.push({...c.sim.items[0],id:99});
    c.sim.items.forEach((row,i)=>{row.name=['Pear','Lime','Berry','Bun'][i];});
    async function delayed(op,token){
      const check=op==='check',hook=check?'before':'intercept',before=c.posts.length;
      let release;c.sim[hook]=()=>new Promise(r=>{release=r;delete c.sim[hook];});
      c.watch(op,++seq,token);await flush();assert.ok(release,op);
      assert.equal(c.posts.length,before+Number(check));assert.ok(!c.out.find(x=>x.Seq===seq));
      release();await flush();const page=c.out.find(x=>x.Seq===seq);
      assert.ok(page,op);assert.equal(c.posts.length,before+Number(check));
      assert.equal(page.Buzz,check?1:undefined);packets.push(page);return page;
    }
    let page=await delayed(mode==='ordinary'?'sync':'launch');
    if(mode==='saved'||mode==='remember'){
      if(mode==='saved')page=await delayed('sync');
      assert.match(page.Hint,/^V/);assert.ok(!page.Action&&!page.Undo);
      page=await delayed('rememberShop',page.Hint.slice(1));assert.equal(c.posts.length,0);
    }
    const initial=mode==='ordinary'?'EDIT':'SHOP';
    for(const name of ['Pear','Lime','Berry','Bun']){
      assert.equal(page.Hint,name==='Pear'?initial:'EDIT');assert.equal(page.Title,name);
      page=await delayed('check',page.Action);assert.equal(page.Undo,name);
    }
    assert.equal(page.State,'done');assert.equal(c.posts.length,4);
    // Keep field types and embedded tab/newline row separators intact.
    const input=packets.flatMap(p=>keys.map(k=>p[k]===undefined?'':(typeof p[k]==='number'?'n':'s')+p[k])).join('\0')+'\0';
    execFileSync(bin,['--bridge',mode],{input,stdio:['pipe','pipe','pipe']});
  });
});
test('launch: extra app fields or config messages never start saved access or promote it',async()=>{
  const c=await launchTrial(saved());
  const malformed=async(Op,Token)=>{
    const n=c.requests.length;
    for(const extra of [{State:'ready'},{Action:proof()},{login:'unexpected'}]){
      c.events.appmessage({payload:{Op,Seq:700,Token,...extra}});await flush();
      assert.equal(c.requests.length,n);
    }
    assert.equal(await c.config({op:Op,token:Token,ticket:proof()}),'blocked');assert.equal(c.requests.length,n);
  };
  await malformed('launch');const view=await c.send('launch');await malformed('shop',view.Hint.slice(1));
  assert.equal((await c.send('shop',view.Hint.slice(1))).Hint,'EDIT');assert.equal(c.posts.length,0);
});
test('launch: promotion must not turn a timed out approval into delayed edit access',async()=>{
  const c=await launchTrial(saved()),view=await c.send('launch');let release;
  c.sim.intercept=()=>new Promise(r=>release=r);c.watch('shop',701,view.Hint.slice(1));await flush();
  const before=c.requests.length;const deadline=[...c.timers].find(([,delay])=>delay===18000)[0];
  deadline();assert.equal(c.requests.length,before);release();await flush();
  assert.equal(c.out.at(-1).State,'timeout');assert.equal(c.timers.size,0);
  assert.equal(await c.status(),'none:saved');assert.ok(!c.out.some(x=>x.Action));
});
test('launch: unavailable, empty, corrupt, no trip, auth and network states stay distinct and retryable',async()=>{
  for(const [fault,state] of Object.entries({empty:'noLogin',invalid:'badSave',unavailable:'noStorage',none:'none',
    auth:'auth',redirect:'blocked',offline:'offline',issuer:'auth',unsupported:'unsupported'})){
    const store=saved(),c=await launchTrial(store),fetch=c.env.fetch;
    if(fault==='empty')store.map.delete(key);if(fault==='invalid')store.map.set(key,'invalid');
    if(fault==='unavailable')c.env.__localStorageShimmed=false;
    if(fault==='none')c.sim.session=null;if(fault==='auth')c.sim.status=401;if(fault==='issuer')c.sim.account='other';
    if(fault==='redirect')c.env.fetch=async(...args)=>({...await fetch(...args),redirected:true});
    if(fault==='offline')c.env.fetch=async()=>{throw Error('offline');};
    if(fault==='unsupported')c.env.fetch=async(...args)=>({...await fetch(...args),text:async()=>envelope({})});
    assert.equal((await c.send('launch')).State,state,fault);assert.equal(c.posts.length,0);
    if(['auth','issuer'].includes(fault))assert.equal(c.requests.length,2);
    if(['empty','invalid','unavailable'].includes(fault))assert.equal(c.requests.length,0);
    assert.equal(c.out.length,2);assert.deepEqual(store.writes,[]);assert.equal(c.timers.size,0,fault);
    assert.equal(c.watch('sync',99).State,'setup');
    if(fault==='offline'){c.env.fetch=fetch;assert.equal((await c.send('launch')).Title,'New trip');}
  }
});
test('launch: saved startup cannot displace manual setup or a live temporary grant; malformed inputs are inert',async()=>{
  const store=saved(),b=runtime(store);const {msg}=await grant(b,'view');
  assert.equal(b.watch('launch',404).State,'busy');assert.equal(await b.config(msg),'linked');
  const c=await launchTrial(store,b);assert.equal((await c.send('launch','recover')).State,'stale');
  assert.equal((await c.send('launch',undefined,'bad')).State,'stale');assert.equal(c.requests.length,0);
  const temp=runtime(prefs()),a=await grant(temp);await temp.config(a.msg);const t=await cartTrial(temp);
  assert.equal((await t.send('sync')).Hint,'EDIT');assert.equal(t.trace.length,8);
  assert.equal((await t.send('launch')).Title,'Pears');assert.equal(await temp.status(),'temporary:empty');
});
test('launch: a live temporary cart revalidates the same scope with fresh actions, original TTL and no old Undo',async()=>{
  const b=runtime(prefs());let now=20;b.env.now=()=>now;
  await b.config((await grant(b)).msg);const c=await cartTrial(b);
  const item=await c.send('sync'),receipt=await c.send('check',item.Action);assert.ok(receipt.Undo);
  now+=60000;
  for(const op of ['launch','sync','review','list']){
    const page=await c.send(op);assert.ok(page.Title);assert.equal(page.Token,MAX_ACCESS_SECONDS-60);
    assert.equal(page.Hint,op==='launch'?'SHOP':'EDIT',op);
    assert.ok(page.Action&&page.Action!==item.Action&&page.Action!==receipt.Action&&!page.Undo&&!page.Buzz,op);
    if(op==='launch')assert.notEqual(page.Rows.split('\t')[0],item.Rows.split('\t')[0]);
  }
  assert.equal((await c.send('undo',receipt.Action)).State,'stale');assert.equal(c.posts.length,1);
  const latest=await c.send('launch');assert.equal(latest.Token,MAX_ACCESS_SECONDS-60);assert.equal(c.posts.length,1);
  assert.equal((await c.send('check',latest.Action)).Buzz,1);assert.equal(c.posts.length,2);
  now+=(MAX_ACCESS_MS-60000);assert.equal((await c.send('sync')).State,'expired');assert.equal(await b.status(),'none:empty');
});
test('launch: temporary cart cannot cross scope, credit a lost write or displace another saved account',async()=>{
  for(const fault of ['scope','identity','lost','closed','removed','held','suspended','otherLogin']){
    const store=prefs(),b=runtime(store);let now=500;b.env.now=()=>now;
    await b.config((await grant(b)).msg);const c=await cartTrial(b),item=await c.send('sync');
    let release;if(fault==='lost')c.sim.after=()=>new Promise(r=>release=r);
    if(fault==='held')c.sim.intercept=()=>new Promise(r=>{delete c.sim.intercept;release=r;});
    if(['held','lost'].includes(fault)){
      c.watch(fault==='held'?'sync':'check',820,fault==='held'?undefined:item.Action);await flush();assert.ok(release);
    }
    if(fault==='scope')c.sim.session.listIds.push(999);
    if(fault==='identity')c.sim.account='other';
    if(fault==='closed')c.sim.session=null;
    if(fault==='removed')c.sim.session.memberIds=['other'];
    if(fault==='suspended')c.sim.intercept=()=>{now+=MAX_ACCESS_MS;};
    if(fault==='otherLogin')store.map.set(key,shoppingRecord(record()));
    c.trace.length=0;const p=await c.send('launch');
    if(release){release();await flush();assert.ok(!c.out.find(x=>x.Seq===820));}
    if(['held','otherLogin','lost'].includes(fault)) {
      assert.ok(p.Hint==='SHOP'&&p.Action&&p.Action!==item.Action,fault);
      if(fault==='lost')assert.notEqual(p.Title,item.Title);else assert.equal(p.Title,item.Title);
      assert.equal(c.trace.length,8);assert.ok(c.trace.every(([method])=>method==='GET'));
    } else assert.ok(!p.Hint&&!p.Action,fault);
    assert.ok(!p.Undo&&!p.Buzz&&!p.Ref,fault);
    assert.equal(c.posts.length,Number(fault==='lost'));assert.deepEqual(store.writes,[]);
    assert.ok(!(await c.send('check',item.Action)).Buzz);assert.equal(c.posts.length,Number(fault==='lost'));
  }
});
test('launch: watch restart during a one-trip saved approval or edit retires it before revalidating view-only',async()=>{
  for(const step of ['shop','check']){
    const c=await launchTrial(saved()),view=await c.send('launch');
    const page=step==='shop'?view:await c.send('shop',view.Hint.slice(1));
    const token=step==='shop'?view.Hint.slice(1):page.Action, seq=page.Seq+100;
    let release,signal;const network=c.env.fetch;
    c.env.fetch=(url,opt)=>{const response=network(url,opt);signal=opt.signal;c.env.fetch=network;return new Promise(r=>release=()=>r(response));};
    c.watch(step,seq,token);await flush();assert.ok(release);
    const reopened=await c.send('launch');assert.match(reopened.Hint||'',/^V/);assert.ok(!reopened.Action&&!reopened.Undo);
    const count=c.requests.length;assert.ok(signal.aborted);release();await flush();assert.equal(c.requests.length,count);
    assert.equal(c.posts.length,Number(step==='check'));assert.ok(!c.out.find(x=>x.Seq===seq));
    assert.equal((await c.send(step,token)).State,'stale');
  }
});
// Let a canceled request resolve anyway, as a suspended WebView might.
async function heldLaunch(c,seq,stage){
  const fetch=c.env.fetch,index=c.requests.length+stage,held={};
  c.env.fetch=(url,opt)=>{
    const n=c.requests.length,r=fetch(url,opt);
    if(n!==index)return r;
    c.env.fetch=fetch;held.signal=opt.signal;
    return new Promise(resolve=>held.release=()=>resolve(r));
  };
  c.watch('launch',seq);await flush();assert.ok(held.release);
  // A replacement retires request timers, not the original access clock.
  held.timers=[...c.timers].filter(([,ms])=>ms!==MAX_ACCESS_MS).map(([fn])=>fn);return held;
}
test('launch: reopening supersedes a held first saved read, only the new Seq gets a validated view',async()=>{
  for(const stage of [0,1,7,8]){
    const store=saved(),c=await launchTrial(store),a=await heldLaunch(c,88,stage);
    assert.equal(await c.status(),'pending');const start=c.requests.length;
    c.sim.session.id=71;c.sim.items[0].name='Latest trip';
    c.watch('launch',90);await flush();
    const b=c.out.find(p=>p.Seq===90);assert.equal(b.State,'item');assert.equal(b.Title,'Latest trip');
    assert.ok(a.signal.aborted);assert.match(b.Hint,/^V[0-9a-f]{32}$/);assert.ok(!b.Action&&!b.Undo&&!b.Buzz);
    const reads=c.requests.slice(start);assert.equal(reads.length,9);
    assert.equal(reads[0].url,base+caps+'?format=json');assert.ok(!reads[0].opt.headers.Authorization);
    assert.equal(reads[1].url,base+identity+'?format=json');assert.ok(reads[1].opt.headers.Authorization);
    assert.ok(reads.some(x=>x.url.includes('/sessions/71/items?')));
    a.release();for(const timer of a.timers)timer();await flush();
    assert.deepEqual(c.out.filter(x=>x.Seq),[b]);assert.equal(c.requests.length,start+9);
    assert.deepEqual([...c.timers.values()],[MAX_ACCESS_MS]);assert.equal(await c.status(),'temporary:saved');
    assert.ok(c.requests.every(x=>x.opt.method==='GET'));assert.equal(c.posts.length,0);assert.deepEqual(store.writes,[]);
    assert.ok((await c.send('shop',b.Hint.slice(1))).Action);assert.equal(c.posts.length,0);
  }
});
test('launch: replacement is bounded, canceled timers and late reads cannot settle the next launch',async()=>{
  for(const fault of ['preflight','deadline','disconnect','forget','denied']){
    const store=saved(),c=await launchTrial(store),a=await heldLaunch(c,88,8);
    const intent=fault==='forget'?await prepare(c):null;
    if(fault==='denied')c.sim.account='other';
    const b=await heldLaunch(c,90,fault==='preflight'?0:1);
    const count=c.requests.length;assert.ok(a.signal.aborted&&!b.signal.aborted);
    a.release();for(const timer of a.timers)timer();await flush();
    assert.equal(c.requests.length,count);assert.equal(await c.status(),'pending');assert.ok(!b.signal.aborted);
    assert.equal(c.out.filter(x=>x.Seq).length,0);
    if(fault==='disconnect')assert.equal(await c.config({op:'disconnect'}),'disconnected');
    else if(intent)assert.equal(await c.config(intent),'forgotten');
    else if(fault!=='denied'){
      const delay=fault==='preflight'?8000:18000;
      [...c.timers].find(([,ms])=>ms===delay)[0]();
    }
    if(fault!=='denied')assert.ok(b.signal.aborted);
    b.release();await flush();assert.equal(c.requests.length,count);assert.equal(c.timers.size,0);
    const reset=intent||fault==='disconnect';
    const replies=c.out.filter(x=>x.Seq);
    if(!reset)assert.ok(Number.isInteger(replies[0].Launch) && replies[0].Launch>0);
    assert.deepEqual(replies,reset?[]:[{Seq:90,State:fault==='denied'?'auth':'timeout',Launch:replies[0].Launch}]);
    assert.ok(!c.out.some(x=>x.Action||x.Rows));assert.equal(c.posts.length,0);
    assert.equal(await c.status(),intent?'none:empty':'none:saved');
  }
});
test('launch: stale preflight and reads cannot continue after disconnect, Forget, record change or suspended expiry',async()=>{
  for(const stage of [0,1,7])for(const fault of ['disconnect','forget','replace','expired','rollback']){
    const store=saved(),c=await launchTrial(store);let now=1000;c.env.now=()=>now;
    let release,signal;const fetch=c.env.fetch;c.env.fetch=(url,opt)=>{
      const idx=c.requests.length,r=fetch(url,opt);if(idx!==stage)return r;
      signal=opt.signal;return new Promise(done=>release=()=>done(r));
    };
    c.watch('launch',88);await flush();assert.ok(release);
    assert.equal(await c.status(),'pending');
    const n=c.out.length;c.watch('launch',88);await flush();
    assert.equal(c.out.length,n);assert.equal(c.requests.length,stage+1);assert.ok(!signal.aborted);
    assert.equal(await c.config({...forms().check}),'pending');
    if(fault==='disconnect')await c.config({op:'disconnect'});
    if(fault==='forget')assert.equal(await c.config(await prepare(c)),'forgotten');
    if(fault==='replace')store.map.set(key,record());if(fault==='expired')now+=MAX_ACCESS_MS;if(fault==='rollback')now--;
    release();await flush();assert.equal(c.requests.length,stage+1);assert.equal(c.timers.size,0);
    if(fault==='disconnect'||fault==='forget'){assert.ok(signal.aborted);assert.ok(!c.out.find(x=>x.Seq===88));}
    else assert.equal(c.out.at(-1).State,fault==='replace'?'replaced':'expired');
    assert.ok(!c.out.some(x=>x.Action||x.Rows));assert.equal(c.posts.length,0);
  }
});
test('launch: only dedicated watch approval for this page permits a fresh scoped action, never an old grant',async()=>{
  const store=saved(),c=await launchTrial(store);let now=500;c.env.now=()=>now;
  let view=await c.send('launch'),ticket=view.Hint.slice(1);
  assert.equal(await c.config({op:'shop',token:ticket}),'blocked');
  assert.equal((await c.send('approveCart',ticket)).State,'stale');
  for(const [op,t,r] of [['shop',proof()],['shop'],['shop',ticket,'wrong'],['check',ticket]])assert.equal((await c.send(op,t,r)).State,'stale');
  view=await c.send('sync');assert.notEqual(view.Hint.slice(1),ticket);
  assert.equal((await c.send('shop',ticket)).State,'stale');assert.equal(c.requests.length,17);
  ticket=view.Hint.slice(1);now+=60000;
  const item=await c.send('shop',ticket);assert.equal(item.Hint,'EDIT');assert.equal(item.Token,MAX_ACCESS_SECONDS-60);
  assert.ok(item.Action&&item.Action!==ticket&&!item.Buzz&&!item.Undo);assert.equal(c.requests.length,26);
  assert.equal(c.posts.length,0);assert.equal((await c.send('shop',ticket)).State,'stale');
  const added=await c.send('check',item.Action);assert.equal(added.Buzz,1);assert.equal(c.posts.length,1);
  const again=await c.send('launch');assert.match(again.Hint,/^V/);assert.ok(!again.Action&&!again.Undo);
  assert.equal((await c.send('check',added.Action)).State,'stale');assert.equal((await c.send('shop',ticket)).State,'stale');
  assert.equal(c.posts.length,1);assert.deepEqual(store.writes,[]);
});
test('launch: bind approval to current trip and saved record across all async boundaries',async()=>{
  for(const fault of ['scope','removed','replace','during','expiry','denied','forget','late','refresh']){
    const store=saved(),c=await launchTrial(store);let now=10;c.env.now=()=>now;
    const view=await c.send('launch'),ticket=view.Hint.slice(1);
    if(fault==='scope')c.sim.session.id=71;
    if(fault==='removed')c.sim.session.memberIds=['second'];
    if(fault==='replace')store.map.set(key,record());
    if(fault==='expiry')now+=MAX_ACCESS_MS;
    if(fault==='late')now+=120000;
    if(fault==='denied')c.sim.account='changed';
    if(fault==='refresh'){c.sim.status=500;assert.equal((await c.send('sync')).State,'offline');}
    if(fault==='during'||fault==='forget'){
      let release;c.sim.intercept=()=>new Promise(r=>release=r);c.watch('shop',778,ticket);await flush();assert.ok(release);
      if(fault==='during')store.map.set(key,record());else assert.equal(await c.config(await prepare(c)),'forgotten');
      release();await flush();assert.equal(c.out.at(-1).State,fault==='during'?'replaced':'setup');
    }else{
      const x=await c.send('shop',ticket);
      assert.equal(x.State,({scope:'replaced',removed:'auth',replace:'replaced',expiry:'expired',late:'stale',denied:'auth',refresh:'stale'})[fault],fault);
    }
    assert.ok(!c.out.some(x=>x.Action));assert.equal(c.posts.length,0);
    assert.notEqual((await c.send('shop',ticket)).Hint,'EDIT');
  }
});
test('launch: warm opt-in retires the old trip, never reuses saved edits on record replacement',async()=>{
  const store=prefs(),{b,c:old,go}=await initiate(store);assert.equal(await go(),'save:saved');
  const before=await old.send('sync');
  const c=await launchTrial(store,b);const view=await c.send('launch');assert.equal(view.Title,'New trip');
  assert.equal(view.Hint,'SHOP');assert.ok(!view.Undo&&!view.Buzz);const item=view;
  assert.ok(item.Action&&item.Action!==before.Action);assert.equal((await c.send('check',before.Action)).State,'stale');
  store.map.set(key,record());assert.equal((await c.send('check',item.Action)).State,'replaced');assert.equal(c.posts.length,0);
});
test('remember: failed or ambiguous save readback is not a receipt or a reason to retry',async()=>{
  for(const fault of ['silent','after','throw']){
    const store=prefs(),{b,c,msg,go,status}=await initiate(store);
    let attempts=0;store.setItem=(k,v)=>{attempts++;if(fault==='after')store.map.set(k,v);if(fault!=='silent')throw Error('private-detail');};
    assert.equal(await go(),'save:saveUnknown');assert.equal(await b.config(msg),'blocked');assert.equal(attempts,1);
    assert.equal(await b.config(status),'save:saveUnknown');assert.ok(!(await c.send('sync')).Action);
  }
});
};
