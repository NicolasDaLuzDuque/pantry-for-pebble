const {test}=require('node:test');
const assert=require('node:assert/strict');
module.exports=function({boot,settings,cartTrial,base,transport,forms,consent,flush,proof,identity,caps,stock,envelope}){
const key='pantry.saved.v1',bundle=!!process.env.BUNDLE;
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
test('remember: LIVE PILOT unmodified build exposes opt-in but ordinary sign-in never saves',async()=>{
  const b=boot(bundle),store=prefs();b.env.localStorage=store;b.events.ready();
  assert.equal(await b.config({op:'status'}),'none:empty');assert.deepEqual(store.writes,[]);
  const {get,tap,calls}=await freshForm(b);assert.equal(get('optIn').disabled,false);
  assert.equal(get('save').disabled,true);await tap('connect');
  assert.equal(calls.at(-1)[1].remember,undefined);assert.equal(get('save').disabled,true);
  const c=await cartTrial(b);assert.equal((await c.send('sync')).Hint,'EDIT');
  assert.equal(await b.config({op:'status'}),'temporary:empty');assert.deepEqual(store.writes,[]);
  assert.equal(c.posts.length,0);assert.equal(store.map.has(key),false);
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
  const {msg,ask}=await grant(b);msg.remember=true;
  const save={op:'remember',ticket:msg.ticket,label:msg.label};
  assert.equal(await b.config(save),'blocked');assert.equal(await b.config(msg),'linked');
  assert.deepEqual(store.writes,[]);return {b,msg,ask,save};
}
test('remember: separate opt-in and final save only after a validated active trip; no grant saved',async()=>{
  const store=prefs(),{b,msg,save}=await initiate(store),c=await cartTrial(b);
  assert.equal(await b.config(save),'notReady');assert.equal(await b.config(msg),'blocked');
  assert.equal((await c.send('sync')).Hint,'EDIT');assert.equal(c.trace.length,8);
  for(const forged of [{label:'bad'},{ticket:proof()},{pass:msg.pass},{base}])assert.equal(await b.config({...save,...forged}),'blocked');
  assert.deepEqual(store.writes,[]);assert.equal(await b.config(save),'saved');
  assert.equal(await b.config(save),'blocked');assert.deepEqual(store.writes,['set']);
  assert.ok(store.map.get(key)===record(msg));assert.equal(await b.status(),'temporary:saved');
  assert.equal(await b.config({op:'disconnect'}),'disconnected');assert.equal(await b.status(),'none:saved');
  assert.equal(c.posts.length,0);assert.deepEqual(store.writes,['set']);
  for(const s of [msg.pass,msg.login,msg.base])assert.ok(!JSON.stringify(b.out).includes(s));
  const ordinary=runtime(prefs()),a=await grant(ordinary);assert.equal(await ordinary.config(a.msg),'linked');
  const normal=await cartTrial(ordinary);await normal.send('sync');
  assert.equal(await ordinary.config({op:'remember',ticket:a.msg.ticket,label:a.msg.label}),'blocked');
  assert.equal(await ordinary.status(),'temporary:empty');
});
test('remember: never save on failed validation, cancellation, timeout, replacement or stale intent',async()=>{
  for(const fault of ['denied','solo','redirect','invalid','none','disconnect','cancel','suspended','rollback','replaced','demo','interrupted']){
    const store=prefs(),{b,msg,save,ask}=await initiate(store),c=await cartTrial(b);
    if(fault==='denied')c.sim.status=401;
    if(fault==='solo')c.sim.session.memberIds.push('second');
    if(fault==='redirect'){const fetch=c.env.fetch;c.env.fetch=async(...a)=>({...await fetch(...a),redirected:true});}
    if(fault==='invalid')c.sim.items[0].quantity={};
    if(fault==='none')c.sim.session=null;
    if(fault==='interrupted'){
      let release;c.sim.intercept=()=>new Promise(r=>release=r);c.watch('sync',51);await flush();
      assert.equal(await b.config(save),'notReady');b.watch('disconnect',52);release();await flush();
    }else await c.send('sync');
    if(fault==='disconnect')await b.config({op:'disconnect'});
    if(fault==='cancel')b.watch('cancel',7,ask.Token);
    if(fault==='suspended')b.advance(120000);
    if(fault==='rollback')b.advance(-1);
    if(fault==='demo')b.watch('demo');
    if(fault==='replaced')store.map.set(key,'another');
    assert.notEqual(await b.config(save),'saved',fault);assert.deepEqual(store.writes,[],fault);
    assert.equal(c.posts.length,0);assert.ok(!JSON.stringify(b.out).includes(msg.pass));
  }
});
test('remember: recreation restores nothing automatically; saved view is read only and shopping requires new approval',async()=>{
  const store=prefs(),{b:first,save,msg:input}=await initiate(store),prior=await cartTrial(first);
  await prior.send('sync');assert.equal(await first.config(save),'saved');
  const previous=await prior.send('sync'),receipt=await prior.send('check',previous.Action);assert.ok(receipt.Undo);
  for(const mode of ['view','shop']){
    const b=runtime(store);let now=20;b.env.now=()=>now;
    assert.equal(b.watch('sync').State,'setup');assert.equal(await b.status(),'none:saved');
    assert.equal(await b.config(input),'blocked');assert.equal(await b.config(save),'blocked');assert.equal(b.env.calls.length,0);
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
    const item=await c.send('sync');assert.equal(item.State,'item');assert.equal(item.Token,600);assert.equal(validated,8);
    assert.equal(item.Undo,undefined);assert.equal(!!item.Action,mode==='shop');assert.notEqual(item.Action,previous.Action);
    for(const op of ['undo','check','return'])assert.equal((await c.send(op,receipt.Action,receipt.Ref)).State,'stale');
    assert.equal(c.posts.length,0);assert.deepEqual(store.writes,['set']);
    if(mode==='shop'){assert.equal((await c.send('check',item.Action)).Buzz,1);assert.equal(c.posts.length,1);}
    now+=600000;assert.equal(await b.status(),'none:saved');assert.equal(b.watch('sync').State,'expired');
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
  const c=await cartTrial(b),item=await c.send('sync');assert.ok(item.Action);assert.equal(item.Token,600);
  now+=60000;
  let release,signal;const network=c.env.fetch;
  c.env.fetch=(url,opt)=>{
    if(!signal && opt.method===method){
      signal=opt.signal;
      return new Promise(resolve=>{release=resolve;}).then(()=>network(url,opt));
    }
    return network(url,opt);
  };
  c.watch(method==='POST'?'check':'sync',809,item.Action);await flush();assert.ok(signal && !signal.aborted);
  const timers=[...b.timers],n=b.out.length,requests=c.trace.length,remove=await prepare(b);
  store.map.set(key,replacement);
  assert.equal(await b.config(remove),'blocked');assert.equal(await b.config(remove),'blocked');
  assert.ok(store.map.get(key)===replacement);assert.deepEqual(store.writes,[]);
  assert.deepEqual(b.out.slice(n),[],'no reset notice for a stale confirmation');
  assert.equal(signal.aborted,false);assert.deepEqual([...b.timers],timers);assert.equal(c.trace.length,requests);
  assert.equal(await b.status(),'temporary:saved');
  release();await flush();const replies=b.out.slice(n);assert.equal(replies.length,1);
  assert.equal(replies[0].Seq,809);assert.equal(replies[0].Hint,'EDIT');assert.equal(replies[0].Token,540);
  assert.equal(!!replies[0].Buzz,method==='POST');assert.equal(c.posts.length,Number(method==='POST'));
  now+=540000;assert.equal(await b.status(),'none:saved');assert.equal(c.watch('sync',810).State,'expired');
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
async function phone(b,handler=b.config){
  const ui=settings({},handler,b.config);ui.event.ready({target:'pkjs'});await flush();
  ui.tap=async id=>{ui.get(id).onclick();await flush();};return ui;
}
async function freshForm(b,handler){
  const p=await phone(b,handler),{get,tap}=p;get('base').value=base;await tap('verify');
  b.watch('approveCart',2,b.out.at(-1).Token);await tap('proceed');
  assert.equal(get('access').disabled,false);const input=consent();get('login').value=input.login;get('pass').value=input.pass;
  return p;
}
test('remember: phone defaults to temporary, discloses risk, staged opt-in then explicit save after watch result',async()=>{
  for(const mode of ['held','temporary','save','discard']){
    const store=prefs(),b=runtime(store,mode!=='held'),{get,tap,calls,html}=await freshForm(b);
    assert.equal(get('optIn').hidden,mode==='held');assert.equal(get('save').disabled,true);
    for(const text of ['Remember sign-in','readable','preferences','not a vault','backup','same UUID','limited account','dedicated','revocable'])assert.ok(html.includes(text),text);
    const opted=['save','discard'].includes(mode);await tap(opted?'optIn':'connect');
    const handoff=calls.at(-1)[1];assert.equal(handoff.op,'connect');assert.equal(handoff.remember,opted?true:undefined);
    assert.equal(get('pass').value+get('login').value+get('base').value,'');
    assert.equal(get('save').disabled,!opted);assert.deepEqual(store.writes,[]);
    if(opted){await tap('save');assert.match(get('status').textContent,/refresh/i);assert.equal(get('save').disabled,false);}
    const c=await cartTrial(b);assert.equal((await c.send('sync')).Hint,'EDIT');assert.deepEqual(store.writes,[]);
    await tap(mode==='discard'?'skip':'save');await tap('save');assert.equal(get('save').disabled,true);
    assert.deepEqual(store.writes,mode==='save'?['set']:[]);
    if(mode==='save'){
      assert.match(get('status').textContent,/sign-in saved/i);
      assert.ok(store.map.get(key)===record(handoff));
    }else if(mode==='discard')assert.equal(calls.at(-1)[1].op,'discard');
    else assert.equal(calls.at(-1)[1].op,'connect');
    assert.equal(c.posts.length,0);assert.equal(calls.filter(([,m])=>m.pass).length,1);
  }
});
test('remember: phone saved choice defaults to view, explicit shopping requires separate scope and confirmation',async()=>{
  const store=prefs(),first=runtime(store),a=await freshForm(first);
  await a.tap('optIn');await (await cartTrial(first)).send('sync');await a.tap('save');
  const prior=a.calls.find(([,m])=>m.pass)[1];assert.equal(store.map.get(key),record(prior));
  for(const shopping of [false,true]){
    const b=runtime(store),{get,tap,calls}=await phone(b);assert.equal(get('use').disabled,false);
    assert.match(get('status').textContent,/saved.*not signed in/i);assert.equal(get('base').value,'');
    assert.equal(b.env.calls.length,0);assert.equal(calls.length,0);await tap('use');assert.equal(calls.length,0);
    get('base').value=base;await tap(shopping?'shop':'use');
    assert.equal(calls[0][1].saved,true);assert.equal(calls[0][1].edit,shopping?'cart-v2':undefined);
    const ask=b.out.at(-1);assert.equal(ask.State,shopping?'confirmCart':'confirm');
    assert.equal(get('cartScope').hidden,!shopping);assert.equal(get('viewScope').hidden,shopping);
    await tap('proceed');assert.equal(get('restore').disabled,true);
    b.watch(shopping?'approveCart':'approve',2,ask.Token);await tap('proceed');
    assert.equal(get('restore').disabled,false);assert.equal(get('access').disabled,true);
    assert.equal(get('credentials').hidden,true);assert.equal(get('bound').textContent,base);
    assert.match(get('restoreScope').textContent,shopping?/add.*return selected.*undo/i:/view.*cannot/i);
    await tap('connect');await tap('optIn');assert.equal(b.env.calls.length,1);
    await tap('restore');await tap('restore');assert.equal(get('restore').disabled,true);
    assert.deepEqual(calls.map(([,m])=>m.op),['verify','proceed','proceed','restore']);
    assert.ok(!calls.some(([,m])=>'pass' in m||'login' in m));
    assert.equal(get('base').value+get('bound').textContent,'');assert.equal(b.env.calls.length,1);
    assert.match(get('status').textContent,/watch/i);assert.doesNotMatch(get('status').textContent,/signed in/i);
    const c=await cartTrial(b),item=await c.send('sync');assert.equal(!!item.Action,shopping);assert.equal(c.posts.length,0);
    await tap('disconnect');assert.equal(get('use').disabled,false);assert.deepEqual(store.writes,['set']);
    assert.ok(!JSON.stringify(calls).includes(prior.pass));
  }
});
test('remember: phone blocks invalid records or storage denial without blocking ordinary cart sign-in',async()=>{
  for(const fault of ['invalid','denied']){
    const store=prefs();if(fault==='invalid')store.map.set(key,'broken');else store.getItem=()=>{throw Error('denied');};
    const b=runtime(store),{get,tap}=await phone(b);assert.match(get('status').textContent,/unavailable|invalid/i);
    get('base').value=base;await tap('use');await tap('shop');assert.equal(b.env.calls.length,0);
    await tap('verify');b.watch('approveCart',2,b.out.at(-1).Token);await tap('proceed');
    assert.equal(get('optIn').disabled,true);assert.equal(get('access').disabled,false);
    const input=consent();get('login').value=input.login;get('pass').value=input.pass;await tap('connect');
    assert.equal(b.out.at(-1).State,'linked');assert.deepEqual(store.writes,[]);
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
test('remember: dismissal, replacement and ambiguous save do not claim success or resubmit',async()=>{
  for(const fault of ['ready','dismiss','late','hidden','lost','throw','expired','detached']){
    const store=prefs(),b=runtime(store);let late;
    const {get,tap,event,timers,calls,document}=await freshForm(b,m=>{
      if(m.op!=='remember')return b.config(m);
      if(fault==='throw')throw Error('private-detail');
      return new Promise(r=>late=r);
    });
    await tap('optIn');await (await cartTrial(b)).send('sync');const prior=calls.at(-1)[1];
    if(fault==='ready')event.ready({target:'pkjs'});
    if(fault==='dismiss')event.pagehide();
    if(fault==='hidden'){document.visibilityState='hidden';event.visibilitychange();}
    if(fault==='expired')[...timers.keys()][0]();
    await tap('save');await tap('save');
    if(['ready','dismiss','hidden','expired'].includes(fault)){
      assert.equal(late,undefined);assert.equal(get('save').disabled,true);
      assert.equal(await b.config({op:'remember',ticket:prior.ticket,label:prior.label}),'blocked');
    }else if(fault!=='throw'){
      if(fault==='late')event.ready({target:'pkjs'});
      if(fault==='detached')event.pagehide();
      if(fault==='lost')[...timers.keys()][0]();
      late('saved');await flush();assert.equal(calls.filter(([,m])=>m.op==='remember').length,1);
    }
    assert.doesNotMatch(get('status').textContent,/sign-in saved|private-detail/i);assert.deepEqual(store.writes,[]);
  }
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
test('remember: Forget cancels pre-submit or a held POST without a late reply, replay or receipt',async()=>{
  for(const submitted of [false,true]){
    const store=prefs();store.map.set(key,record());const b=runtime(store),{msg}=await grant(b,'shop');
    assert.equal(await b.config(msg),'linked');const c=await cartTrial(b),item=await c.send('sync');
    let release;const delay=()=>new Promise(r=>release=r);
    if(submitted)c.sim.before=delay;else c.sim.intercept=p=>p===identity?delay():undefined;
    c.watch('check',808,item.Action);await flush();assert.equal(c.posts.length,Number(submitted));
    assert.equal(await b.config(await prepare(b)),'forgotten');const n=c.trace.length;
    release();await flush();assert.equal(c.posts.length,Number(submitted));assert.equal(c.trace.length,n);
    assert.ok(!c.out.some(x=>x.Seq===808||x.Buzz));assert.equal(c.watch('sync',809).State,'setup');
    assert.equal(await b.status(),'none:empty');assert.equal(b.timers.size,0);
  }
});
test('remember: missing, ambiguous or pending replies never claim that a saved record is absent',async()=>{
  const store=prefs();store.map.set(key,record());const b=runtime(store);const {msg}=await grant(b,'view');
  const p=await phone(b);assert.match(p.get('title').textContent,/setup/i);
  assert.equal(p.get('temporary').hidden,true);assert.equal(p.get('use').disabled,true);
  assert.equal(await b.config(msg),'linked');await p.tap('check');assert.equal(p.get('temporary').hidden,true);
  assert.equal(p.get('forget').disabled,false);assert.equal(p.get('use').disabled,true);
  for(const answer of ['none:saved:extra','temporary:wrong',undefined,{saved:true}]){
    const ui=settings({},b.config,async()=>answer);ui.event.ready({target:'pkjs'});await flush();
    assert.match(ui.get('title').textContent,/unknown/i);assert.equal(ui.get('temporary').hidden,true);
    assert.equal(ui.get('use').disabled,true);assert.equal(ui.get('forget').disabled,true);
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
      assert.equal(p.get('check').disabled,true);assert.equal(p.get('use').disabled,true);await p.tap('disconnect');
    }
    assert.equal(p.get('verify').disabled,false);assert.equal(await b.status(),'none:saved');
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
  const {b,save}=await initiate(prefs());await (await cartTrial(b)).send('sync');
  delete b.env.__localStorageShimmed;assert.equal(await b.config(save),'blocked');
  const other=runtime(store),remove=await prepare(other);other.env.__localStorageShimmed=false;
  assert.equal(await other.config(remove),'forgetUnknown');assert.deepEqual(store.writes,[]);
});
// Optional offline compatibility check. Uses the public, pinned stock shim
// with a simulated native bridge. Never write credential data to disk.
if(process.env.PANTRY_UPGRADE==='1')test('remember: archived upgrade and stock shim across replaced VM contexts',async()=>{
  const {execFileSync}=require('node:child_process'),fs=require('node:fs'),vm=require('node:vm');
  const path=require('node:path'),candidate='build/'+path.basename(process.cwd())+'.pbw';
  const prior='../../final/Pantry-for-Pebble-0.7.2.pbw';
  const zip=(file,part)=>execFileSync('unzip',['-p',file,part],{encoding:'utf8'});
  assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(prior)).digest('hex'),
    'f130b1d42b437dfffdbbd00d1785480e69f5055d3e99c9de0d987f6ce30f2534');
  const a=JSON.parse(zip(prior,'appinfo.json')),b=JSON.parse(zip(candidate,'appinfo.json'));
  for(const field of ['uuid','displayName','usesPermissions','targetPlatforms','messageKeys','configPage'])assert.deepEqual(a[field],b[field]);
  assert.equal(b.versionLabel,'0.8.0');assert.equal(a.versionLabel,'0.7.2');
  assert.equal(zip(candidate,'settings.html'),fs.readFileSync('settings.html','utf8'));
  const commit='aa974e3c254be34e2346d9dd92037bf133f5bde2';
  const file='libpebble3/src/androidMain/kotlin/io/rebble/libpebblecommon/js/WebViewJSLocalStorageInterface.kt';
  const kotlin=execFileSync('git',['-C','../../companion-candidate/source','show',commit+':'+file],{encoding:'utf8'});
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
  const p=await freshForm(first);await p.tap('optIn');const c=await cartTrial(first);await c.send('sync');await p.tap('save');
  assert.equal(await first.status(),'temporary:saved');assert.deepEqual([...stores.get(a.uuid).keys()],[key]);
  for(const ns of [a.uuid+'-config','other'])assert.equal(await replace(candidate,true,ns).status(),'none:empty');
  const disabled=replace(candidate,false);assert.equal(await disabled.status(),'none');assert.equal(disabled.env.calls.length,0);
  const fresh=replace(candidate,true);assert.equal(await fresh.status(),'none:saved');
  assert.equal(fresh.watch('check',7,priorItem.Action).State,'setup');assert.equal(fresh.env.calls.length,0);
  const {msg}=await grant(fresh,'view');assert.equal(await fresh.config(msg),'linked');
  const read=await cartTrial(fresh);assert.equal((await read.send('sync')).Action,undefined);assert.equal(read.posts.length,0);
  assert.equal(await fresh.config(await prepare(fresh)),'forgotten');
  assert.equal(await replace(candidate,true).status(),'none:empty');assert.equal(stores.get(a.uuid).size,0);
});
test('remember: failed or ambiguous save readback is not a receipt or a reason to retry',async()=>{
  for(const fault of ['silent','after','throw']){
    const store=prefs(),{b,save}=await initiate(store);await (await cartTrial(b)).send('sync');
    let attempts=0;store.setItem=(k,v)=>{attempts++;if(fault==='after')store.map.set(k,v);if(fault!=='silent')throw Error('private-detail');};
    assert.equal(await b.config(save),'saveUnknown');assert.equal(await b.config(save),'blocked');assert.equal(attempts,1);
  }
});
};
