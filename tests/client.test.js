const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const MAX_ACCESS_SECONDS=4*60*60, MAX_ACCESS_MS=MAX_ACCESS_SECONDS*1000;
const base='https://cloud.example.test/nextcloud';
const api='/ocs/v2.php/apps/pantry/api', current=api+'/shopping/sessions/current';
const house=api+'/houses/3', trip=house+'/shopping/sessions/71';
const caps='/ocs/v2.php/cloud/capabilities', identity='/ocs/v2.php/cloud/user';
const envelope=data=>JSON.stringify({ocs:{meta:{status:'ok',statuscode:200},data}});
const stock=(string='0.41.0')=>({capabilities:{pantry:{version:{string},features:['shopping','stores','categories']}}});
function fake(data=stock(), calls=[]) {
  const env = {Request,AbortController,setTimeout,clearTimeout,btoa, calls,crypto:require('node:crypto').webcrypto,
    fetch:async(url,options)=>{
      calls.push({url,options});
      return {url,redirected:false,status:200,text:async()=>envelope(data)};
    }};
  return env;
}
const transport=fs.existsSync('src/pkjs/transport.js')?require('../src/pkjs/transport'):()=>({open:cb=>cb('absent')});
const result = f=>new Promise(resolve=>f((state,data)=>resolve([state,data])));

test('anonymous preflight only', async () => {
  const env=fake(); const port=transport(env,base);
  assert.equal(env.calls.length,0);
  assert.equal((await result(done=>port.open(done)))[0],'verified');
  assert.equal(env.calls.length,1);
  const [{url,options}] = env.calls;
  assert.equal(url,base+caps+'?format=json');
  assert.deepEqual(options,{method:'GET',mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',
    referrerPolicy:'no-referrer',signal:options.signal,headers:{'OCS-APIRequest':'true',Accept:'application/json'}});
  for(const s of ['http://a.test','https://a.local',base+'/',base+'/..',base+'?x',base+'#x',base+'/%23',
      'https://a@b.test','https://a.test:443','https://127.0.0.1']) {
    assert.equal((await result(done=>transport(env,s).open(done)))[0],'invalid');
  }
  assert.equal(env.calls.length,1);
});

function assertAnonymousPreflight(calls) {
  assert.deepEqual(calls.map(({url,options})=>[url,options.method,options.headers.Authorization]),
    [[base+caps+'?format=json','GET',undefined]]);
}

test('Pantry compatibility: anonymous preflight accepts stable releases at the floor and beyond', async t => {
  for(const version of ['0.39.0','0.39.15','0.40.0','0.41.0','0.41.2','0.100.0','1.0.0','9007199254740993000.1.0']) {
    await t.test(version, async()=>{
      const env=fake(stock(version));
      assert.equal((await result(done=>transport(env,base).open(done)))[0],'verified');
      assertAnonymousPreflight(env.calls);
    });
  }
});

test('Pantry compatibility: unsupported capabilities never authorize private reads or writes', async t => {
  const {features}=stock().capabilities.pantry;
  const cases=[
    ...['0.37.0','0.38.0','0.38.100','', 'v0.41.0','0.41','0.41.0.1','0.41.0junk',
      '0.41.0-rc.1','0.41.0+build',' 0.41.0','0.41.0 ','0.41.0\n','0.41.0\r','0.41.0\u2028',
      '00.41.0','0.041.0','0.41.00','-1.41.0','０.４１.０',null,41,['0.41.0']]
      .map(string=>[JSON.stringify(string),{version:{string},features}]),
    ['missing version',{features}], ['missing version string',{version:{major:0,minor:41,micro:0},features}],
    ...features.map(key=>['missing '+key,{version:{string:'1.0.0'},features:features.filter(x=>x!==key)}]),
    ['missing flags',{version:{string:'0.41.0'}}],
    ['non-array flags',{version:{string:'0.41.0'},features:features.join(' ')}],
  ];
  for(const [label,pantry] of cases) await t.test(label,async()=>{
    const env=fake({capabilities:{pantry}}),port=transport(env,base,true);
    assert.equal((await result(done=>port.open(done)))[0],'unsupported');
    assert.equal(port.authorize({...consent(),editConsent:true,returns:true}),false);
    assert.equal((await result(done=>port.get(identity,done)))[0],'blocked');
    assert.equal((await result(done=>port.change(3,71,85,'check',done)))[0],'blocked');
    assertAnonymousPreflight(env.calls);
  });
});

test('strict transport', async () => {
  for(const field of ['redirect','cache','credentials','mode','signal','url','referrerPolicy']) {
    const env=fake(); env.Request=class extends Request {constructor(...a){super(...a);Object.defineProperty(this,field,{value:null});}};
    assert.equal((await result(done=>transport(env,base).open(done)))[0],'blocked');
    assert.equal(env.calls.length,0);
  }
  for(const [changes,state] of [[{redirected:true},'blocked'],[{url:base},'blocked'],[{status:401},'auth'],
    [{status:403},'auth'],[{status:502},'offline'],[{text:async()=>'<html>'},'invalid'],
    [{text:async()=>JSON.stringify({ocs:{meta:{status:'failure',statuscode:403},data:null}})},'auth'],
    [{text:async()=>JSON.stringify({ocs:{meta:{status:'failure',statuscode:200},data:null}})},'invalid'],
    [{text:async()=>envelope({})},'unsupported']]) {
    const env=fake(), old=env.fetch; env.fetch=async(...a)=>({...await old(...a),...changes});
    assert.equal((await result(done=>transport(env,base).open(done)))[0],state);
  }
});

test('abort prevents late delivery', async () => {
  for(const manual of [true,false]) {
    const env=fake(); let expire, release, signal; const out=[];
    env.setTimeout=(fn,ms)=>{assert.ok(ms<=8000);expire=fn; return 42;};env.clearTimeout=()=>{};
    env.fetch=(url,options)=>{signal=options.signal;return new Promise(fn=>release=()=>fn({url,redirected:false,status:200,text:async()=>envelope(stock())}));};
    const port=transport(env,base); port.open(s=>out.push(s));
    assert.ok(expire); if (manual) port.close(); else expire();
    assert.ok(signal.aborted); release(); await new Promise(setImmediate);
    assert.deepEqual(out,manual?[]:['timeout']);
  }
});
function consent(){
  const id=()=>require('node:crypto').randomBytes(12).toString('hex');
  return {base,login:id(),pass:id(),consent:true};
}

test('bound transient authorization', async () => {
  const env=fake(); const port=transport(env,base);const input=consent();
  assert.equal(typeof port.authorize,'function');
  assert.equal(port.authorize(input),false);
  await result(cb=>port.open(cb));
  for(const bad of [{base:base+'/other'},{consent:false},{login:':'},{pass:''}]) assert.equal(port.authorize({...input,...bad}),false);
  assert.equal(port.authorize(input),true); assert.equal(port.authorize(consent()),false);
  for(const p of [identity,current,house+'/stores',house+'/categories',trip+'/items',trip+'/review']) {
    await result(cb=>port.get(p,cb));
    const {url,options}=env.calls.at(-1);
    assert.equal(url,base+p+'?format=json');
    assert.equal(options.method,'GET');assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    assert.ok(options.headers.Authorization==='Basic '+btoa(input.login+':'+input.pass));
  }
  for(const p of [caps,base+current,current+'?',trip+'/close',trip+'/items/1/check',trip+'/../items',house+'/lists','//elsewhere.test'])
    assert.equal((await result(cb=>port.get(p,cb)))[0],'blocked');
  port.close();assert.equal((await result(cb=>port.get(current,cb)))[0],'blocked');
  assert.equal(env.calls.length,7);assert.equal(env.calls[0].options.headers.Authorization,undefined);
});
const client=fs.existsSync('src/pkjs/client.js')?require('../src/pkjs/client'):()=>({run:(op,reply)=>reply({})});
async function testTrip() {
  var sim = {
    account: 'demo',
    capabilities: {pantry: {version: {string: '0.41.0'}, features: ['shopping','stores','categories']}},
    session: {houseId: 3, id: 71, activeStoreId: 5, live: true, closedAt: null,
      allStores: false, stores: [{storeId: 5}], memberIds: ['demo'], listIds: [4]},
    stores: [{id: 5, name: 'Market'}],
    categories: [{id: 10, name: 'Produce'}, {id: 11, name: 'Bakery'}],
    items: [
      {id: 85, listId: 4, name: 'Pears', categoryId: 10, quantity: '3 pcs', updatedAt: 1, storeIds: [5], restock: null},
      {id: 23, listId: 4, name: 'Whole grain sourdough bread with toasted sesame and pumpkin seeds', categoryId: 11, quantity: '500 g', updatedAt: 1, storeIds: [5], restock: null},
      {id: 92, listId: 4, name: 'Oat milk', categoryId: null, quantity: '1 L', updatedAt: 1, storeIds: [], restock: null}
    ],
    cart: [{storeId: 5, items: [{id:61, listId:4, name:'Carrots', categoryId:10, quantity:'250 g', updatedAt:1, storeIds:[5]}]}]
  };
  const env=fake(); const port=transport(env,base);const input=consent();
  await result(cb=>port.open(cb)); assert.ok(port.authorize(input));
  const calls=[];
  env.fetch=async(url,options)=>{
    env.calls.push({url,options});
    const p=url.slice(base.length,-'?format=json'.length); calls.push(p);
    if (!options.headers.Authorization || options.method!=='GET') throw Error('missing auth or not GET');
    const data={ [identity]:{id:sim.account}, [current]:sim.session, [house+'/stores']:sim.stores,
      [house+'/categories']:sim.categories, [trip+'/items']:sim.items,
      [trip+'/review']:{stores:sim.cart,uncheckedCount:sim.items.length + (sim.extra||0)} };
    if(sim.intercept) await sim.intercept(p,data,calls);
    return {url,redirected:false,status:sim.status||200,text:async()=>envelope(data[p])};
  };
  const reader=client(port);const send=op=>new Promise(resolve=>reader.run(op,resolve));
  return {reader,sim,calls,send,env};
}

test('async scoped read', async () => {
  const {send,calls} = await testTrip();
  const card=await send('sync');
  assert.equal(card.State,'item');
  assert.deepEqual([card.Title,card.Group,card.Store,card.Qty,card.Progress],['Pears','Produce','Market','3 pcs','1/4 here']);
  assert.deepEqual(calls,[identity,current,house+'/stores',house+'/categories',trip+'/items',trip+'/review',current,identity]);
  assert.deepEqual(Object.keys(card).sort(),['Group','Progress','Qty','State','Store','Title']);
});

test('empty scope and cart', async () => {
  const {send,sim,calls}=await testTrip();
  sim.items=[];sim.extra=4;
  assert.equal((await send('sync')).State,'clear');
  sim.extra=0;assert.equal((await send('sync')).State,'done');
  sim.stores.push({id:9,name:'North'});
  sim.cart.push({storeId:9,items:[{...sim.cart[0].items[0],id:99,name:'Juice'}]});
  await send('sync');const count=calls.length;
  const card=await send('review');assert.equal(card.Title,'Carrots');assert.equal(card.Progress,'Cart 1/2');
  assert.equal((await send('next')).Store,'North');assert.equal((await send('list')).State,'done');
  assert.equal(count,calls.length);
  sim.cart=[]; await send('sync');assert.equal((await send('review')).State,'empty');
  for(const combined of [true,false]) {
    const c=await testTrip();c.sim.session.activeStoreId=null;c.sim.session.allStores=combined;
    if (!combined) c.sim.session.stores=[];
    c.sim.cart[0].storeId=null;
    const item=await c.send('sync'); assert.equal(item.Store,combined?'Combined':'Any store'); assert.equal(item.Progress,'1/4 here');
  }
});

test('refresh keeps ID', async () => {
  const {send,sim,calls}=await testTrip();
  sim.items=Array.from({length:1101},(_,i)=>({...sim.items[0],id:1000+i,name:'row '+i}));
  await send('sync');assert.equal((await send('prev')).Title,'row 1100');
  for(let i=0;i<1101;i++)assert.equal((await send('next')).Title,'row '+i);
  assert.equal(calls.length,8);
  sim.items.unshift(sim.items.pop());sim.items.unshift(sim.items.pop());
  assert.equal((await send('sync')).Title,'row 1100');
  sim.items[1].name=sim.items[1].quantity=sim.categories[0].name=sim.stores[0].name='豆🍎'.repeat(500);
  const card=await send('sync');
  for(const field of ['Title','Store','Group','Qty']){assert.ok(card[field].isWellFormed());assert.match(card[field],/\.\.\.$/);}
  assert.ok(Object.values(card).reduce((n,s)=>n+8+Buffer.byteLength(s),1)<400);
  await send('review');assert.equal((await send('sync')).State,'cart');
});

test('discard stale trip or account', async () => {
  for(const [change,code] of [
    [s=>s.session=null,'closed'],[s=>s.session.live=false,'closed'],[s=>s.session.id++,'replaced'],
    [s=>s.session.houseId++,'replaced'],[s=>{s.session.stores.push({storeId:6});s.session.activeStoreId=6;},'replaced'],
    [s=>s.session.memberIds=[],'auth'],[s=>{s.account='different'; s.session.memberIds.push(s.account);},'auth'],
    [s=>s.status=401,'auth'],[s=>s.status=500,'offline'],[s=>s.items[0].id='../','invalid'],
    [s=>s.items.push(s.cart[0].items[0]),'invalid'],[s=>s.cart=null,'invalid']
  ]) {
    const {sim,send,calls}=await testTrip();await send('sync'); change(sim);
    assert.deepEqual(await send('sync'),{State:code},String(change));
    assert.deepEqual(await send('next'),{State:'stale'});
    if(code==='auth') {const n=calls.length; await send('sync');assert.equal(calls.length,n);}
  }
  const {sim,send}=await testTrip();sim.session=null;assert.deepEqual(await send('sync'),{State:'none'});
  for(const [change,code] of [[s=>s.session.id++,'replaced'],[s=>s.session.memberIds=[],'auth'],[s=>s.session=null,'closed'],[s=>s.account='second','auth']]) {
    const c=await testTrip();c.sim.intercept=p=>{if(p===trip+'/review') change(c.sim);};
    assert.deepEqual(await c.send('sync'),{State:code});
  }
});

test('overlap disconnect', async () => {
  const {reader,send,sim,calls,env}=await testTrip();let release;const events=[];
  sim.intercept=()=>new Promise(r=>release=r);
  reader.run('sync',p=>events.push(p));
  assert.deepEqual(await send('sync'),{State:'busy'});
  assert.deepEqual(await send('next'),{State:'busy'});
  reader.close(); assert.ok(env.calls.at(-1).options.signal.aborted);
  release(); await new Promise(setImmediate);assert.equal(calls.length,1);assert.deepEqual(events,[]);
  assert.deepEqual(await send('sync'),{State:'setup'});
  assert.equal(calls.length,1);
});
const control=fs.existsSync('src/pkjs/controller.js')?require('../src/pkjs/controller'):()=>({watch:(_,cb)=>cb({}),config:(_,cb)=>cb('absent')});
function app(env=fake()) {
  const timers=new Map(),notices=[];let now=1000;
  env.setTimeout=(fn,ms)=>{timers.set(fn,ms);return fn;};env.clearTimeout=fn=>timers.delete(fn);
  env.now=()=>now;
  const c=control(env,page=>notices.push(page));
  const cfg=input=>new Promise(resolve=>c.config(input,resolve));
  const send=(op,token)=>new Promise(resolve=>c.watch(op,resolve,token));
  cfg.stage=async ({check,join})=>stage(cfg,send,notices,check,join);
  return {cfg,send,env,notices,timers,advance:ms=>{now+=ms;}};
}
const proof=()=>require('node:crypto').randomBytes(16).toString('hex');
function forms() {
  const ticket=proof();
  return {check:{op:'verify',base,ticket},join:{op:'connect',ticket,approved:true,...consent()}};
}

async function stage(cfg,send,notices,check,join) {
  const status=await cfg(check);assert.match(status,/^verified:[A-F0-9]{8}$/);
  const ask=notices.at(-1);assert.equal(ask.State,'confirm');assert.equal(ask.Hint,status.slice(9));
  assert.equal((await send('approve',ask.Token)).State,'approved');
  assert.equal(await cfg({...check,op:'proceed',label:ask.Hint}),'allowed');
  delete join.approved;join.label=ask.Hint;
}

test('client consent bound to preflight', async () => {
  const {cfg,send,env}=app();const {check,join}=forms();
  assert.equal((await send('sync')).State,'setup');
  assert.equal(await cfg(join),'blocked'); assert.equal(env.calls.length,0);
  await cfg.stage({check,join});assert.equal(env.calls.length,1);
  for(const other of [{base:base+'/other'},{approved:false},{consent:false},{ticket:proof()}])
    assert.equal(await cfg({...join,...other}),'blocked');
  assert.equal(await cfg(join),'linked'); assert.equal(await cfg(join),'blocked');
  assert.equal(env.calls.length,1);
  const network=env.fetch;
  env.fetch=async(...a)=>({...await network(...a),status:401});
  assert.deepEqual(await send('sync'),{State:'auth'});
  assert.deepEqual(await send('sync'),{State:'setup'});
  assert.equal(env.calls.length,2);
  assert.ok(env.calls[1].options.headers.Authorization);
});

test('expiry reset stops reads', async () => {
  for(const mode of ['watch','phone','timer','suspended']) {
    const {cfg,send,env,notices,timers,advance}=app(); const {check,join}=forms();
    await cfg(check); advance(120001); assert.equal(await cfg(join),'blocked');
    const newForm=forms();await cfg.stage(newForm);assert.equal(await cfg(newForm.join),'linked');
    let release,signal;
    env.fetch=(url,opt)=>{env.calls.push({url}); signal=opt.signal;return new Promise(r=>release=()=>r({url,redirected:false,status:200,text:async()=>envelope({id:'demo'})}));};
    const out=[];send('sync').then(x=>out.push(x));
    if(mode==='watch')assert.equal((await send('disconnect')).State,'setup');
    if(mode==='phone')assert.equal(await cfg({op:'disconnect'}),'disconnected');
    if(mode==='timer') {
      const [expire,ms]=[...timers].find(([,delay])=>delay>30000);
      assert.ok(ms<=MAX_ACCESS_MS);expire();assert.equal(notices.at(-1).State,'expired');
    }
    if(mode==='suspended')advance(MAX_ACCESS_MS+1);else assert.ok(signal.aborted);
    release(); await new Promise(setImmediate);assert.equal(env.calls.length,3,mode);
    assert.ok(out.every(page=>page.State==='expired'));
    assert.equal((await send('sync')).State,'setup');assert.equal(timers.size,0);
  }
});

test('retired fixture commands are denied without setup, data or network',async()=>{
  const b=boot(!!process.env.BUNDLE);b.events.ready();
  for(const op of ['demo','sample','noTrip']){
    assert.equal(await b.config({op}),'blocked');assert.equal(b.watch(op).State,'stale');
  }
  assert.equal(b.env.calls.length,0);assert.ok(!b.out.some(x=>x.Title||x.Hint));
});
function settings(input={},send=()=>Promise.resolve('verifiedSave:'+proof().slice(0,8).toUpperCase()),probe=async()=>'none',archivedPage) {
  const ui={}; const event={};const calls=[],checks=[];const timers=new Map();
  const get=id=>{assert.ok(html.includes(`id="${id}"`),`missing element: ${id}`);return ui[id] ||= {value:'',disabled:true,textContent:''};};
  const win={location:{protocol:'data:',origin:'null'},crypto:require('node:crypto').webcrypto,
    setTimeout:(fn,delay)=>{timers.set(fn,delay);return fn;},clearTimeout:fn=>timers.delete(fn),
    addEventListener:(k,fn)=>event[k]=fn,document:{getElementById:get,visibilityState:'visible',addEventListener:(k,fn)=>event[k]=fn},
    Pebble:{addEventListener:(k,fn)=>event[k]=fn,sendMessage:(k,msg)=>{
      if(msg.op==='status'){checks.push([k,{...msg}]);return probe(msg);}
      calls.push([k,{...msg}]);return send(msg);
    }}};
  win.window=win.top=win;Object.assign(win,input);
  const html=archivedPage||(fs.existsSync('settings.html')?fs.readFileSync('settings.html','utf8'):'');
  if(html) {
    const source=html.match(/<script>([\s\S]+)<\/script>/)[1];
    vm.runInNewContext(source,win);
  }
  return {get,html,event,calls,checks,timers,document:win.document,bridge:win.Pebble};
}

test('local settings isolation', async () => {
  const {get,html,event,calls}=settings();
  assert.match(html,/default-src 'none'/);assert.match(html,/form-action 'none'/);
  assert.doesNotMatch(html,/<(?:a |form|iframe|link|img)|\bsrc=|location\.href|storage\.|fetch\(|console\./i);
  assert.equal(get('verify').disabled,true);
  event.ready({target:'plugin'}); assert.equal(get('verify').disabled,true);
  event.ready({target:'pkjs'});await flush();assert.equal(get('verify').disabled,false);assert.equal(calls.length,0);
  for(const s of ['http://a.test',base+'#x',base+'?a',base+'/..',base+'/',base+'/%23','https://a@b.test']) {
    get('base').value=s;get('verify').onclick();assert.equal(calls.length,0);
  }
  get('base').value=base;get('verify').onclick();await new Promise(setImmediate);
  assert.equal(calls.length,1);const [[target,msg]]=calls;assert.equal(target,'pkjs');
  assert.equal(msg.op,'verify');assert.equal(msg.base,base);assert.match(msg.ticket,/^[0-9a-f]{32}$/);
  for(const input of [{top:{}},{location:{protocol:'file:',origin:'null'}},{location:{protocol:'https:',origin:base}},
    {location:{protocol:'data:',origin:base}},{crypto:null}]) {
    const child=settings(input);child.event.ready?.({target:'pkjs'});
    child.get('base').value=base;child.get('verify').onclick?.();assert.equal(child.calls.length,0);
  }
});

test('cart access requires fresh watch approval and deliberate one-shot phone sign-in', async () => {
  const ui=settings({},m=>Promise.resolve(m.op==='verify'?'verifiedSave:'+proof().slice(0,8).toUpperCase():m.op==='proceed'?'allowedSave':m.op==='connectSave'?'acceptedSave':'disconnected'));
  const {get,event,calls,html}=ui;
  assert.match(html,/id="access" disabled/);assert.match(html,/id="pass" type="password" autocomplete="off"/);
  event.ready({target:'pkjs'});await flush();
  get('proceed').onclick();get('connect').onclick();assert.equal(calls.length,0);assert.equal(get('access').disabled,true);
  get('base').value=base; get('verify').onclick();await new Promise(setImmediate);
  assert.equal(calls[0][1].edit,'cart-v2');
  assert.equal(get('bound').textContent,base);assert.equal(get('access').disabled,true);
  get('connect').onclick();assert.equal(calls.length,1);
  get('proceed').onclick();await new Promise(setImmediate);assert.equal(get('access').disabled,false);
  assert.equal(calls[1][1].edit,'cart-v2');
  const synthetic=consent();get('login').value=synthetic.login;get('pass').value=synthetic.pass;
  assert.equal(calls.length,2);get('connect').onclick();get('connect').onclick();assert.equal(calls.length,3);
  assert.equal(calls[2][1].editConsent,true);assert.equal(calls[2][1].returns,true);
  assert.equal(get('pass').value,'');assert.equal(get('login').value,'');assert.equal(get('access').disabled,true);
  assert.ok(calls[2][1].pass===synthetic.pass);assert.equal(calls[2][1].ticket,calls[0][1].ticket);
  assert.equal(calls[2][1].base,base);assert.equal(calls[2][1].consent,true);assert.ok(!('approved' in calls[2][1]));
  await new Promise(setImmediate);get('disconnect').onclick();assert.equal(calls.at(-1)[1].op,'disconnect');
  const fail=settings({},()=>Promise.resolve('not verified'));
  fail.event.ready({target:'pkjs'});await flush();fail.get('base').value=base;fail.get('verify').onclick();await new Promise(setImmediate);
  fail.get('proceed').onclick();assert.equal(fail.get('access').disabled,true);
  assert.deepEqual(fail.calls.map(([,m])=>m.op),['verify','abandon']);
});
// Only tests can recompile this literal in memory. There is no runtime switch,
// alternate PBW, credential fixture or debug message in the application.
function compileDisabled(source) {
  const pin='var SAVED_SIGN_IN = true;';
  assert.equal(source.split(pin).length,2,'one enabled saved sign-in gate');
  return source.replace(pin,'var SAVED_SIGN_IN = false;');
}
function boot(bundle=false,enableSaved=true,archiveJS,setup) {
  const events={}, out=[], timers=new Map();const env=fake();
  env.setTimeout=(fn,ms)=>{timers.set(fn,ms);return fn;};env.clearTimeout=fn=>timers.delete(fn);
  env.Pebble={addEventListener:(type,fn)=>events[type]=fn,sendAppMessage:page=>out.push({...page})};
  // Model an empty stock namespace for ordinary sign-in. These cases are
  // never allowed to persist anything; saved-flow tests install their own store.
  const writes=[];
  env.__localStorageShimmed=true;
  env.localStorage={getItem:()=>null,setItem:()=>writes.push('set'),removeItem:()=>writes.push('remove')};
  if(setup)setup(env);
  if(!bundle) {
    let factory=control;
    if(!enableSaved){
      const module={exports:{}};
      vm.runInNewContext(compileDisabled(fs.readFileSync('src/pkjs/controller.js','utf8')),
        {module,require:key=>require('../src/pkjs/'+key)});
      factory=module.exports;
    }
    env.require=key=>({'./controller':factory})[key];
  }
  const file=bundle?'build/pebble-js-app.js':'src/pkjs/index.js';
  if(fs.existsSync(file)) {
    const source=archiveJS||fs.readFileSync(file,'utf8');
    vm.runInNewContext(bundle && !enableSaved?compileDisabled(source):source,env);
  }
  function watch(Op,Seq=1,Token,Ref){
    if(Op==='check' && Ref===undefined) {
      const page=out.findLast(x=>x.Rows);if(page)Ref=aisle(page).selected.ref;
    }
    const payload={Op,Seq,Token,Ref};
    // Like the watch, echo only a generation actually received from PKJS.
    if(Op==='sync' && Token==='recover')payload.Launch=out.findLast(x=>Number.isInteger(x.Launch))?.Launch;
    events.appmessage({payload});return out.at(-1);
  }
  const config=data=>new Promise(respond=>events.configmessage({data,respond})).then(answer=>{
    assert.deepEqual(writes,[],'no default persistence');return answer;
  });
  return {events,out,env,watch,config,timers};
}

test('Pantry compatibility: rejected shopping sign-in never reaches a private endpoint', async()=>{
  const missing=stock('1.0.0');missing.capabilities.pantry.features.pop();
  for(const data of [stock('0.38.100'),stock('0.41.0\n'),missing]) {
    const b=boot(!!process.env.BUNDLE,true,undefined,env=>{env.fetch=fake(data,env.calls).fetch;});
    const {events,out,env,watch,config}=b;events.ready();
    const check={...forms().check,edit:'cart-v2',idle:true},label='ABCDEF01';
    assert.equal(await config(check),'unsupported');
    assert.ok(!out.some(x=>x.State==='confirmCart'||x.Action));
    const {idle,...proceed}=check;
    assert.equal(await config({...proceed,op:'proceed',label}),'blocked');
    assert.equal(await config({...consent(),op:'connect',ticket:check.ticket,label,editConsent:true,returns:true}),'blocked');
    assert.equal(watch('sync',2).State,'setup');
    for(const [i,op] of ['check','return','undo'].entries()) watch(op,3+i,proof(),op==='undo'?undefined:'a1:deadbeef');
    assert.ok(!out.some(x=>x.Action));
    assertAnonymousPreflight(env.calls);
  }
});
async function integrated(bundle=false) {
  const {events,out,env,watch,config}=boot(bundle);
  assert.ok(events.configmessage && events.ready && !events.webviewclosed);
  events.ready();assert.equal(out.at(-1).State,'ready');
  const setup=watch('sync');assert.equal(setup.State,'setup');assert.ok(setup.Launch>0);
  assert.equal(watch('demo',2).State,'stale');
  assert.equal(watch('disconnect',5).State,'setup');
  assert.equal(env.calls.length,0);
  const {check,join}=forms();
  await stage(config,(op,token)=>watch(op,12,token),out,check,join);
  assert.equal(await config(join),'linked');
  assert.equal(out.at(-1).State,'linked');
  const before=env.fetch;
  env.fetch=async(...args)=>({...await before(...args),status:403});
  watch('sync',6);await new Promise(setImmediate);
  const denied=out.at(-1),after=watch('sync',7);
  assert.deepEqual(denied,{Seq:6,State:'auth',Launch:after.Launch});
  assert.ok(after.Launch>0 && after.Launch!==setup.Launch);assert.equal(after.State,'setup');
  assert.equal(env.calls.length,2);
  assert.ok(env.calls.every(c=>c.options.method==='GET'));
  assert.ok(out.every(o=>!JSON.stringify(o).includes(join.login)&&!JSON.stringify(o).includes(join.pass)));
  assert.doesNotMatch(JSON.stringify(out),/https|Authorization|memberIds|houseId/);
}

test('integrated bridge', async () => {
  await integrated();
});

test('whole read deadline', async () => {
  const {cfg,send,env,timers}=app();const {check,join}=forms();await cfg.stage({check,join});await cfg(join);
  let signal;
  env.fetch=(_,opt)=>{signal=opt.signal;return new Promise(()=>{});};
  const pending=send('sync');const timer=[...timers].find(([,delay])=>delay>8000 && delay<=20000);
  assert.ok(timer);timer[0]();assert.equal((await pending).State,'timeout');assert.ok(signal.aborted);
  assert.equal((await send('sync')).State,'setup');assert.equal(timers.size,0);
});

test('phone read session announces bounded lifetime', async () => {
  const {send,env,cfg,advance}=app(); const {check,join}=forms();
  await cfg.stage({check,join}); await cfg(join);
  const data = {[identity]:{id:'bound',email:'not-for-display'},[current]:{houseId:3,id:71,activeStoreId:null,allStores:false,
    stores:[],listIds:[4],memberIds:['bound'],live:true,closedAt:null},[house+'/stores']:[],[house+'/categories']:[],
    [trip+'/items']:[{id:2,listId:4,name:'Item',quantity:'2 kg',categoryId:null,updatedAt:1,storeIds:[]}],
    [trip+'/review']:{stores:[],uncheckedCount:1}};
  env.fetch=async(url,opt)=>({url,status:200,redirected:false,text:async()=>envelope(data[url.slice(base.length,-'?format=json'.length)])});
  advance(MAX_ACCESS_MS-10000);
  const item=await send('sync');assert.equal(item.State,'item');assert.equal(item.Token,10);
  assert.doesNotMatch(JSON.stringify(item),/bound|not-for-display/);
  advance(10000);assert.deepEqual(await send('next'),{State:'expired'});
  assert.equal((await send('sync')).State,'setup');
});

test('untrusted config origins cannot unlock release', async () => {
  const ui=settings();
  ui.event.ready({target:'pkjs'});await flush();ui.get('base').value=base;ui.get('verify').onclick();await new Promise(setImmediate);
  assert.match(ui.get('status').textContent,/not signed in/i);
  assert.equal(ui.get('access').disabled,true);
  ui.get('connect').onclick();assert.equal(ui.calls.length,1);assert.equal(ui.get('access').disabled,true);
  const {events,watch,config,env}=boot();events.ready();
  const {check,join}=forms();assert.match(await config(check),/^verified:/);
  assert.equal(await config(join),'blocked');assert.equal(watch('sync').State,'setup');
  assert.equal(env.calls.length,1);
  const storage = fs.readFileSync('src/pkjs/remember.js','utf8');
  // Allow only the reviewed calls in the dedicated, gated PKJS module.
  const operations = storage.match(/(?:store\(\)|storage)\.\w+\([^)]*\)/g);
  assert.deepEqual(operations,['store().getItem(key)','storage.getItem(key)','storage.setItem(key,raw)','storage.getItem(key)',
    'store().setItem(key,raw)','store().getItem(key)','store().getItem(key)','store().getItem(key)','store().removeItem(key)','store().getItem(key)']);
  const access = "if (env.__localStorageShimmed !== true) throw new Error('unavailable');\n    return env.localStorage;";
  assert.ok(storage.includes(access));
  const checked = storage.replace(access,'');
  const sources = fs.readdirSync('src/pkjs').filter(f=>f!=='remember.js').map(f=>fs.readFileSync('src/pkjs/'+f,'utf8'));
  for(const src of [ui.html,checked,...sources])
    assert.doesNotMatch(src,/\b(?:console|localStorage|sessionStorage|indexedDB|document\.cookie|XMLHttpRequest|openURL|webviewclosed)\b/i);
});

test('settings exact CSP', async () => {
  const {html}=settings();
  const csp=html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.doesNotMatch(csp,/unsafe-|https?:|\*/);
  for(const name of ['script','style']) {
    const source=html.split('<'+name+'>')[1].split('</'+name+'>')[0];
    const digest=require('node:crypto').createHash('sha256').update(source).digest('base64');
    assert.ok(csp.includes(`${name}-src 'sha256-${digest}'`));
  }
});
if(process.env.BUNDLE) test('packaged bridge gates account, live shopping and cart',async()=>{
  const file='build/pebble-js-app.js';assert.ok(fs.existsSync(file),'Build the watchapp first');
  const js=fs.readFileSync(file,'utf8');
  const postSites=js.split('\n').filter(line=>/(['"`])POST\1/i.test(line)).map(line=>line.trim());
  assert.deepEqual(postSites,[
    "requestOCS('POST',path,done,body);",
    "function refusal(code) { return method === 'POST' && [400,404,409,422].indexOf(code) >= 0; }",
    "if (method === 'POST' && [408,502,503,504].indexOf(response.status) >= 0)"
  ],'only one POST dispatch site and its exact response guards');
  assert.deepEqual(js.split('\n').filter(line=>/\bpost\(/.test(line)).map(line=>line.trim()),[
    "post(house,session,'/items/'+item+'/'+op,done);",
    "post(house,session,'/advance',done,JSON.stringify({storeId:store}));",
    'function post(house,session,suffix,done,body) {'
  ],'the private POST dispatcher only receives exact item and store routes');
  const storage=fs.readFileSync('src/pkjs/remember.js','utf8').split('\n').slice(2).join('\n').trim();
  const normalized=js.replace(/\n\t/g,'\n');
  assert.equal(normalized.split(storage).length,2,'only the reviewed preferences module can access storage');
  assert.doesNotMatch(normalized.replace(storage,''),/\b(?:DELETE|PUT|PATCH|XMLHttpRequest|localStorage|sessionStorage|indexedDB|webviewclosed|openURL)\b/);
  const {events,watch,config,env}=boot(true);events.ready();
  const {check,join}=forms();assert.match(await config(check),/^verified:/);assert.equal(await config(join),'blocked');
  assert.equal(watch('sync').State,'setup');assert.equal(watch('demo',2).State,'stale');
  assert.equal(watch('review',3).State,'setup');assert.equal(env.calls.length,1);
  assert.ok(!env.calls[0].options.headers.Authorization);
});
test('retired fixture commands cannot disturb a shopping grant or replace its current action',async()=>{
  const c=await cartTrial(),p=await c.send('sync');
  for(const op of ['demo','sample','noTrip']){
    assert.equal(await c.config({op}),'blocked');assert.equal((await c.send(op)).State,'stale');
  }
  assert.equal((await c.send('check',p.Action)).Buzz,1);assert.equal(c.posts.length,1);
});
test('setup shows just one stage and distinguishes sign-in submission from authentication',async()=>{
  const {get,approve,ask,proceed,page}=await openSettings();
  const stage=id=>assert.deepEqual(['server','approval','credentials','finish'].filter(x=>!get(x).hidden),[id]);
  stage('approval');assert.equal(get('bound').textContent,base);
  assert.equal(ask.State,'confirmCart');assert.equal(get('code').textContent,ask.Hint);
  assert.equal(get('proceed').disabled,false);await proceed();stage('approval');
  assert.match(get('status').textContent,/Select/);assert.equal(get('proceed').disabled,false);
  await approve();stage('credentials');assert.equal(get('bound').textContent,base);
  assert.equal(get('code').textContent,'');assert.equal(get('proceed').disabled,true);
  const input=consent();get('login').value=input.login;get('pass').value=input.pass;
  get('connect').onclick();get('connect').onclick();await flush();assert.deepEqual(['server','approval','credentials','finish'].filter(x=>!get(x).hidden),[]);
  assert.equal(page.calls.filter(([,m])=>m.op==='connectSave').length,1);
  assert.match(get('status').textContent,/checking your account/i);assert.doesNotMatch(get('status').textContent,/signed in|connected|success/i);
  assert.equal(get('bound').textContent,'');get('disconnect').onclick();await flush();stage('server');
  assert.equal(get('access').disabled,true);assert.equal(get('base').value,'');assert.equal(get('verify').disabled,false);
});
test('phone recovery gives actionable errors and clears consent before retry',async()=>{
  for(const [code,help] of [['offline',/connection/i],['timeout',/try again/i],['unsupported',/Pantry 0\.39\.0 or later/i],['blocked',/try again/i],['auth',/denied/i],['invalid',/address/i],['verified:BAD',/try again/i]]) {
    const p=settings({},async()=>code),{get}=p;p.event.ready({target:'pkjs'});await flush();
    get('base').value=base+'/';get('verify').onclick();assert.equal(p.calls.length,0);
    assert.match(get('status').textContent,/https/i);
    get('base').value=base;get('verify').onclick();await flush();
    assert.match(get('status').textContent,help,code);
    if(code!=='verified:BAD') assert.deepEqual(p.calls.map(([,m])=>m.op),['verify'],'definite refusal needs no follow-up');
    assert.ok(!get('server').hidden && get('credentials').hidden && get('approval').hidden);
    assert.ok(!get('verify').disabled && get('proceed').disabled && get('access').disabled);
    get('verify').onclick();await flush();const retry=p.calls.findLast(([,m])=>m.op==='verify')[1];
    assert.equal(retry.edit,'cart-v2');assert.notEqual(retry.ticket,p.calls[0][1].ticket);
  }
});
test('incomplete sign-in explains missing input without sending or losing watch approval',async()=>{
  const {get,approve,page}=await openSettings();await approve();const count=page.calls.length;
  get('connect').onclick();assert.match(get('status').textContent,/username/i);
  const input=consent();get('login').value=input.login;get('connect').onclick();assert.match(get('status').textContent,/app password/i);
  get('pass').value=input.pass;await flush();
  assert.equal(page.calls.length,count);assert.ok(!get('credentials').hidden);
  get('connect').onclick();await flush();assert.equal(page.calls.length,count+1);
});
test('lost disconnect replies never claim success or strand the page',async()=>{
  for(const way of ['reject','silent']){
    let late;
    const p=settings({},m=>m.op==='disconnect' ? (way==='reject'?Promise.reject(Error('lost')):new Promise(r=>late=r)) : Promise.resolve('unknown'));
    const {get,event,timers}=p;event.ready({target:'pkjs'});await flush();
    get('disconnect').onclick();await flush();
    if(way==='silent') {
      assert.equal(timers.size,1);const [expire,ms]=[...timers][0];assert.ok(ms<=20000);expire();
      late('disconnected');await flush();
    }
    assert.ok(!get('disconnect').disabled && get('credentials').hidden && get('finish').hidden);
    assert.ok(get('server').hidden && get('verify').disabled,'disconnect before another sign-in');
    assert.match(get('status').textContent,/disconnect.*again/i);assert.doesNotMatch(get('status').textContent,/disconnected|signed in/i);
    assert.equal(p.calls.filter(([,m])=>m.op==='disconnect').length,1);
  }
});
test('phone retry focuses each new step and cannot inherit an old approval timer',async()=>{
  const {get,event,timers,calls}=settings({},async m=>m.op==='verify'?'verifiedSave:ABCDEF01':'disconnected'),titles=[];
  get('title').focus=()=>titles.push(get('title').textContent);
  event.ready({target:'pkjs'});await flush();get('base').value=base;get('verify').onclick();await flush();
  const old=[...timers.keys()][0];get('disconnect').onclick();await flush();
  get('base').value=base;get('verify').onclick();await flush();const count=calls.length;
  old();assert.equal(calls.length,count);assert.equal(get('approval').hidden,false);
  assert.equal(titles.at(-1),'Compare code');
  const current=[...timers.keys()][0];current();await flush();assert.match(get('status').textContent,/expired/i);
  assert.ok(!get('server').hidden && !get('verify').disabled && get('access').disabled);
  assert.equal(get('code').textContent,'');assert.equal(get('bound').textContent,'');
  assert.equal(calls.at(-1)[1].op,'abandon');
});
test('lost or malformed approval replies retire the matching cart gate, not a later attempt',async()=>{
  for(const phase of ['verify','proceed'])for(const way of ['reject','malformed']) {
    const b=boot(!!process.env.BUNDLE);b.events.ready();
    const ui=settings({},async m=>{
      const answer=await b.config(m);if(m.op!==phase)return answer;
      if(way==='reject')throw Error('dropped');return 'unexpected';
    });
    const {get}=ui;ui.event.ready({target:'pkjs'});await flush();get('base').value=base;get('verify').onclick();await flush();
    const ask=b.out.find(x=>x.State==='confirmCart');assert.ok(ask);
    if(phase==='proceed') {
      assert.equal(b.watch('approveCart',1,ask.Token).State,'approvedCart');get('proceed').onclick();await flush();
    }
    assert.equal(ui.calls.at(-1)[1].op,'abandon');assert.equal(ui.calls.at(-1)[1].ticket,ui.calls[0][1].ticket);
    assert.equal(b.watch('approveCart',2,ask.Token).State,'stale');
    assert.equal(await b.config({...consent(),op:'connect',ticket:ui.calls[0][1].ticket,label:ask.Hint,editConsent:true,returns:true}),'blocked');
    assert.equal(b.env.calls.length,1);assert.ok(get('credentials').hidden && get('access').disabled);
  }
});
test('delayed bridge callbacks cannot open credentials or report success for a newer attempt',async()=>{
  for(const phase of ['verify','proceed']) {
    const b=boot(!!process.env.BUNDLE);b.events.ready();let late;
    const ui=settings({},async m=>{
      const answer=await b.config(m);
      if(m.op===phase && !late) return new Promise(resolve=>late=()=>resolve(answer));
      return answer;
    });
    const {get}=ui;ui.event.ready({target:'pkjs'});await flush();
    async function verify(){get('base').value=base;get('verify').onclick();await flush();return b.out.at(-1);}
    const old=await verify();
    if(phase!=='verify'){
      assert.equal(b.watch('approveCart',1,old.Token).State,'approvedCart');get('proceed').onclick();await flush();
    }
    assert.ok(late);get('disconnect').onclick();await flush();const fresh=await verify();
    assert.notEqual(fresh.Token,old.Token);assert.equal(b.watch('approveCart',2,old.Token).State,'stale');
    late();await flush();assert.equal(get('code').textContent,fresh.Hint);assert.equal(get('approval').hidden,false);
    assert.ok(get('credentials').hidden && get('finish').hidden && get('access').disabled);
    get('proceed').onclick();await flush();assert.match(get('status').textContent,/Select/);
    assert.ok(b.env.calls.every(x=>x.options.method==='GET' && !x.options.headers.Authorization));
  }
});
test('two minutes start with Check address even when preflight is slow and page timers are suspended',async()=>{
  for(const edge of ['verify','proceed','sign-in','rollback','base']) {
    let now=5000;
    const ui=settings({Date:{now:()=>now}},async m=>{
      if(m.op==='verify'){now+=edge==='verify'?120000:6000;return 'verifiedSave:1234ABCD';}
      if(m.op==='proceed'){if(edge==='proceed')now+=114000;return 'allowedSave';}
      return 'disconnected';
    });
    const {get}=ui;ui.event.ready({target:'pkjs'});await flush();get('base').value=base;get('verify').onclick();await flush();
    if(edge!=='verify'){get('proceed').onclick();await flush();}
    if(!['verify','proceed'].includes(edge)) {
      assert.equal(get('access').disabled,false);const input=consent();get('login').value=input.login;get('pass').value=input.pass;
      if(edge==='base')get('base').value=base+'/other';else if(edge==='rollback')now=4999;else now+=114000;
      get('connect').onclick();await flush();
    }
    assert.equal(get('pass').value,'');assert.equal(get('code').textContent,'');assert.match(get('status').textContent,/expired/i);
    assert.ok(!ui.calls.some(([,m])=>m.op==='connectSave'));assert.equal(ui.calls.at(-1)[1].op,'abandon');
  }
});
test('malformed new sign-in acknowledgement cannot claim storage or trigger a fallback',async()=>{
  let now=1000;
  const ui=settings({Date:{now:()=>now}},async m=>({verify:'verifiedSave:1234ABCD',proceed:'allowedSave',connectSave:'unexpected',disconnect:'disconnected'})[m.op]);
  const {get,timers}=ui;ui.event.ready({target:'pkjs'});await flush();get('base').value=base;get('verify').onclick();await flush();
  get('proceed').onclick();await flush();const input=consent();get('login').value=input.login;get('pass').value=input.pass;
  get('connect').onclick();await flush();assert.ok(get('server').hidden && get('finish').hidden && get('verify').disabled);
  now+=25000;[...timers.keys()][0]();await flush();assert.match(get('status').textContent,/couldn.t confirm saving/i);assert.equal(get('pass').value,'');
  assert.deepEqual(ui.calls.map(([,m])=>m.op),['verify','proceed','connectSave']);
  get('check').onclick();await flush();assert.ok(!get('server').hidden && !get('verify').disabled);
});
test('watch gate rejects self approval and binds one fresh action',async()=>{
  const {cfg,send,env,notices}=app();const {check,join}=forms();
  const status=await cfg(check);
  assert.equal(await cfg(join),'blocked','the sender cannot approve its own connection');
  assert.match(status,/^verified:[A-F0-9]{8}$/);
  const {State,Hint,Token}=notices.at(-1);assert.equal(State,'confirm');assert.equal(Hint,status.slice(9));
  assert.match(Token,/^[0-9a-f]{32}$/);assert.notEqual(Token,check.ticket);
  assert.doesNotMatch(JSON.stringify(notices),/https|example|nextcloud/);
  const proceed={...check,op:'proceed',label:Hint};
  assert.equal(await cfg(proceed),'waiting');assert.equal(await cfg({op:'approve',ticket:Token}),'blocked');
  assert.equal((await send('approve',proof())).State,'stale');assert.equal(await cfg(proceed),'waiting');
  assert.equal((await send('approve',Token)).State,'approved');
  assert.equal((await send('approve',Token)).State,'stale');
  const connect={...proceed,op:'connect',...consent()};
  assert.equal(await cfg(connect),'blocked');assert.equal(await cfg(proceed),'allowed');
  assert.equal(await cfg(proceed),'blocked');assert.equal(await cfg(connect),'linked');
  assert.equal(await cfg(connect),'blocked');assert.equal(env.calls.length,1);
});
test('preflight replay cancellation and expiry close both gates',async()=>{
  const {cfg,send,env,notices,advance}=app();const a=forms(),b=forms();
  await cfg(a.check);const old=notices.at(-1);
  assert.equal(await cfg(a.check),'blocked');assert.equal(env.calls.length,1);
  await cfg(b.check);const ask=notices.at(-1);
  assert.equal((await send('approve',old.Token)).State,'stale');
  assert.equal((await send('cancel',old.Token)).State,'stale');
  assert.equal((await send('approve',ask.Token)).State,'approved');
  const proceed={...b.check,op:'proceed',label:ask.Hint};
  for(const extra of [{base:base+'/other'},{ticket:proof()},{label:old.Hint},{approved:true}])
    assert.equal(await cfg({...proceed,...extra}),'blocked');
  assert.equal((await send('cancel',ask.Token)).State,'setup');
  assert.equal(await cfg(proceed),'blocked');assert.equal(await cfg(a.check),'blocked');
  const c=forms();await cfg.stage(c);advance(120000);
  assert.equal(await cfg(c.join),'blocked');assert.equal((await send('sync')).State,'setup');
  const d=forms();await cfg.stage(d);await cfg({op:'disconnect'});assert.equal(await cfg(d.join),'blocked');
  const e=forms();await cfg(e.check);const req=notices.at(-1);
  await cfg({op:'disconnect'});assert.equal((await send('approve',req.Token)).State,'stale');
  assert.ok(env.calls.every(c=>!c.options.headers.Authorization));
});
test('authorization requires random and observable request controls',async()=>{
  for(const key of ['crypto','btoa','AbortController','Request','fetch']) {
    const env=fake();delete env[key];const {cfg,notices}=app(env);
    assert.equal(await cfg(forms().check),'blocked',key);assert.equal(env.calls.length,0);
    assert.ok(!notices.some(x=>x.State==='confirm'));
  }
  const {cfg,send,env}=app();const a=forms();await cfg.stage(a);await cfg(a.join);
  env.Request=class extends Request {constructor(...args){super(...args);this.headers.delete('Authorization');}};
  assert.equal((await send('sync')).State,'blocked');assert.equal(env.calls.length,1);
  assert.equal((await send('sync')).State,'setup');
});
const flush=()=>new Promise(setImmediate);
// The same settings WebView can outlive the PKJS runtime. A later
// availability check observes the record, never another request's receipt.
for(const kind of ['cold','expiry','suspended expiry','denied','warm','watch disconnect'])test('retained receipt: '+kind,async()=>{
  let now=1000;const store=new Map();
  const runtime=()=>{const x=boot(!!process.env.BUNDLE,true,undefined,env=>{
    env.now=()=>now;env.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  });x.events.ready();return x;};
  let b=runtime();const config=m=>b.config(m),page=settings({},config,config),{event,get}=page;
  const click=async id=>{assert.equal(get(id).disabled,false,id);get(id).onclick();await flush();};
  event.ready({target:'pkjs'});await flush();get('base').value=base;await click('verify');const prompt=b.out.at(-1);
  assert.equal(prompt.State,'confirmCart');assert.equal(b.watch('approveCart',20,prompt.Token).State,'approvedCart');
  await click('proceed');const input=consent();get('login').value=input.login;get('pass').value=input.pass;
  const c=await cartTrial(b);
  get('connect').onclick();await flush();[...page.timers.keys()][0]();await flush();
  assert.match(get('status').textContent,/^Sign-in saved\./);assert.equal(get('login').value+get('pass').value,'');
  if(kind==='denied'){c.sim.status=401;assert.equal((await c.send('sync')).State,'auth');}
  else assert.equal((await c.send('sync')).State,'item');
  now+=60000;
  if(kind==='cold')b=runtime();
  if(kind.includes('expiry')){
    now+=(MAX_ACCESS_MS-60000);
    if(kind==='expiry')[...b.timers].find(([,delay])=>delay===MAX_ACCESS_MS)[0]();
    else assert.equal(b.watch('sync',19).State,'expired');
  }
  if(kind==='watch disconnect')assert.equal(b.watch('disconnect',21).State,'setup');
  if(kind!=='warm')for(let seq=1;seq<=3;seq++)assert.equal(b.watch('sync',seq).State,'setup');
  const n=c.trace.length,requests=b.env.calls.length;
  page.document.visibilityState='hidden';event.visibilitychange();
  page.document.visibilityState='visible';event.visibilitychange();event.pageshow();await flush();
  assert.equal(c.trace.length,n);assert.equal(b.env.calls.length,requests);
  assert.deepEqual(page.calls.map(([,m])=>m.op),['verify','proceed','connectSave','saveStatus']);
  assert.doesNotMatch(get('status').textContent,/^Sign-in saved\./);
  if(kind==='warm'){
    assert.match(get('title').textContent,/phone session/i);assert.match(get('status').textContent,/refresh/i);
    assert.ok(get('server').hidden && get('verify').disabled);
    b.watch('sync',1);await flush();assert.equal(b.out.at(-1).State,'item');assert.equal(b.out.at(-1).Token,MAX_ACCESS_SECONDS-60);
  }else{
    assert.ok(get('finish').hidden && !get('server').hidden && get('verify').disabled);
    assert.equal(get('shop').disabled,false);assert.match(get('status').textContent,/saved sign-in is on this phone/i);
  }
  assert.deepEqual(page.checks,[['pkjs',{op:'status'}],['pkjs',{op:'status'}]]);
  assert.equal(page.calls[0][1].idle,true);
});
test('a missing bridge on return cannot leave a previous session on screen',async()=>{
  let state='temporary';const page=settings({},undefined,async()=>state);
  const {get,event}=page;event.ready({target:'pkjs'});await flush();
  assert.match(get('title').textContent,/temporary/i);
  const send=page.bridge.sendMessage;page.bridge.sendMessage=null;
  event.visibilitychange();await flush();
  assert.match(get('title').textContent,/unknown/i);assert.equal(page.checks.length,1);
  assert.ok(get('verify').disabled && get('access').disabled);
  page.bridge.sendMessage=send;state='none';get('check').onclick();await flush();
  assert.ok(!get('verify').disabled && get('finish').hidden);assert.equal(page.checks.length,2);
  assert.equal(page.calls.length,0);
});
test('session Check is bounded and coalesced; unknown, lost and older replies stay recoverable',async()=>{
  for(const kind of ['blocked','unexpected','object','reject','throw','timeout','late','rollback']) {
    let time=1000,release,answer;
    const ui=settings({Date:{now:()=>time}},undefined,()=>{
      if(answer)return Promise.resolve(answer);
      if(kind==='reject')return Promise.reject(Error('bridge'));
      if(kind==='throw')throw Error('host');
      return new Promise(r=>release=r);
    });
    const {get,event,checks,timers}=ui;event.ready({target:'pkjs'});
    assert.equal(checks.length,1);assert.equal(get('verify').disabled,true);
    if(release){
      const [[expire,ms]]=[...timers];assert.ok(ms>0 && ms<=10000);event.pageshow?.();get('check').onclick();
      assert.equal(checks.length,1);
      if(kind==='timeout')expire();
      if(kind==='late')time+=ms+10;
      if(kind==='rollback')time--;
      release(kind==='object'?{status:'none'}:kind==='blocked'||kind==='unexpected'?kind:'none');
    }
    await flush();assert.equal(timers.size,0);assert.match(get('title').textContent,/unknown|uncertain/i);
    assert.ok(get('server').hidden && get('verify').disabled && get('access').disabled && !get('check').disabled);
    assert.ok(!get('disconnect').disabled);assert.equal(ui.calls.length,0);assert.equal(checks.length,1);
    answer='none';get('check').onclick();await flush();assert.equal(checks.length,2);
    assert.ok(!get('server').hidden && !get('verify').disabled);assert.equal(ui.calls.length,0);
  }
});
test('another setup or temporary session cannot be replaced from a stale phone form',async()=>{
  for(const state of ['temporary','pending'])for(const race of [true,false]){
    const b=boot(!!process.env.BUNDLE),p=settings({},b.config,b.config);b.events.ready();
    if(race){p.event.ready({target:'pkjs'});await flush();}
    if(state==='temporary')await authorizeEdit(b);else await b.config({...forms().check,edit:'cart-v2'});
    const n=b.out.length, timers=[...b.timers];
    if(!race){p.event.ready({target:'pkjs'});await flush();}
    p.get('base').value=base;p.get('verify').onclick();await flush();
    assert.equal(p.get('server').hidden,true);assert.ok(p.get('verify').disabled && !p.get('check').disabled);
    assert.match(p.get('title').textContent,state==='pending'?/progress|pending/i:/temporary/i);
    assert.equal(p.calls.length,race?1:0);assert.equal(await b.config({op:'status'}),state==='pending'?state:'temporary:empty');
    assert.equal(b.out.length,n);assert.deepEqual([...b.timers],timers);assert.equal(b.env.calls.length,1);
    if(state==='pending')assert.equal(b.watch('approveCart',70,b.out.at(-1).Token).State,'approvedCart');
  }
});
test('PKJS ready during status retires a held temporary reply and checks the new runtime once',async()=>{
  const warm=boot(!!process.env.BUNDLE),cold=boot(!!process.env.BUNDLE);
  warm.events.ready();await authorizeEdit(warm);
  let runtime=warm,release;
  const p=settings({},undefined,async m=>{
    const result=await runtime.config(m);
    if(runtime===warm){assert.equal(result,'temporary:empty');await new Promise(r=>release=r);}
    return result;
  });
  const ready=()=>p.event.ready({target:'pkjs'});
  ready();await flush();const [old]=p.timers.keys();assert.equal(p.checks.length,1);
  runtime=cold;cold.events.ready();ready();release();await flush();old();await flush();
  assert.equal(p.get('finish').hidden,true,'old runtime cannot report temporary after replacement');
  assert.ok(!p.get('server').hidden && !p.get('verify').disabled);assert.match(p.get('status').textContent,/no sign-in on this phone/i);
  assert.deepEqual(p.checks,[['pkjs',{op:'status'}],['pkjs',{op:'status'}]]);
  assert.equal(p.timers.size,0);assert.equal(p.calls.length,0);assert.equal(cold.env.calls.length,0);
  assert.equal(await warm.config({op:'status'}),'temporary:empty');
});
test('ready churn during observation is bounded, cannot authorize and allows a manual check',async()=>{
  for(const mode of ['timeout','churn','hide','disconnect']){
    const replies=[],p=settings({},async()=>'disconnected',()=>new Promise(r=>replies.push(r)));
    const ready=()=>p.event.ready({target:'pkjs'}),{get,event,timers}=p;
    ready();const [[old,limit]]=[...timers];assert.equal(limit,5000);
    event.ready({target:'plugin'});event.pageshow();assert.equal(replies.length,1);
    for(let i=0;i<20;i++)ready();
    if(mode==='hide')event.pagehide();
    if(mode==='disconnect')get('disconnect').onclick();
    old();replies[0]('temporary');await flush();
    if(mode==='hide'||mode==='disconnect'){
      assert.equal(replies.length,1);assert.equal(timers.size,0);
      assert.equal(p.calls.length,mode==='hide'?0:1);continue;
    }
    assert.equal(replies.length,2);assert.equal(timers.size,1);assert.ok(get('verify').disabled);
    const [[last,ms]]=[...timers];assert.equal(ms,5000);
    if(mode==='churn')for(let i=0;i<20;i++)ready();
    else last();
    replies[1]('none');await flush();last();await flush();
    assert.equal(replies.length,2);assert.equal(timers.size,0);assert.match(get('title').textContent,/unknown/i);
    assert.ok(get('verify').disabled && get('access').disabled);
    get('check').onclick();replies[2]('none');await flush();assert.equal(get('verify').disabled,false);
    assert.equal(p.calls.length,0);
  }
});
test('returning from pagehide or suspension cannot consume stale probe results',async()=>{
  for(const kind of ['pagehide','hidden','disconnect','timeout']){
    const pending=[];
    const p=settings({},async m=>m.op==='verify'?'verifiedSave:1234ABCD':'disconnected',()=>new Promise(r=>pending.push(r)));
    const {get,event,document,timers}=p;event.ready({target:'pkjs'});const [old]=timers.keys();
    if(kind==='pagehide'){
      event.pagehide();event.ready({target:'pkjs'});assert.equal(p.checks.length,1);
      event.pageshow({persisted:true});
    }else if(kind==='hidden'){
      document.visibilityState='hidden';event.visibilitychange();
      document.visibilityState='visible';event.visibilitychange();
    }else if(kind==='disconnect'){
      get('disconnect').onclick();await flush();assert.deepEqual(p.calls.map(([,m])=>m.op),['disconnect']);
      get('check').onclick();
    }else {old();get('check').onclick();}
    assert.equal(pending.length,2,kind);old();pending[0]('none');await flush();
    assert.ok(get('verify').disabled && get('server').hidden && timers.size===1);
    pending[1]('none');await flush();assert.ok(!get('verify').disabled && !get('server').hidden);
    get('base').value=base;get('verify').onclick();await flush();
    event.ready({target:'pkjs'});event.pageshow();event.visibilitychange();get('check').onclick();old();await flush();
    assert.equal(p.checks.length,2);assert.equal(get('code').textContent,'1234ABCD');assert.equal(timers.size,1);
  }
});
test('dismissed setup clears inputs, restores status and never promotes late handoffs',async()=>{
  for(const op of ['approval','credentials','disconnect']){
    let late;const p=settings({},m=>m.op===op?new Promise(r=>late=r):Promise.resolve(m.op==='verify'?'verifiedSave:ABCD1234':'allowedSave'));
    const {get,event}=p;event.ready({target:'pkjs'});await flush();
    if(op==='disconnect')get('disconnect').onclick();
    else {
      get('base').value=base;get('verify').onclick();await flush();
      if(op!=='approval'){
        get('proceed').onclick();await flush();const credentials=consent();get('login').value=credentials.login;get('pass').value=credentials.pass;
      }
    }
    event.ready({target:'pkjs'});event.visibilitychange();get('check').onclick();assert.equal(p.checks.length,1);
    event.pagehide();event.pageshow({persisted:true});await flush();
    assert.equal(get('login').value,'');assert.equal(get('pass').value,'');assert.equal(get('code').textContent,'');
    assert.ok(get('credentials').hidden && get('access').disabled && !get('disconnect').disabled);
    if(late){
      late('disconnected');await flush();
      assert.equal(p.checks.length,1);assert.ok(get('server').hidden && get('finish').hidden && get('verify').disabled);
      assert.match(get('title').textContent,/uncertain/i);assert.equal(p.calls.filter(([,m])=>m.op===op).length,1);
    }else{
      assert.equal(p.checks.length,2);assert.equal(p.calls.at(-1)[1].op,'abandon');assert.ok(!get('verify').disabled);
    }
    assert.equal(p.timers.size,0);
  }
});
async function openSettings() {
  const b=boot(!!process.env.BUNDLE);b.events.ready();
  const replies=[];
  const page=settings({},async msg=>{const code=await b.config(msg);replies.push(code);return code;});
  const {get}=page;
  page.event.ready({target:'pkjs'});await flush();get('base').value=base;get('verify').onclick();await flush();
  const ask=b.out.at(-1);assert.equal(ask.State,'confirmCart');assert.equal(get('code').textContent,ask.Hint);
  assert.ok(get('credentials').hidden && get('access').disabled);
  function proceed(){get('proceed').onclick();return flush();}
  async function approve(){assert.equal(b.watch('approveCart',1,ask.Token).State,'approvedCart');await proceed();assert.ok(!get('credentials').hidden);}
  return {...b,page,replies,ask,proceed,approve,get};
}
test('page cancellation clears staged watch permission and ignores delayed verification',async()=>{
  for(const mode of ['hide','expiry','disconnect','cancel']) {
    const {page,get,approve,ask,config,watch,env}=await openSettings();await approve();
    const input=consent();get('login').value=input.login;get('pass').value=input.pass;
    if(mode==='hide') page.event.pagehide();
    if(mode==='expiry') [...page.timers.keys()][0]();
    if(mode==='disconnect') get('disconnect').onclick();
    if(mode==='cancel') {assert.equal(watch('cancel',2,ask.Token).State,'setup');page.event.pagehide();}
    await flush();
    assert.equal(get('login').value,'');assert.equal(get('pass').value,'');assert.equal(get('access').disabled,true);
    const {edit,...grant}=page.calls[1][1];assert.equal(edit,'cart-v2');
    assert.equal(await config({...grant,op:'connectSave',...input,editConsent:true,returns:true}),'blocked',mode);
    assert.equal(env.calls.length,1);
  }
  let release;
  const ui=settings({},m=>m.op==='verify'?new Promise(r=>release=r):Promise.resolve('disconnected'));
  ui.event.ready({target:'pkjs'});await flush();ui.get('base').value=base;ui.get('verify').onclick();ui.get('disconnect').onclick();
  release('verifiedSave:'+proof().slice(0,8).toUpperCase());await flush();assert.equal(ui.get('proceed').disabled,true);
});
test('internal read approval reaches authenticated reads but no cart authority',async()=>{
  const {watch,env,config,out}=boot(!!process.env.BUNDLE),{check,join}=forms();
  const verified=await config(check);assert.match(verified,/^verified:[A-F0-9]{8}$/);
  const ask=out.at(-1);assert.equal(ask.State,'confirm');
  const next={...check,op:'proceed',label:ask.Hint};
  assert.equal(await config(next),'waiting');assert.equal(watch('approveCart',1,ask.Token).State,'stale');
  assert.equal(watch('approve',1,ask.Token).State,'approved');assert.equal(await config(next),'allowed');
  assert.equal(env.calls.length,1);
  const tripData=await testTrip();tripData.env.calls.length=0;env.fetch=tripData.env.fetch;
  const input=consent(),captured={...check,op:'connect',...input,label:ask.Hint};
  assert.equal(await config({...join,label:ask.Hint}),'blocked');
  assert.equal(await config({...captured,editConsent:true,returns:true}),'blocked');
  assert.equal(await config(captured),'linked');assert.equal(out.at(-1).State,'linked');
  assert.equal(await config(captured),'blocked');
  // The unmodified watch's linked notification handler requests sync (tested in watch.c).
  watch('sync',2);await flush();const item=out.at(-1);
  assert.equal(item.State,'item');assert.equal(item.Title,'Pears');assert.equal(item.Progress,'1/4 here');
  assert.ok(!item.Hint && !item.Undo && !item.Buzz && item.Token>0 && item.Token<=MAX_ACCESS_SECONDS);
  assert.equal(watch('next',3).Group,'Bakery');assert.equal(watch('review',4).Title,'Carrots');
  assert.equal(watch('list',5).Qty,'500 g');
  for(const op of ['check','undo'])assert.equal(watch(op,6,item.Token).State,'stale');
  assert.equal(tripData.calls.length,8);
  assert.equal(tripData.env.calls.length,8);
  for(const {url,options} of tripData.env.calls) {
    assert.ok(url.startsWith(base+'/ocs/v2.php/'));assert.equal(options.method,'GET');
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    assert.ok(options.headers.Authorization==='Basic '+btoa(input.login+':'+input.pass));
  }
  watch('sync',7,'recover');await flush();
  const recovered=out.at(-1);
  assert.equal(recovered.Seq,7);assert.equal(recovered.Launch,item.Launch);
  assert.ok(recovered.Rows && !recovered.Action && !recovered.Undo && !recovered.Buzz);
  assert.equal(tripData.calls.length,16,'current no-Ref recovery stays GET-only under read-only access');
  tripData.sim.session.activeStoreId=12;tripData.sim.session.stores.push({storeId:12});
  watch('sync',8);await flush();assert.deepEqual(out.at(-1),{Seq:8,State:'replaced',Launch:item.Launch});
  assert.equal(watch('next',9).State,'stale');
  tripData.sim.status=401;watch('sync',10);await flush();assert.equal(out.at(-1).State,'auth');
  assert.equal(watch('sync',11).State,'setup');
  const wire=JSON.stringify([verified,out]);
  for(const value of [base,input.login,input.pass,captured.ticket,tripData.sim.account,'Authorization'])assert.ok(!wire.includes(value));
  assert.ok(!item.Action);
});
test('superseding checks settle once; failed credential submission cannot replay approval',async()=>{
  const {cfg,env,notices}=app();let release,signal;const original=env.fetch;
  env.fetch=(...args)=>{signal=args[1].signal;return new Promise(resolve=>release=()=>resolve(original(...args)));};
  const results=[];cfg(forms().check).then(x=>results.push(x));await cfg({op:'disconnect'});
  assert.ok(signal.aborted);release();await flush();assert.deepEqual(results,['blocked']);
  assert.equal(notices.at(-1).State,'setup');env.fetch=original;
  const a=forms();await cfg.stage(a);assert.equal(await cfg({...a.join,pass:''}),'blocked');
  assert.equal(await cfg(a.join),'blocked');assert.equal(notices.at(-1).State,'setup');
});
test('unmodified runtime hostile redirect expiry offline and late callback',async()=>{
  for(const mode of ['redirect','expiry','offline','reset','none']) {
    const b=boot(!!process.env.BUNDLE),{watch,env,out,timers,config}=b;b.events.ready();await authorizeEdit(b);
    assert.equal(out.at(-1).State,'linked');
    const seen=[];let release;
    env.fetch=async(url,opt)=>{
      seen.push({url,opt});if(mode==='offline')throw Error('offline');
      if(mode==='reset'||mode==='expiry')await new Promise(r=>release=r);
      return {url:mode==='redirect'?base+'/other':url,redirected:mode==='redirect',status:200,
        text:async()=>envelope(url.includes('/cloud/user?')?{id:'sample'}:null)};
    };
    watch('sync',2);
    if(mode==='expiry'||mode==='reset') {
      if(mode==='expiry') [...timers].find(([,delay])=>delay===MAX_ACCESS_MS)[0]();
      else await config({op:'disconnect'});
      assert.ok(seen[0].opt.signal.aborted);release();
    }
    await flush();assert.equal(out.at(-1).State,{redirect:'blocked',expiry:'expired',offline:'offline',reset:'setup',none:'none'}[mode]);
    assert.equal(seen.length,mode==='none'||mode==='offline'?2:1);assert.ok(!out.at(-1).Title);
    assert.ok(seen.every(({url,opt})=>url.startsWith(base+'/ocs/') && opt.method==='GET' && opt.redirect==='error'));
    if(['redirect','reset','expiry'].includes(mode)) assert.equal(watch('sync',3).State,'setup');
  }
});
test('watch cancel survives connect and aborts in-flight sync without late delivery',async()=>{
  for(const order of ['before','after','during','replacement']) {
    const b=boot(!!process.env.BUNDLE),{watch,env,config,timers,out}=b;b.events.ready();
    const {check,join}=forms();await stage(config,(op,token)=>watch(op,1,token),out,check,join);
    const ask=out.find(x=>x.State==='confirm');
    if(order==='before') assert.equal(watch('cancel',2,ask.Token).State,'setup');
    assert.equal(await config(join),order==='before'?'blocked':'linked');
    if(order!=='before') {
      assert.equal(out.at(-1).State,'linked');
      assert.ok(out.at(-1).Token===ask.Token,'queued linked must carry its own event');
    }
    let event=ask.Token;
    if(order==='replacement') {
      // Replacement now requires explicit teardown. Keep the stale-cancel
      // and in-flight cancellation assertions against the fresh grant below.
      assert.equal(await config(forms().check),'temporary');
      assert.equal(out.at(-1).Token,ask.Token);
      assert.equal(await config({op:'disconnect'}),'disconnected');
      const b=forms();await stage(config,(op,token)=>watch(op,3,token),out,b.check,b.join);
      event=out.findLast(x=>x.State==='confirm').Token;
      assert.notEqual(event,ask.Token);assert.equal(await config(b.join),'linked');
      assert.equal(watch('cancel',4,ask.Token).State,'stale');
    }
    let release,signal,reads=0;
    env.fetch=(url,options)=>{
      reads++;signal=options.signal;
      return new Promise(resolve=>release=()=>resolve({url,redirected:false,status:200,text:async()=>envelope({id:'demo'})}));
    };
    const inFlight=order==='during'||order==='replacement';
    if(inFlight){watch('sync',5);assert.equal(reads,1);}
    if(order!=='before')assert.equal(watch('cancel',6,event).State,'setup',order);
    const count=out.length;
    if(inFlight){assert.ok(signal.aborted);release();await flush();assert.equal(out.length,count);}
    assert.equal(timers.size,0);assert.equal(watch('sync',7).State,'setup');
    assert.equal(reads,inFlight?1:0);assert.equal(watch('cancel',8,event).State,'stale');
  }
});
test('phone changes on sync adopt current solo trip and keep selection by id',async()=>{
  const c=await cartTrial();const a=await c.send('sync'),sel=aisle(a).selected;
  c.sim.cart[0].items.push(c.sim.items.pop());
  const next=await c.send('sync');assert.ok(next.Action);assert.equal(next.Progress,'2/4 here');
  assert.equal(next.Notice,'changed');assert.equal(aisle(next).selected.ref,sel.ref);assert.ok(!next.Undo && !next.Buzz);
  c.sim.items.unshift(c.sim.cart[0].items.pop());c.sim.items.reverse();
  c.sim.items.find(x=>x.id===85).quantity='5';
  const moved=await c.send('sync');assert.equal(moved.Qty,'5');assert.equal(aisle(moved).selected.ref,sel.ref);
  assert.equal(moved.Notice,'changed');assert.equal(moved.Progress,'1/4 here');
  assert.equal((await c.send('check',next.Action,sel.ref)).State,'stale');assert.equal(c.posts.length,0);
  const added=await c.send('check',moved.Action,sel.ref);assert.equal(added.Buzz,1);assert.equal(added.Undo,'Pears');
  c.sim.items.reverse();const current=await c.send('sync');assert.ok(current.Action && !current.Notice);
  assert.equal(current.Undo,'Pears');
  assert.equal((await c.send('undo',added.Action)).State,'stale');assert.equal(c.posts.length,1);
});
test('refresh with changed rows replaces scoped actions without retargeting a check, return or Undo',async()=>{
  for(const op of ['check','return','undo']) {
    const c=await cartTrial();let p=await c.send('sync');
    if(op==='undo')p=await c.send('check',p.Action);
    if(op==='return')p=await c.send('review');
    const pick=aisle(p).rows.at(-1),count=c.posts.length;
    c.sim.items.reverse();c.sim.cart[0].items[0].quantity='new';
    const fresh=await c.send('sync',undefined,pick.ref);
    assert.equal(fresh.Notice,'changed');assert.equal(c.posts.length,count);assert.ok(!fresh.Undo && !fresh.Ref && !fresh.Buzz);
    assert.ok(fresh.Action && fresh.Action!==p.Action);assert.equal(aisle(fresh).selected.ref,pick.ref);
    assert.equal((await c.send(op,p.Action,op==='undo'?undefined:pick.ref)).State,'stale');assert.equal(c.posts.length,count);
    const next=await c.send(op==='return'?'return':'check',fresh.Action,pick.ref);
    assert.equal(next.Buzz,1);assert.equal(c.posts.length,count+1);
  }
});
test('lost check, return and Undo read before allowing a deliberate action, with no replay or receipt',async()=>{
  for(const op of ['check','undo','return'])for(const kind of ['lost','collateral','notMoved','denied','invalid']) {
    const c=await cartTrial();let p=await c.send('sync');
    if(op==='undo')p=await c.send('check',p.Action);
    if(op==='return')p=await c.send('review');
    const ref=op==='undo'?undefined:aisle(p).selected.ref,count=c.posts.length;
    c.sim.ignore=kind==='notMoved';c.trace.length=0;
    c.sim.after=()=>{
      if(kind==='collateral'){c.sim.items.reverse();c.sim.items.at(-1).updatedAt++;}
      if(kind==='denied')c.sim.status=401;
      if(kind==='invalid')c.sim.items.push({...c.sim.items[0]});
      throw Error('lost');
    };
    const x=await c.send(op,p.Action,ref);assert.ok(!x.Buzz && !x.Undo && !x.Ref);assert.equal(c.posts.length,count+1);
    assert.deepEqual(c.trace.map(x=>x[0]),['POST',...Array(kind==='denied'?1:8).fill('GET')]);
    if(kind==='denied'){assert.equal(x.State,'auth');assert.equal((await c.send('sync')).State,'setup');continue;}
    if(kind==='invalid'){assert.equal(x.State,'invalid');assert.ok(!x.Action);c.sim.items.pop();}
    else{
      assert.equal(x.Notice,'reconciled');assert.equal(x.Hint,'EDIT');
      if(kind==='notMoved')assert.equal(x.Progress,p.Progress);
      else assert.equal(x.Progress,op==='return'?undefined:op==='check'?'2/4 here':'1/4 here');
    }
    assert.equal((await c.send(op,p.Action,ref)).State,'stale');assert.equal(c.posts.length,count+1);
    const current=await c.send('sync');assert.ok(!current.Undo && !current.Buzz);if(current.Rows)assert.ok(current.Action);
  }
});
test('a successful POST uses cached order, and the next refresh re-centers on the externally moved row',async()=>{
  const c=await cartTrial();c.sim.items=Array.from({length:20},(_,i)=>({...c.sim.items[0],id:501+i,name:'Item '+i}));
  const p=await c.send('sync'),old=aisle(p),pick=old.rows[2];
  c.sim.after=()=>c.sim.items.splice(12,0,c.sim.items.shift());c.trace.length=0;
  const r=await c.send('check',p.Action,pick.ref);
  assert.equal(r.Ref,pick.ref);assert.equal(r.Buzz,1);assert.equal(r.Undo,pick.title);
  assert.equal(aisle(r).rows[0].ref,old.rows[0].ref);assert.equal(c.trace.length,1);
  const fresh=await c.send('sync',undefined,old.rows[0].ref);
  assert.equal(aisle(fresh).selected.ref,old.rows[0].ref);assert.equal(aisle(fresh).pos,2);
  assert.ok(fresh.Action && !fresh.Buzz && !fresh.Notice);assert.equal(fresh.Undo,pick.title);
});
test('one bounded recovery pass on offline or timeout uses only GET and keeps original expiry',async()=>{
  for(const kind of ['offline','permanent','deadline','request','invalid','denied','changed']) {
    const c=await cartTrial(),p=await c.send('sync');const original=c.env.fetch;
    const expiry=[...c.timers].find(x=>x[1]===MAX_ACCESS_MS)[0];let late,aborted,count=0;
    c.env.fetch=async(url,opt)=>{
      assert.equal(opt.method,'GET');count++;
      if(kind==='permanent'||(count===1 && kind==='offline'))throw Error('offline');
      if(count===1){
        if(kind==='invalid')return {url,status:200,redirected:false,text:async()=>'{'};
        if(kind==='denied')return {url,status:401,redirected:false};
        aborted=opt.signal;await new Promise(r=>late=r);
      }
      return original(url,opt);
    };
    c.watch('sync',500);await flush();
    if(late){
      if(kind==='changed')c.sim.session.id++;
      const timer=[...c.timers].find(x=>x[1]===(kind==='request'?8000:18000))[0];timer();await flush();
      assert.ok(aborted.aborted);timer();late();await flush();
    }
    const answers=c.out.filter(x=>x.Seq===500);assert.equal(answers.length,1,kind);const r=answers[0];
    assert.equal(r.State,({permanent:'offline',invalid:'invalid',denied:'auth',changed:'replaced'})[kind]||'item',kind);
    if(kind==='changed'||kind==='denied'){assert.equal((await c.send('sync')).State,'setup');continue;}
    if(kind==='invalid')assert.equal(count,1);
    else if(kind==='permanent')assert.equal(count,2);
    else {assert.equal(count,9);assert.equal(r.Notice,'online');assert.ok(r.Action && !r.Undo && !r.Buzz);}
    assert.deepEqual([...c.timers.keys()],[expiry]);assert.equal((await c.send('check',p.Action)).State,'stale');
    c.env.fetch=original;assert.ok((await c.send('sync')).Action);assert.equal(c.posts.length,0);
  }
});
test('already queued approval expiry cannot cancel the new trip during recovery',async()=>{
  const b=boot(!!process.env.BUNDLE);b.events.ready();const check={...forms().check,edit:'cart-v2'};
  await b.config(check);const stale=[...b.timers.keys()][0];await authorizeEdit(b);const c=await cartTrial(b);
  stale();assert.ok((await c.send('sync')).Action);assert.equal(c.posts.length,0);
});
test('lost watch delivery recovers with a fresh read and revokes even an undelivered confirmed Undo',async()=>{
  for(const kind of ['read','sent','delivered','noMove','cancel','expired']) {
    const c=await cartTrial(),p=await c.send('sync');
    let release;c.sim.ignore=kind==='noMove';
    if(kind==='read')c.sim.intercept=()=>new Promise(r=>release=r);
    if(kind==='sent'||kind==='noMove')c.sim.after=()=>new Promise(r=>release=r);
    c.watch(kind==='read'?'sync':'check',501,kind==='read'?undefined:p.Action);await flush();const posted=kind!=='read';
    if(kind==='delivered')assert.equal(c.out.at(-1).Undo,'Pears');
    if(kind==='cancel')await c.config({op:'disconnect'});
    if(kind==='expired')[...c.timers].find(x=>x[1]===MAX_ACCESS_MS)[0]();
    c.sim.intercept=null;c.trace.length=0;c.watch('sync',502,'recover');await flush();
    const now=c.out.find(x=>x.Seq===502);
    if(kind==='cancel'||kind==='expired'){assert.equal(now.State,'setup');assert.equal(c.trace.length,0);continue;}
    assert.equal(c.trace.length,8,kind);assert.ok(c.trace.every(([method])=>method==='GET'));
    assert.ok(!now.Buzz && !now.Undo && !now.Ref);
    assert.ok(now.Action && now.Action!==p.Action && now.Notice==='reconciled',kind);
    const n=c.out.length;if(release)release();await flush();assert.equal(c.out.length,n);
    assert.equal((await c.send('check',p.Action)).State,'stale');assert.equal(c.posts.length,posted?1:0);
  }
});
test('a failed recovery reports invalid once without blocking the next deliberate recovery read',async()=>{
  const c=await cartTrial(),p=await c.send('sync'),orig=c.env.fetch;
  c.env.fetch=async url=>({url,status:200,redirected:false,text:async()=>'{'});
  const bad=await c.send('sync','recover');assert.equal(bad.State,'invalid');assert.ok(!bad.Action);
  c.env.fetch=orig;c.trace.length=0;const count=c.out.length;
  c.watch('sync',bad.Seq,'recover');await flush();assert.deepEqual(c.trace,[]);assert.equal(c.out.length,count);
  const now=await c.send('sync','recover');
  assert.equal(now.Notice,'reconciled');assert.equal(c.trace.length,8);
  assert.ok(now.Action && now.Action!==p.Action && !now.Undo && !now.Buzz);assert.equal(c.posts.length,0);
});
test('watch local focus survives a long-list refresh and transient resync by issued ref',async()=>{
  const c=await cartTrial();c.sim.items=Array.from({length:22},(_,i)=>({...c.sim.items[0],id:501+i,name:'Fruit'}));
  const p=await c.send('sync'),pick=aisle(p).rows[6];c.sim.items.reverse();
  const fresh=await c.send('sync',undefined,pick.ref);assert.equal(aisle(fresh).selected.ref,pick.ref);
  const rotated=aisle(fresh).rows[1],fetch=c.env.fetch;let fail=true;
  c.env.fetch=async(...args)=>{if(fail){fail=false;throw Error('offline');}return fetch(...args);};
  const recovered=await c.send('sync',undefined,rotated.ref);assert.equal(aisle(recovered).selected.ref,rotated.ref);
  assert.equal(c.posts.length,0);
});
test('cart detours keep independent local anchors across both page edges',async()=>{
  const c=await cartTrial();
  c.sim.items=Array.from({length:22},(_,i)=>({...c.sim.items[0],id:501+i,name:'Fruit'}));
  c.sim.cart[0].items=Array.from({length:22},(_,i)=>({...c.sim.cart[0].items[0],id:601+i,name:'Bread'}));
  const list=await c.send('sync');c.trace.length=0;
  const listEdge=await c.send('next',list.Action,aisle(list).rows[7].ref);
  const localList=aisle(listEdge).rows[3].ref;
  const cart=await c.send('review',listEdge.Action,localList);
  const cartEdge=await c.send('next',cart.Action,aisle(cart).rows[7].ref);
  const localCart=aisle(cartEdge).rows[3].ref;
  const restoredList=await c.send('list',cartEdge.Action,localCart);
  assert.equal(aisle(restoredList).selected.ref,localList);
  const restoredCart=await c.send('review',restoredList.Action,localList);
  assert.equal(aisle(restoredCart).selected.ref,localCart);
  assert.equal(c.trace.length,0);assert.equal(c.posts.length,0);
  const returned=await c.send('return',restoredCart.Action,localCart);assert.equal(returned.Buzz,1);
  const stillThere=await c.send('list',returned.Action,aisle(returned).selected.ref);
  assert.equal(aisle(stillThere).selected.ref,localList);
  assert.equal(c.posts.length,1);
});
test('deadline at every request boundary never locks an unsubmitted pick or credits a late write',async()=>{
  for(let tick=1;tick<=40;tick++) {
    const b=boot(!!process.env.BUNDLE);let clock=100;b.env.now=()=>clock;b.events.ready();await authorizeEdit(b);
    const c=await cartTrial(b),card=await c.send('sync');let step=0;
    c.env.now=()=>{if(++step===tick)clock+=46000;return clock;};
    const p=await c.send('check',card.Action);
    assert.ok(p,'boundary '+tick+' settles');
    assert.equal(c.posts.length<=1,true);
    if(['timeout','unknown'].includes(p.State)){
      assert.ok(!p.Action && !p.Ref && !p.Undo && !p.Buzz,'deadline cannot extend itself');
      const read=await c.send('sync');assert.ok(read.Action && read.Action!==card.Action);
      assert.ok(!read.Ref && !read.Undo && !read.Buzz);
      continue;
    }
    assert.ok(p.Action && p.Action!==card.Action,'boundary '+tick);
    if(p.Notice){assert.equal(p.Notice,c.posts.length?'reconciled':'skipped');assert.ok(!p.Buzz && !p.Undo);}
    else assert.equal(c.posts.length,1);
  }
});
test('cart transport only exact numeric check and uncheck after edit consent',async()=>{
  const env=fake();const url=trip+'/items/85/';
  for(const [enabled,consented,returns] of [[false,true,true],[true,false,true],[true,true,false],
      [true,true,undefined],[true,true,'true'],[true,true,true]]) {
    const port=transport(env,base,enabled);await result(done=>port.open(done));
    const input={...consent(),editConsent:consented,returns};assert.ok(port.authorize(input));
    const before=env.calls.length;assert.equal(typeof port.change,'function');
    const change=(...args)=>result(done=>port.change(...args,done));
    for(const bad of [[3,71,85,'undo'],[3,71,85,'uncheck?'],[3,71,'85','check'],[3,71,-1,'check'],[3,0,85,'check'],[3.5,71,85,'check'],[3,71,Number.MAX_SAFE_INTEGER+1,'check']])
      assert.equal((await change(...bad))[0],'blocked');
    assert.equal(env.calls.length,before);
    for(const op of ['check','uncheck']) {
      const [error]=await change(3,71,85,op);
      if(!enabled||!consented||returns!==true) {assert.equal(error,'blocked');assert.equal(env.calls.length,before);continue;}
      assert.equal(error,null);const req=env.calls.at(-1);
      assert.equal(req.url,base+url+op+'?format=json');assert.equal(req.options.method,'POST');
      assert.equal(req.options.body,undefined);assert.equal(req.options.redirect,'error');
      assert.equal(req.options.credentials,'omit');assert.equal(req.options.cache,'no-store');
      assert.equal(req.options.headers['OCS-APIRequest'],'true');assert.ok(req.options.headers.Authorization);
    }
    port.close();assert.equal((await change(3,71,85,'check'))[0],'blocked');
  }
});
async function authorizeEdit(b) {
  const check={...forms().check,edit:'cart-v2'},status=await b.config(check);
  assert.match(status,/^verifiedEdit:[A-F0-9]{8}$/);
  const prompt=b.out.at(-1);assert.equal(prompt.State,'confirmCart');assert.equal(prompt.Hint,status.split(':')[1]);
  const proceed={...check,op:'proceed',label:prompt.Hint};
  assert.equal(b.watch('approve',1,prompt.Token).State,'stale');assert.equal(await b.config(proceed),'waiting');
  assert.equal(b.watch('approveEdit',2,prompt.Token).State,'stale');
  assert.equal(b.watch('approveCart',2,prompt.Token).State,'approvedCart');
  const {edit,...ro}=proceed;assert.equal(await b.config(ro),'blocked');
  assert.equal(await b.config(proceed),'allowedEdit');
  const login={...ro,op:'connect',...consent()};assert.equal(await b.config(login),'blocked');
  assert.equal(await b.config({...login,editConsent:false}),'blocked');
  assert.equal(await b.config({...login,editConsent:true}),'blocked');
  assert.equal(await b.config({...login,editConsent:true,returns:true}),'linked');
  return prompt;
}

test('Pantry compatibility: 0.39.0 shopping sign-in reads, adds, returns and undoes against the live-trip schema',async()=>{
  const data=stock('0.39.0'),pantry=data.capabilities.pantry;
  Object.assign(pantry.version,{major:0,minor:39,micro:0,array:[0,39,0]});
  pantry.features.push('shopping-item-selection');
  const b=boot(!!process.env.BUNDLE,true,undefined,env=>{env.fetch=fake(data,env.calls).fetch;});
  b.events.ready();await authorizeEdit(b);
  assertAnonymousPreflight(b.env.calls);

  // v0.39.0 ShoppingSessionService projects a separate trip log onto the same
  // checklist rows; review omits checkedBy and uses the restock preview, while
  // ShoppingSessionController adds restocks to /items and reports no stock change.
  const {sim}=await testTrip();
  const session={...sim.session,userId:sim.account};
  const [carrots]=sim.cart[0].items,checked=new Set([carrots.id]);
  const checklist=[carrots,...sim.items].map(row=>({...row,done:false,doneAt:null,doneBy:null,restock:null}));
  const remaining=()=>checklist.filter(row=>!checked.has(row.id));
  const posts=[];let seq=40;
  b.env.fetch=async (url,options)=>{
    b.env.calls.push({url,options});
    const path=url.slice(base.length,-'?format=json'.length), cart=[...checked].map(id=>checklist.find(row=>row.id===id));
    const reads={ [identity]:{id:sim.account}, [current]:session, [house+'/stores']:sim.stores,
      [house+'/categories']:sim.categories, [trip+'/items']:remaining().map(row=>({...row,restocks:[]})),
      [trip+'/review']:{stores:[{storeId:session.activeStoreId,items:cart,estimate:[],noPriceCount:cart.length,
        billedTotal:null,billedCurrency:null}],grandTotal:[],uncheckedCount:remaining().length} };
    let reply=reads[path];
    if(options.method==='POST') {
      posts.push(path);
      const [,id,kind]=path.match(/\/items\/(\d+)\/(check|uncheck)$/);
      if(kind==='check') checked.add(Number(id));else checked.delete(Number(id));
      reply={success:true,restock:null,restocked:[],restockUndone:[],restockSync:[]};
    }
    return {url,status:200,redirected:false,text:async()=>envelope(reply)};
  };
  const send=async(op,token,ref)=>{const id=++seq;b.watch(op,id,token,ref);await flush();return b.out.find(x=>x.Seq===id);};
  const initial=await send('sync');
  assert.deepEqual([initial.Title,initial.Group,initial.Store,initial.Progress],['Pears','Produce','Market','1/4 here']);
  assert.ok(initial.Action);assert.deepEqual(posts,[]);
  assert.deepEqual(b.env.calls.slice(1).map(({url,options})=>[url,options.method,!!options.headers.Authorization]),
    [identity,current,house+'/stores',house+'/categories',trip+'/items',trip+'/review',current,identity]
      .map(path=>[base+path+'?format=json','GET',true]));

  b.env.calls.length=0;
  const added=await send('check',initial.Action,aisle(initial).selected.ref);
  assert.equal(added.Buzz,1);assert.equal(added.Undo,'Pears');assert.equal(added.Progress,'2/4 here');
  const review=await send('review');assert.deepEqual(aisle(review).rows.map(row=>row.title),['Carrots','Pears']);
  const returned=await send('return',review.Action,aisle(review).selected.ref);
  assert.equal(returned.Buzz,1);assert.equal(returned.Undo,'Pears');assert.equal(returned.Progress,'Cart 1/1');
  const undone=await send('undo',returned.Action);
  assert.equal(undone.Title,'Pears');assert.equal(undone.Progress,'0/4 here');assert.ok(!undone.Undo);
  assert.equal((await send('review')).State,'empty');
  assert.deepEqual(b.env.calls.map(({url,options})=>[options.method,url]),
    ['85/check','61/uncheck','85/uncheck'].map(route=>['POST',base+trip+'/items/'+route+'?format=json']));
  assert.deepEqual(posts,['85/check','61/uncheck','85/uncheck'].map(path=>trip+'/items/'+path));
});

test('edit approval entirely separate from read only',async()=>{
  const b=boot(!!process.env.BUNDLE);b.events.ready();
  const {check,join}=forms();await b.config(check);const token=b.out.at(-1).Token;
  assert.equal(b.watch('approveCart',1,token).State,'stale');
  const next=forms();await stage(b.config,(op,k)=>b.watch(op,2,k),b.out,next.check,next.join);
  assert.equal(await b.config({...next.join,editConsent:true}),'blocked');
  assert.equal((await authorizeEdit(b)).State,'confirmCart');
  assert.ok(b.env.calls.every(x=>x.options.method==='GET' && !x.options.headers.Authorization));
});
async function cartTrial(b) {
  if(!b) {b=boot(!!process.env.BUNDLE);b.events.ready();await authorizeEdit(b);}
  const {sim,env}=await testTrip();sim.session.userId=sim.account;
  const trace=[],posts=[];let seq=40;
  b.env.fetch=async (url,opt)=>{
    const path=url.slice(base.length,-'?format=json'.length);trace.push([opt.method,path]);
    if(opt.method==='GET') return env.fetch(url,opt);
    posts.push({url,opt});if(sim.before) await sim.before();
    const [,id,kind]=path.match(/items\/(\d+)\/(check|uncheck)$/);
    const adding=kind==='check', cart=sim.cart[0].items, src=adding?sim.items:cart;
    const at=src.findIndex(i=>i.id===Number(id));
    if(at<0) throw Error('missing');
    if(!sim.ignore) {
      const [item]=src.splice(at,1);
      if(adding) {delete item.restocks;item.restock={preview:true};cart.push(item);}
      else {delete item.restock;item.restocks=[];sim.items.unshift(item);}
    }
    if(sim.after)await sim.after();
    return {url,status:200,redirected:false,text:async()=>envelope({success:true,restocks:[]}),...sim.response};
  };
  const send=async(op,token,ref)=>{const id=++seq;b.watch(op,id,token,ref);await flush();return b.out.find(x=>x.Seq===id);};
  return {...b,send,sim,trace,posts};
}
require('./remember.cjs')({boot,settings,cartTrial,base,transport,forms,consent,flush,proof,identity,caps,stock,envelope});

test('ordinary check retries only the same transient HTTP attempt before one receipt',async()=>{
  for(const fails of [0,1,2]){
    const c=await cartTrial();let clock=Date.now();c.env.now=()=>clock;
    const page=await c.send('sync'),ref=aisle(page).selected.ref;c.trace.length=0;
    const fetch=c.env.fetch;let calls=0;
    c.env.fetch=async (url,opt)=>{
      if(opt.method!=='POST')return fetch(url,opt);
      c.sim.ignore=++calls<=fails;
      const response=await fetch(url,opt);
      return c.sim.ignore ? {...response,status:fails===1?408:calls===1?503:504} : response;
    };
    const seq=page.Seq+1;
    c.watch('check',seq,page.Action,ref);await flush();
    for(let i=0;i<fails;i++){
      assert.equal(c.posts.length,i+1);assert.deepEqual(c.trace.map(x=>x[0]),Array(i+1).fill('POST'));
      assert.ok(!c.out.some(x=>x.Seq===seq),'no intermediate page or receipt');
      const delay=[300,900][i],timer=[...c.timers].find(([,ms])=>ms===delay);
      assert.ok(timer,'scheduled bounded retry');c.timers.delete(timer[0]);clock+=delay;timer[0]();await flush();
      timer[0]();await flush();
      assert.equal(c.posts.length,i+2,'retired callback cannot start another attempt');
    }
    assert.equal(c.posts.length,1+fails);assert.equal(new Set(c.posts.map(x=>x.url)).size,1);
    assert.deepEqual(c.trace.map(x=>x[0]),Array(1+fails).fill('POST'));
    const receipts=c.out.filter(x=>x.Seq===seq);
    assert.equal(receipts.length,1);assert.equal(receipts[0].Buzz,1);assert.equal(receipts[0].Ref,ref);
  }
});

test('only a current recovery, cancellation, expiry or saved account replacement retires check backoff',async()=>{
  for(const stop of ['recover','cancel','expired','replaced']){
    let raw=JSON.stringify({v:2,base,login:'route',pass:'password',uid:'demo',shopping:true}),clock=1000;
    const b=boot(!!process.env.BUNDLE,true,undefined,env=>{
      env.now=()=>clock;env.localStorage={getItem:k=>k==='pantry.saved.v1'?raw:null};
    });b.events.ready();
    const c=await cartTrial(b),fetch=c.env.fetch;
    c.env.fetch=async (url,opt)=>{
      if(url===base+caps+'?format=json')return {url,status:200,redirected:false,text:async()=>envelope(stock())};
      c.sim.ignore=true;
      const r=await fetch(url,opt);return opt.method==='POST'?{...r,status:503}:r;
    };
    const page=await c.send('launch'),ref=aisle(page).selected.ref,seq=page.Seq+1;
    c.trace.length=0;c.watch('check',seq,page.Action,ref);await flush();
    const stale=c.out.length;
    c.watch('sync',seq-1,'recover',ref);await flush();
    assert.equal(c.out.length,stale,'old recovery must not take over a newer pick');
    const [tick]=[...c.timers].find(([,delay])=>delay===300);
    if(stop==='recover')c.watch('sync',seq+1,'recover',ref);
    if(stop==='cancel')c.watch('disconnect',seq+1);
    if(stop==='expired')clock+=14400000;
    if(stop==='replaced')raw=null;
    c.timers.delete(tick);clock+=300;tick();await flush();
    assert.equal(c.posts.length,1);
    assert.deepEqual(c.trace.map(x=>x[0]),['POST',...Array(stop==='recover'?8:0).fill('GET')]);
    assert.ok(!c.out.some(x=>x.Seq>=seq&&(x.Buzz||x.Undo||x.State==='retryOffer')));
    const terminal=c.out.filter(x=>x.Seq===seq);
    assert.deepEqual(terminal.map(x=>x.State),['expired','replaced'].includes(stop)?[stop]:[]);
  }
});

test('HTTP refusals, denial and transient failures of non-check writes never arm backoff',async()=>{
  for(const [op,status] of [['check',401],['check',403],['check',409],['check',429],['undo',503],['return',503],['returnYes',503],['switchNext',503]]){
    let c=await cartTrial(),page;
    if(op==='undo'){
      const start=await c.send('sync');page=await c.send('check',start.Action);
    }else if(op==='return'||op==='returnYes'){
      if(op==='returnYes')c.sim.session.memberIds.push('peer');
      const current=await c.send('sync');
      if(op==='returnYes')await c.send('allowShared',current.Action);
      page=await c.send('review');
      if(op==='returnYes')page=await c.send('returnPick',page.Action,aisle(page).selected.ref);
    }else if(op==='switchNext'){
      c=switches(await routeTrial(c));c.sim.items=[];c.sim.extra=1;
      c.sim.session.stores=c.sim.session.stores.slice(0,2);
      page=await c.send('sync');assert.equal(page.Route,'direct');
    }else page=await c.send('sync');
    c.trace.length=0;const fetch=c.env.fetch;
    c.env.fetch=async (url,opt)=>{
      if(opt.method!=='POST')return fetch(url,opt);
      c.sim.ignore=true;
      const response=await fetch(url,opt);
      return {...response,status,text:async()=>JSON.stringify({ocs:{meta:{status:'failure',statuscode:status}}})};
    };
    const ref=op==='returnYes'?page.Ref:op==='check'||op==='return'?aisle(page).selected.ref:undefined;
    const result=await c.send(op,page.Action,ref);
    assert.ok(result && !result.Buzz && result.State!=='retryOffer',op+' '+status);
    assert.equal(c.trace.filter(([method])=>method==='POST').length,1);
    assert.ok(![...c.timers.values()].some(n=>n===300||n===900));
    if(status===401||status===403)assert.equal(result.State,'auth');
    if(status===409)assert.equal(result.Notice,'rejected');
  }
});

test('ordinary check reserves time for one reconciliation and never credits a retired attempt',async()=>{
  for(const mode of ['tight','late','rejected','readFailed']){
    let clock=1000;const b=boot(!!process.env.BUNDLE);b.env.now=()=>clock;b.events.ready();await authorizeEdit(b);
    const c=await cartTrial(b),page=await c.send('sync'),ref=aisle(page).selected.ref,seq=page.Seq+1;
    const fetch=c.env.fetch;let tries=0,release;
    c.trace.length=0;c.env.fetch=async (url,opt)=>{
      if(opt.method!=='POST')return fetch(url,opt);
      const n=++tries;c.sim.ignore=n===1&&mode!=='rejected'||n>1;
      if(n===2 && mode==='rejected'){
        await assert.rejects(fetch(url,opt),/missing/);
        return {url,redirected:false,status:409,text:async()=>JSON.stringify({ocs:{meta:{status:'failure',statuscode:409}}})};
      }
      const r=await fetch(url,opt);
      if(mode==='tight'||mode==='readFailed')clock+=7200;
      if(mode==='readFailed')c.sim.status=503;
      if(n===1)return {...r,status:502};
      return new Promise(resolve=>{release=()=>resolve(r);});
    };
    c.watch('check',seq,page.Action,ref);await flush();
    const runTimer=async(ms)=>{
      const [fn]=[...c.timers].find(([,delay])=>delay===ms);c.timers.delete(fn);fn();await flush();
    };
    if(mode==='late'||mode==='rejected'){
      clock+=300;await runTimer(300);
      if(mode==='late'){
        assert.ok(release);clock=9000;await runTimer(8000);
        release();await flush();
      }
    } else assert.ok(![...c.timers.values()].some(ms=>ms===300));
    const retries=mode==='late'||mode==='rejected';
    assert.deepEqual(c.trace.map(x=>x[0]),[...Array(retries?2:1).fill('POST'),...Array(mode==='readFailed'?1:8).fill('GET')]);
    const replies=c.out.filter(x=>x.Seq===seq);
    assert.equal(replies.length,2,mode);assert.equal(replies[0].State,'checkingCart');
    const terminal=replies[1];assert.ok(!terminal.Buzz && !terminal.Undo);
    if(mode==='readFailed'){
      assert.equal(terminal.State,'unknown');c.sim.status=200;
      c.watch('sync',seq+1);await flush();
      const read=c.out.find(x=>x.Seq===seq+1);
      assert.equal(read.Notice,'reconciled');assert.equal(read.State,'item');
      assert.ok(!read.Ref && !read.Buzz && !read.Undo);assert.equal(c.posts.length,1);
    }
    else if(mode==='rejected')assert.equal(terminal.Notice,'inCart');
    else assert.equal(terminal.State,'retryOffer');
    assert.ok(clock-1000<27000);
  }
});

test('exhausted HTTP retries reconcile once and offer one fresh authorized manual check',async t=>{
  const replay=replayAisle(t);
  for(const outcome of ['manual','already','changed','peer','back','shared','manualFail','noPermission',
                        'roster','newTrip','newStore','latePreflight','manualBudget']){
    const manualLost=outcome==='manualFail'||outcome==='manualBudget';
    const c=outcome==='newStore'?await routeTrial():await cartTrial();let clock=Date.now();c.env.now=()=>clock;
    if(outcome==='shared')c.sim.session.memberIds.push('peer');
    const synced=await c.send('sync'),page=outcome==='shared'?await c.send('allowShared',synced.Action):synced;
    const ref=aisle(page).selected.ref;c.trace.length=0;
    const fetch=c.env.fetch;let tries=0;
    c.env.fetch=async (url,opt)=>{
      if(opt.method!=='POST')return fetch(url,opt);
      const n=++tries;c.sim.ignore=n<3 || n===3 && outcome!=='already' || manualLost;
      const response=await fetch(url,opt);
      if(n===4 && outcome==='manualBudget')clock+=7500;
      return n<=3 || manualLost ? {...response,status:503} : response;
    };
    const seq=page.Seq+1;
    c.watch('check',seq,page.Action,ref);await flush();
    for(const delay of [300,900]){
      const timer=[...c.timers].find(([,ms])=>ms===delay);
      assert.ok(timer);c.timers.delete(timer[0]);clock+=delay;timer[0]();await flush();
    }
    assert.deepEqual(c.trace.map(x=>x[0]),['POST','POST','POST',...Array(8).fill('GET')]);
    const replies=c.out.filter(x=>x.Seq===seq);
    assert.equal(replies.length,2);assert.equal(replies[0].State,'checkingCart');
    assert.deepEqual(Object.keys(replies[0]).sort(),['Seq','State']);
    const reply=replies[1];assert.ok(!reply.Buzz && !reply.Undo);
    if(outcome==='already'){assert.equal(reply.Notice,'inCart');continue;}
    assert.equal(reply.State,'retryOffer');assert.equal(reply.Ref,ref);assert.notEqual(reply.Action,page.Action);
    const keys=['Action','Hint','Progress','Qty','Ref','Seq','State','Store','Title','Token'];
    if(outcome==='shared'){keys.push('Shared');assert.equal(reply.Shared,'yes');}
    assert.deepEqual(Object.keys(reply).sort(),keys.sort(),'native retry card requires exact fields');
    c.trace.length=0;
    for(const invalid of [{Token:undefined},{Ref:0},{Token:'bad'},{Extra:1}])
      c.events.appmessage({payload:{Op:'retryCheck',Seq:seq+1,Token:reply.Action,Ref:ref,...invalid}});
    assert.ok(!c.out.some(x=>x.Seq===seq+1),'malformed request is refused at the bridge');
    c.watch('retryCheck',seq-1,reply.Action,ref);
    c.watch('sync',seq-1);
    c.watch('sync',seq-1,'recover',ref);
    c.watch('check',seq-1,page.Action,ref);
    await flush();assert.deepEqual(c.trace,[],'out-of-order commands cannot spend the offer');
    if(outcome==='changed')c.sim.items[0].quantity='new pack';
    if(outcome==='noPermission')c.sim.status=403;
    if(outcome==='roster')c.sim.session.memberIds.push('peer');
    if(outcome==='newTrip')c.sim.session.id++;
    if(outcome==='newStore')c.move(19);
    if(outcome==='latePreflight')c.sim.intercept=(path)=>{if(path===current)clock+=9000;};
    let lateRead;
    if(outcome==='manualBudget')c.sim.intercept=()=>{
      if(c.trace.length===8)clock+=8500;
      if(c.trace.length===10)return new Promise(resolve=>lateRead=resolve);
    };
    if(outcome==='peer'){
      const peer=c.sim.items.splice(1,1)[0];delete peer.restocks;peer.restock={preview:true};
      c.sim.cart[0].items.push(peer);
    }
    c.watch(outcome==='back'?'sync':'retryCheck',seq+1,outcome==='back'?undefined:reply.Action,outcome==='back'?undefined:ref);
    await flush();
    if(outcome==='manualBudget'){
      assert.ok(lateRead);
      const elapsed=16000,remaining=27000-elapsed;
      const [expire]=[...c.timers].find(([,delay])=>delay===remaining);
      clock+=remaining;c.timers.delete(expire);expire();await flush();
      lateRead();await flush();
    }
    const native=c.out.filter(x=>x.Seq===seq+1),result=native.at(-1);assert.ok(result);
    const accepts=['manual','peer','shared'].includes(outcome), writes=accepts||manualLost;
    const initialReads=outcome==='noPermission'?1:['latePreflight','newTrip'].includes(outcome)?2:8;
    assert.deepEqual(c.trace.map(x=>x[0]),[...Array(initialReads).fill('GET'),...(writes?['POST']:[]),
      ...Array(outcome==='manualFail'?8:outcome==='manualBudget'?1:0).fill('GET')],outcome);
    assert.equal(native.length,manualLost?2:1);
    if(manualLost){assert.equal(native[0].State,'checkingCart');assert.ok(!result.Undo&&!result.Ref);}
    if(outcome==='manualFail'){
      assert.equal(result.Notice,'reconciled');
    }
    if(outcome==='noPermission')assert.equal(result.State,'auth');
    if(outcome==='manualBudget')assert.equal(result.State,'unknown');
    if(outcome==='roster')assert.equal(result.Notice,'membersChanged');
    if(outcome==='newTrip')assert.equal(result.State,'replaced');
    if(outcome==='newStore')assert.equal(result.Notice,'storeChanged');
    if(outcome==='latePreflight')assert.equal(result.State,'timeout');
    assert.equal(result.Buzz,accepts?1:undefined);
    if(accepts)assert.equal(result.Notice,'retry:'+(outcome==='peer'?'2/4 here':reply.Progress));
    if(outcome==='peer'||outcome==='shared')
      replay(['--bridge-retry',outcome],outcome==='shared'?[synced,page,...replies,result]:[page,...replies,result]);
    c.watch('retryCheck',seq+2,reply.Action,ref);await flush();
    assert.equal(c.posts.length,writes?4:3);
  }
});

test('settled add and manual retry ignore old recovery without spending the new Undo',async()=>{
  for(const manual of [true,false]){
    const b=boot(!!process.env.BUNDLE);let clock=1000;b.env.now=()=>clock;b.events.ready();await authorizeEdit(b);
    const c=await cartTrial(b),page=await c.send('sync'),ref=aisle(page).selected.ref;
    const fetch=c.env.fetch;
    if(manual)c.env.fetch=async (url,opt)=>{
      if(opt.method!=='POST' || c.posts.length>=3)return fetch(url,opt);
      c.sim.ignore=true;
      const result=await fetch(url,opt);c.sim.ignore=false;
      return {...result,status:503};
    };
    async function issue(op,seq,token,pick){
      c.watch(op,seq,token,pick);await flush();return c.out.findLast(x=>x.Seq===seq);
    }
    let seq=page.Seq+1;
    let receipt=await issue('check',seq,page.Action,ref);
    if(manual){
      for(const delay of [300,900]){
        const [tick]=[...c.timers].find(([,ms])=>ms===delay);
        c.timers.delete(tick);clock+=delay;tick();await flush();
      }
      const offer=c.out.findLast(x=>x.Seq===seq);assert.equal(offer.State,'retryOffer');
      receipt=await issue('retryCheck',++seq,offer.Action,ref);
    }
    assert.equal(receipt.Undo,'Pears');assert.equal(receipt.Buzz,1);
    const current=aisle(receipt).selected.ref;
    c.events.appmessage({payload:{Op:'article',Seq:30000,Ref:current,DetailPage:0}});
    assert.equal(c.out.at(-1).State,'article','detail paging has an independent Seq');
    c.trace.length=0;let messages=c.out.length;
    for(const old of [seq-1,seq])await issue('sync',old,'recover',current);
    assert.deepEqual(c.trace,[],'old recovery must make no HTTP requests');
    assert.equal(c.out.length,messages,'old recovery must not send a message');
    const undone=await issue('undo',++seq,receipt.Action);
    assert.deepEqual(c.trace,[['POST',trip+'/items/85/uncheck']]);
    assert.equal(undone.Title,'Pears');assert.ok(undone.Action && !undone.Undo && !undone.Buzz);

    c.trace.length=0;const fresh=await issue('sync',++seq,'recover');
    assert.equal(fresh.Notice,'reconciled');assert.notEqual(fresh.Action,undone.Action);
    assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));
    messages=c.out.length;c.trace.length=0;
    await issue('sync',seq,'recover');
    assert.deepEqual(c.trace,[]);assert.equal(c.out.length,messages);

    const launch=await issue('launch',1);
    assert.ok(launch.Action && launch.Action!==fresh.Action,'new watch launch may restart the sequence');
    const reopened=await issue('check',2,launch.Action,aisle(launch).selected.ref);
    assert.equal(reopened.Buzz,1);
    c.trace.length=0;const afterLaunch=await issue('sync',3,'recover');
    assert.equal(afterLaunch.Notice,'reconciled');assert.ok(!afterLaunch.Undo && !afterLaunch.Buzz);
    assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));
  }
});

test('lower watch launch ignores earlier recovery during backoff and after a receipt',async()=>{
  for(const backoff of [false,true]){
    let clock=1000;const b=boot(!!process.env.BUNDLE);b.env.now=()=>clock;b.events.ready();await authorizeEdit(b);
    const c=await cartTrial(b),fetch=c.env.fetch;
    async function send(payload){
      const start=c.out.length;c.events.appmessage({payload});await flush();return c.out.slice(start);
    }
    async function one(payload){const pages=await send(payload);assert.equal(pages.length,1);return pages[0];}
    const old=await one({Op:'launch',Seq:99}),ref=aisle(old).selected.ref;
    const first=await one({Op:'check',Seq:100,Token:old.Action,Ref:ref});assert.equal(first.Undo,'Pears');
    const current=await one({Op:'launch',Seq:1}),next=aisle(current).selected.ref;
    if(backoff)c.env.fetch=async (url,opt)=>{
      if(opt.method!=='POST' || c.posts.length!==1)return fetch(url,opt);
      c.sim.ignore=true;const r=await fetch(url,opt);c.sim.ignore=false;return {...r,status:503};
    };
    let [receipt]=await send({Op:'check',Seq:2,Token:current.Action,Ref:next});
    c.trace.length=0;const mark=c.out.length;
    for(const marker of [{Launch:old.Launch,Ref:ref},{Launch:old.Launch},{},{Launch:0},{Launch:2147483648},
                         {Launch:String(current.Launch)},{Launch:1.5},{Launch:current.Launch,DetailPage:0},
                         {Launch:current.Launch,Ref:''}])
      await send({Op:'sync',Seq:101,Token:'recover',...marker});
    assert.deepEqual(c.trace,[],'old/missing/malformed launch must not cause HTTP');assert.equal(c.out.length,mark);
    assert.ok(Number.isInteger(old.Launch)&&old.Launch>0&&old.Launch<=2147483647);
    assert.ok(Number.isInteger(current.Launch)&&current.Launch>0&&current.Launch<=2147483647);
    assert.notEqual(current.Launch,old.Launch);
    if(backoff){
      const [tick]=[...c.timers].find(([,delay])=>delay===300);c.timers.delete(tick);clock+=300;tick();await flush();
      receipt=c.out.findLast(x=>x.Seq===2);assert.deepEqual(c.trace,[['POST',trip+'/items/23/check']]);
    }
    assert.equal(receipt.Buzz,1);assert.equal(receipt.Ref,next);assert.ok(receipt.Undo);
    const undo=await one({Op:'undo',Seq:3,Token:receipt.Action});assert.equal(undo.Title,receipt.Undo);assert.ok(!undo.Buzz);
    c.trace.length=0;
    const recovered=await one({Op:'sync',Seq:4,Token:'recover',Launch:current.Launch});
    assert.equal(recovered.Launch,current.Launch);assert.equal(recovered.Notice,'reconciled');
    assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));
  }
});

test('unexpected sync tokens cannot rotate a new launch action or spend Undo',async()=>{
  const c=await cartTrial();
  async function send(payload){
    const n=c.out.length;c.events.appmessage({payload});await flush();return c.out.slice(n);
  }
  const [old]=await send({Op:'launch',Seq:99});
  const [page]=await send({Op:'launch',Seq:1});assert.notEqual(page.Launch,old.Launch);
  const [receipt]=await send({Op:'check',Seq:2,Token:page.Action,Ref:aisle(page).selected.ref});
  assert.equal(receipt.Undo,'Pears');assert.equal(receipt.Buzz,1);
  c.trace.length=0;const n=c.out.length;
  await send({Op:'sync',Seq:101,Token:'recover '});
  assert.deepEqual(c.trace,[],'malformed recovery must not reach refresh');assert.equal(c.out.length,n);
  for(const Token of [null,0,'',receipt.Action]){
    assert.deepEqual(await send({Op:'sync',Seq:101,Token}),[]);assert.deepEqual(c.trace,[]);
  }
  const [undo]=await send({Op:'undo',Seq:3,Token:receipt.Action});
  assert.equal(undo.Title,'Pears');assert.deepEqual(c.trace,[['POST',trip+'/items/85/uncheck']]);
  const {ref,title}=aisle(undo).rows[1];c.trace.length=0;
  const [anchored]=await send({Op:'sync',Seq:4,Ref:ref});
  assert.equal(anchored.Title,title);assert.equal(anchored.Launch,page.Launch);
  assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));
  c.trace.length=0;
  const [ordinary]=await send({Op:'sync',Seq:5});assert.equal(ordinary.Launch,page.Launch);
  assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));
});

test('completed trips and setup carry launch correlation without granting an action',async()=>{
  const c=await cartTrial();c.sim.items=[];
  const first=await c.send('launch');assert.equal(first.State,'done');assert.ok(first.Launch>0 && !first.Rows && !first.Action);
  c.trace.length=0;const same=await c.send('sync','recover');
  assert.equal(same.State,'done');assert.equal(same.Launch,first.Launch);assert.ok(!same.Action);
  assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));
  const b=boot(!!process.env.BUNDLE);b.events.ready();
  const n=b.out.length;b.events.appmessage({payload:{Op:'sync',Seq:99,Token:'recover',Launch:first.Launch}});
  await flush();assert.equal(b.out.length,n);assert.deepEqual(b.env.calls,[]);
  const noLogin=b.watch('launch',1);assert.equal(noLogin.State,'noLogin');assert.ok(noLogin.Launch>0 && !noLogin.Action);
  const setup=b.watch('sync',2);assert.equal(setup.State,'setup');assert.equal(setup.Launch,noLogin.Launch);
  assert.ok(!setup.Action && !setup.Token);assert.deepEqual(b.env.calls,[]);
  const {check}=forms();assert.match(await b.config(check),/^verified:/);
  const ask=b.out.at(-1),mark=b.out.length,calls=b.env.calls.length;
  for(const marker of [{Launch:setup.Launch},{}])b.events.appmessage({payload:{Op:'sync',Seq:3,Token:'recover',...marker}});
  await flush();assert.equal(b.out.length,mark);assert.equal(b.env.calls.length,calls);
  assert.equal(b.watch('approve',4,ask.Token).State,'approved');
});

test('article pages recover complete UTF-8 snapshot fields without interfering with a write',async()=>{
  const c=await cartTrial(), row=c.sim.items[0];
  row.name='Crème fraîche '.repeat(11)+'Isigny';
  row.quantity='Pack de 250 g – '.repeat(7)+'sept pots';
  row.description='Étiquette 🍋 et crème. '.repeat(40)+'Dernier mot';
  row.notes='À garder au frais';
  const noNotes=c.sim.cart[0].items[0];noNotes.description=null;delete noNotes.notes;
  const current=await c.send('sync'), ref=aisle(current).selected.ref;c.trace.length=0;
  let seq=900, whole='';
  function detail(page,Ref=ref,extra={}){
    c.events.appmessage({payload:{Op:'article',Seq:++seq,Ref,DetailPage:page,...extra}});
    return c.out.find(message=>message.Seq===seq);
  }
  for(let i=0;i<20;i++){
    const response=detail(i);
    assert.ok(response,'snapshot lookup replied');
    assert.equal(response.State,'article');assert.equal(response.Ref,ref);assert.equal(response.DetailPage,i);
    assert.ok(Buffer.byteLength(response.Article)<=361 && !/[\uD800-\uDFFF]/u.test(response.Article));
    assert.deepEqual(Object.keys(response).sort(),['Article','DetailPage','Ref','Seq','State']);
    function bytes(msg){return 1+Object.values(msg).reduce((n,value)=>n+7+(typeof value==='number'?4:Buffer.byteLength(value)+1),0);}
    assert.ok(bytes(response)<=2048 && bytes({Op:'article',Seq:seq,Ref:ref,DetailPage:i})<=192);
    whole+=response.Article.slice(1);
    if(response.Article[0]==='=')break;
    assert.equal(response.Article[0],'+');
  }
  assert.ok(whole.startsWith(row.name+'\n'+row.quantity+'\n'));
  assert.ok(whole.includes(row.description) && whole.endsWith(row.notes));
  assert.ok(whole.includes('Store: Market') && whole.includes('Category: Produce'));
  assert.equal(detail(0,'wrong:00000000').Article,'');
  assert.equal(detail(0,ref,{Token:current.Action}),undefined);
  assert.equal(c.trace.length,0);
  let release;c.sim.before=()=>new Promise(resolve=>{release=resolve;});
  const posting=current.Seq+1;await c.send('check',current.Action,ref);
  try { assert.equal(detail(0),undefined);assert.equal(c.trace.length,1); }
  finally { release(); }
  await flush();const receipt=c.out.find(message=>message.Seq===posting);
  assert.equal(receipt.Buzz,1);assert.equal(c.posts.length,1);
  assert.equal(detail(0).Article,'');
  const cart=await c.send('review');
  const uncheckedNotes=detail(0,aisle(cart).rows.find(r=>r.title===noNotes.name).ref);
  assert.equal(uncheckedNotes.State,'article');assert.ok(uncheckedNotes.Article.includes('No description or notes'));
});

async function routeTrial(c) {
  if(!c)c=await cartTrial();
  const {sim}=c;
  sim.session.stores=[{storeId:5},{storeId:19},{storeId:9}];
  sim.stores.push({id:9,name:'North Market'});
  const first=sim.items, next=first.map(item=>({...item,storeIds:[19]}));
  first.forEach(item=>item.storeIds=[5]);
  sim.cart[0].items[0].storeIds=[5];
  const cart=[sim.cart[0],{storeId:19,items:[]},{storeId:9,items:[]}];
  const items={5:first,19:next,9:[]};
  const move=id=>{
    sim.session.activeStoreId=id;sim.items=items[id];
    // The existing fixture mutates cart[0]; the editor reads all buckets.
    sim.cart=[cart.find(b=>b.storeId===id),...cart.filter(b=>b.storeId!==id)];
    sim.extra=1;
  };
  move(5);return {...c,move,items,cart};
}
function switches(c) {
  const fetch=c.env.fetch;
  c.advances=[];
  c.env.fetch=async (url,opt)=>{
    if(opt.method!=='POST' || !url.endsWith('/advance?format=json'))return fetch(url,opt);
    const body=JSON.parse(opt.body);c.advances.push({url,opt,body});
    c.trace.push(['POST',trip+'/advance']);
    const fault=c.advanceFault;
    if(fault==='denied')return {url,status:403,redirected:false};
    if(fault==='redirect')return {url:'https://else.invalid/',status:200,redirected:true};
    if(fault==='refused')return {url,status:409,redirected:false,
      text:async()=>JSON.stringify({ocs:{meta:{status:'failure',statuscode:409},data:null}})};
    if(fault!=='unmoved')c.move(body.storeId);
    if(c.holdAdvance)await c.holdAdvance();
    if(fault==='lost'||fault==='unmoved')throw Error('dropped');
    const result={...c.sim.session};
    if(fault==='wrongStore')result.activeStoreId=5;
    if(fault==='wrongTrip')result.id++;
    if(fault==='shared')result.memberIds=['demo','other'];
    if(fault==='successFlag')return {url,status:200,redirected:false,text:async()=>envelope({success:true})};
    if(fault==='bounce')c.move(5);
    if(fault==='readFailed')c.sim.status=503;
    return {url,status:200,redirected:false,text:async()=>envelope(result)};
  };
  return c;
}
test('watch route picker selects any named planned store including an earlier stop with one advance',async()=>{
  const c=switches(await routeTrial());let page=await c.send('sync');c.trace.length=0;
  let picker=await c.send('stores',page.Action);
  assert.equal(picker.State,'stores');assert.equal(picker.Title,'Store #19');assert.equal(picker.Store,'Market');
  assert.equal(picker.Progress,'2/3');assert.equal(picker.Route,'choose');assert.match(picker.Ref,/^[a-f0-9]{32}$/);
  picker=await c.send('storeNext',picker.Action,picker.Ref);assert.equal(picker.Title,'North Market');
  page=await c.send('switchStore',picker.Action,picker.Ref);
  assert.equal(page.Notice,'switched');assert.equal(page.State,'clear');assert.equal(page.Store,'North Market');
  assert.equal(page.Progress,'0/0 here');assert.ok(page.Action && !page.Undo && !page.Buzz && !page.Ref);
  const first=c.advances[0];assert.equal(first.url,base+trip+'/advance?format=json');
  assert.equal(first.opt.headers['Content-Type'],'application/json');assert.equal(first.opt.body,'{"storeId":9}');
  assert.deepEqual(c.trace.map(x=>x[0]),['POST',...Array(8).fill('GET')]);
  picker=await c.send('stores',page.Action);assert.equal(picker.Title,'Market');
  page=await c.send('switchStore',picker.Action,picker.Ref);
  assert.equal(page.Notice,'switched');assert.equal(page.Title,'Pears');assert.equal(page.Store,'Market');
  assert.deepEqual(c.advances.map(a=>a.body),[{storeId:9},{storeId:5}]);
  assert.equal(c.posts.length,0);
});
test('store picker cancellation, current selection, invalid refs and stale tokens never POST',async()=>{
  const c=switches(await routeTrial()),page=await c.send('sync');c.trace.length=0;
  const next=await c.send('stores',page.Action),active=await c.send('storePrev',next.Action,next.Ref);
  assert.equal(active.Title,'Market');assert.equal(active.Route,'current');assert.equal(active.Progress,'1/3');
  for(const [a,ref] of [[next.Action,next.Ref],[active.Action,next.Ref],[active.Action,undefined]])
    assert.equal((await c.send('switchStore',a,ref)).State,'stale');
  assert.equal((await c.send('check',active.Action,aisle(page).selected.ref)).State,'stale');
  const noop=await c.send('switchStore',active.Action,active.Ref);assert.equal(noop.State,'stores');assert.equal(noop.Route,'current');
  const back=await c.send('storeBack',noop.Action,noop.Ref);assert.equal(back.State,'item');assert.equal(back.Store,'Market');
  assert.equal((await c.send('switchStore',noop.Action,noop.Ref)).State,'stale');assert.deepEqual(c.trace,[]);
  const fixed=await cartTrial(),p=await fixed.send('sync');
  assert.equal((await fixed.send('stores',p.Action)).State,'stale');assert.equal(fixed.posts.length,0);
});
test('store advance reconciles exactly once on an untrusted or ambiguous outcome, never replaying',async()=>{
  for(const [fault,result] of Object.entries({lost:'switchUncertain',unmoved:'switchUncertain',wrongStore:'switchUncertain',
    successFlag:'switchUncertain',bounce:'switchUncertain',refused:'switchRejected',denied:'auth',redirect:'blocked',
    wrongTrip:'replaced',shared:'switchUncertain',readFailed:'unknown'})) {
    const c=switches(await routeTrial()),page=await c.send('sync'),picker=await c.send('stores',page.Action);
    c.advanceFault=fault;c.trace.length=0;
    const r=await c.send('switchStore',picker.Action,picker.Ref);
    assert.equal(r.Notice||r.State,result,fault);assert.equal(c.advances.length,1);
    assert.ok(!r.Undo && !r.Buzz && !r.Ref);
    if(r.Notice) {
      assert.equal(r.Store,['unmoved','bounce','refused'].includes(fault)?'Market':'Store #19');
      assert.ok(r.Action && r.Action!==page.Action);assert.notEqual(aisle(r).selected.ref,aisle(page).selected.ref);
    }else assert.ok(!r.Action && !r.Rows);
    const gets=r.Notice?8:fault==='readFailed'?1:0;
    assert.deepEqual(c.trace.map(x=>x[0]),['POST',...Array(gets).fill('GET')]);
    assert.notEqual((await c.send('switchStore',picker.Action,picker.Ref)).Notice,'switched');assert.equal(c.advances.length,1);
  }
});
function replayAisle(t) {
  const {execFileSync}=require('node:child_process'),path=require('node:path');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'pantry-switch-replay-')),bin=path.join(dir,'aisle');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  execFileSync('cc',['-std=c11','-Itests','tests/aisle.c','-o',bin]);
  const keys=require('../package.json').pebble.messageKeys;
  return (args,pages)=>execFileSync(bin,args,{input:Buffer.from(pages.map(page=>
    keys.map(key=>page[key]===undefined?'\0':(typeof page[key]==='number'?'n':'s')+page[key]+'\0').join('')).join(''))});
}
test('drop only the final validated switch page: watch identifies store recovery from real PKJS notices',async t=>{
  const replay=replayAisle(t);
  for(const [moved,tag] of [[false,'reconciled'],[true,'storeChanged']])await t.test(tag,async()=>{
    const c=switches(await routeTrial()),page=await c.send('sync'),picker=await c.send('stores',page.Action);
    const lost=await c.send('switchStore',picker.Action,picker.Ref);
    assert.equal(lost.Notice,'switched');assert.equal(lost.Store,'Store #19');assert.equal(c.sim.session.activeStoreId,19);
    if(moved)c.move(9);
    c.trace.length=0;const recovered=await c.send('sync','recover',aisle(page).selected.ref);
    assert.equal(recovered.Notice,tag);assert.equal(recovered.Store,moved?'North Market':'Store #19');
    assert.ok(!recovered.Buzz && !recovered.Undo && !recovered.Ref && recovered.Action!==lost.Action);
    assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));assert.equal(c.advances.length,1);
    assert.equal((await c.send('switchStore',picker.Action,picker.Ref)).State,'stale');assert.equal(c.advances.length,1);
    replay(['--bridge-store-recovery','lost'],[page,picker,recovered]);
  });
});
test('invalid new items after an acknowledged advance leave switch uncertainty until a good GET-only recovery',async t=>{
  const replay=replayAisle(t);
  for(const kind of ['schema','json'])await t.test(kind,async()=>{
    const c=switches(await routeTrial()),page=await c.send('sync'),picker=await c.send('stores',page.Action);
    const fetch=c.env.fetch;let malformed=true;
    c.env.fetch=async (url,opt)=>{
      const response=await fetch(url,opt);
      return malformed && opt.method==='GET' && url===base+trip+'/items?format=json'?
        {...response,text:async()=>kind==='json'?'{':envelope({items:false})}:response;
    };
    c.trace.length=0;
    const unknown=await c.send('switchStore',picker.Action,picker.Ref);
    assert.deepEqual(unknown,{State:'unknown',Seq:43});
    assert.equal(c.sim.session.activeStoreId,19);assert.equal(c.advances.length,1);
    assert.deepEqual(c.trace.map(x=>x[0]),['POST',...Array(kind==='json'?5:8).fill('GET')]);
    c.trace.length=0;const failed=await c.send('sync','recover',aisle(page).selected.ref);
    assert.deepEqual(failed,{State:'invalid',Seq:44,Launch:page.Launch});
    assert.deepEqual(c.trace.map(x=>x[0]),Array(kind==='json'?5:8).fill('GET'));
    malformed=false;c.trace.length=0;const fresh=await c.send('sync','recover');
    assert.equal(fresh.Notice,'switchUncertain');assert.equal(fresh.Store,'Store #19');
    assert.ok(fresh.Action && !fresh.Buzz && !fresh.Ref && !fresh.Undo);
    assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));
    assert.equal((await c.send('check',page.Action,aisle(page).selected.ref)).State,'stale');
    assert.equal(c.advances.length,1);assert.equal(c.posts.length,0);
    replay(['--bridge-store-recovery','invalid'],[page,picker,unknown,failed,fresh]);
  });
});
test('switch validation and lost-reply recovery keep definitive grant failures fail-closed',async()=>{
  for(const phase of ['validation','recover'])for(const kind of ['auth','blocked','expired','closed']) {
    let now=100;
    const b=boot(!!process.env.BUNDLE);b.env.now=()=>now;b.events.ready();await authorizeEdit(b);
    const c=switches(await routeTrial(await cartTrial(b))),page=await c.send('sync'),picker=await c.send('stores',page.Action);
    if(phase==='recover')assert.equal((await c.send('switchStore',picker.Action,picker.Ref)).Notice,'switched');
    const fetch=c.env.fetch;
    c.env.fetch=async (url,opt)=>{
      const response=await fetch(url,opt);
      if(opt.method!=='GET')return response;
      if(kind==='closed' && url===base+current+'?format=json')return {...response,text:async()=>envelope(null)};
      if(url!==base+trip+'/items?format=json')return response;
      if(kind==='auth')return {...response,status:403};
      if(kind==='blocked')return {...response,redirected:true};
      if(kind==='expired')now+=MAX_ACCESS_MS;
      return response;
    };
    const failed=phase==='recover'?await c.send('sync','recover'):await c.send('switchStore',picker.Action,picker.Ref);
    assert.deepEqual(failed,phase==='recover'?{State:kind,Seq:44,Launch:page.Launch}:{State:kind,Seq:43},phase);
    assert.equal((await c.send('check',page.Action,aisle(page).selected.ref)).State,'setup');
    assert.equal(c.posts.length,0);assert.equal(c.advances.length,1);
  }
});
for(const owner of ['demo','starter'])test('shared consent gates '+owner+' and uses the signed-in member for writes',async()=>{
  const c=switches(await routeTrial());
  Object.assign(c.sim.session,{userId:owner,memberIds:[owner,owner==='demo'?'peer':'demo']});
  const offer=await c.send('sync');assert.equal(offer.Shared,'ask');assert.equal(offer.Hint,'EDIT');
  assert.ok(offer.Action && !offer.Undo && !offer.Buzz);
  const ref=aisle(offer).selected.ref;c.trace.length=0;
  for(const [op,r] of [['check',ref],['stores',ref],['undo',undefined],['allowShared',ref]])
    assert.equal((await c.send(op,offer.Action,r)).State,'stale');
  const yes=await c.send('allowShared',offer.Action);assert.equal(yes.Shared,'yes');assert.notEqual(yes.Action,offer.Action);
  assert.equal((await c.send('allowShared',offer.Action)).State,'stale');assert.deepEqual(c.trace,[]);
  const got=await c.send('check',yes.Action,aisle(yes).selected.ref);assert.equal(got.Undo,'Pears');
  assert.deepEqual(c.trace,[['POST',trip+'/items/85/check']]);
  const picker=await c.send('stores',got.Action);assert.equal(picker.Shared,'yes');
  c.items[19].shift();const moved=await c.send('switchStore',picker.Action,picker.Ref);
  assert.equal(moved.Notice,'switched');assert.equal(moved.Shared,'yes');assert.equal(c.advances.length,1);
  c.sim.session.memberIds=c.sim.session.memberIds.filter(id=>id!=='demo');
  assert.equal((await c.send('sync')).State,'auth');assert.equal(c.posts.length,1);
});
test('real saved shared launch and named peer-return pages are consumed by the watch',async t=>{
  const raw=JSON.stringify({v:2,base,login:'route',pass:'password',uid:'demo',shopping:true});
  const b=boot(!!process.env.BUNDLE,true,undefined,env=>env.localStorage={getItem:k=>k==='pantry.saved.v1'?raw:null,
    setItem:()=>assert.fail('shared permission must not write preferences'),removeItem:()=>assert.fail('read-only saved record')});
  b.events.ready();const c=await cartTrial(b),fetch=c.env.fetch;
  c.env.fetch=(url,opt)=>url===base+caps+'?format=json'?Promise.resolve({url,redirected:false,status:200,
    text:async()=>envelope(stock())}):fetch(url,opt);
  Object.assign(c.sim.session,{userId:'starter',memberIds:['starter','demo']});
  c.sim.cart[0].items[0].checkedBy='starter';
  const launch=await c.send('launch');assert.equal(launch.Hint,'SHOP');assert.equal(launch.Shared,'ask');
  const allowed=await c.send('allowShared',launch.Action),cart=await c.send('review');
  const ref=aisle(cart).selected.ref,prompt=await c.send('returnPick',cart.Action,ref);
  c.trace.length=0;const done=await c.send('returnYes',prompt.Action,ref);
  assert.deepEqual(c.trace,[['POST',trip+'/items/61/uncheck']]);
  replayAisle(t)(['--bridge-shared-flow'],[launch,allowed,cart,prompt,done]);
});
test('real legacy shared upgrade presents a separate watch approval before writing',async t=>{
  const key='pantry.saved.v1',saved={v:1,base,login:'route',pass:'password',uid:'demo'};
  let raw=JSON.stringify(saved),writes=0;
  const b=boot(!!process.env.BUNDLE,true,undefined,env=>env.localStorage={getItem:k=>k===key?raw:null,
    setItem:(k,value)=>{assert.equal(k,key);writes++;raw=value;},removeItem:()=>assert.fail('record must not be deleted')});
  b.events.ready();const c=await cartTrial(b),fetch=c.env.fetch;
  c.env.fetch=(url,opt)=>url===base+caps+'?format=json'?Promise.resolve({url,redirected:false,status:200,
    text:async()=>envelope(stock())}):fetch(url,opt);
  Object.assign(c.sim.session,{userId:'starter',memberIds:['starter','demo']});
  c.sim.cart[0].items[0].checkedBy='starter';
  const launch=await c.send('launch');assert.match(launch.Hint,/^V[0-9a-f]{32}$/);assert.ok(!launch.Action && !launch.Shared);
  const upgrade=await c.send('rememberShop',launch.Hint.slice(1));assert.equal(upgrade.Hint,'SHOP');assert.equal(upgrade.Shared,'ask');
  assert.equal(writes,1);assert.deepEqual(JSON.parse(raw),{...saved,v:2,shopping:true});assert.equal(c.posts.length,0);
  const allowed=await c.send('allowShared',upgrade.Action),cart=await c.send('review');
  assert.equal(writes,1);assert.equal(c.posts.length,0);
  const ref=aisle(cart).selected.ref,prompt=await c.send('returnPick',cart.Action,ref);
  c.trace.length=0;const done=await c.send('returnYes',prompt.Action,ref);
  assert.deepEqual(c.trace,[['POST',trip+'/items/61/uncheck']]);
  const replay=replayAisle(t);
  replay(['--bridge-legacy-shared'],[launch,upgrade,allowed,cart,prompt,done]);
  for(const fault of [{Shared:'yes'},{Hint:'EDIT'},{Action:launch.Hint.slice(1)},{Buzz:1}])
    replay(['--bridge-legacy-refusal'],[launch,{...upgrade,...fault}]);
});
test('a same-trip peer change rotates refs, restores exact focus and clears Undo without demanding repeated consent',async()=>{
  const c=await cartTrial(),page=await c.send('sync'),got=await c.send('check',page.Action);
  const selected=aisle(got).rows.at(-1);c.sim.session.memberIds.push('peer');
  const offer=await c.send('sync',undefined,selected.ref);
  assert.equal(offer.Shared,'ask');assert.ok(!offer.Undo);assert.equal(offer.Notice,'membersChanged');
  assert.equal(aisle(offer).selected.title,selected.title);assert.notEqual(aisle(offer).selected.ref,selected.ref);
  assert.equal((await c.send('check',got.Action,selected.ref)).State,'stale');
  const accepted=await c.send('allowShared',offer.Action);
  c.sim.session.memberIds.push('new-peer');const joined=await c.send('sync');
  assert.equal(joined.Shared,'yes');assert.equal(joined.Notice,'membersChanged');
  assert.notEqual(aisle(joined).selected.ref,aisle(accepted).selected.ref);
  c.sim.session.memberIds=['demo'];const left=await c.send('sync');
  assert.equal(left.Shared,'yes');assert.equal(left.Notice,'membersChanged');assert.ok(!left.Undo);
  assert.equal(c.posts.length,1);
});
test('a shared return requires a named one-use confirmation of the exact selected row',async()=>{
  const c=await cartTrial();c.sim.session.memberIds.push('peer');
  const checked=c.sim.cart[0].items[0];checked.checkedBy='peer';checked.storeIds=[19];
  c.sim.cart[0].items.push({...checked,id:777,quantity:'different',storeIds:[5]});
  const offer=await c.send('sync');await c.send('allowShared',offer.Action);
  const cart=await c.send('review'),[first,twin]=aisle(cart).rows;c.trace.length=0;
  assert.ok(!first.blocked && !twin.blocked);assert.equal(first.title,twin.title);
  assert.equal((await c.send('return',cart.Action,first.ref)).State,'stale');
  const prompt=await c.send('returnPick',cart.Action,first.ref);
  assert.deepEqual([prompt.State,prompt.Title,prompt.Shared,prompt.Ref],['returnConfirm','Carrots','yes',first.ref]);
  assert.equal((await c.send('returnYes',prompt.Action,twin.ref)).State,'stale');
  const back=await c.send('returnBack',prompt.Action,first.ref);assert.equal(aisle(back).selected.ref,first.ref);
  assert.equal((await c.send('returnYes',prompt.Action,first.ref)).State,'stale');
  assert.deepEqual(c.trace,[]);
  const again=await c.send('returnPick',back.Action,first.ref);
  const got=await c.send('returnYes',again.Action,first.ref);
  assert.equal(got.Buzz,1);assert.equal(got.Ref,first.ref);assert.equal(aisle(got).selected.ref,twin.ref);
  assert.deepEqual(c.trace,[['POST',trip+'/items/61/uncheck']]);
  assert.ok(!aisle(await c.send('list')).rows.some(row=>row.title==='Carrots'));
  assert.equal((await c.send('returnYes',again.Action,first.ref)).State,'stale');
  c.sim.items=c.sim.items.filter(row=>row.id!==61);c.sim.extra++; // Pantry filters elsewhere-assigned unchecked rows.
  c.sim.session.memberIds=['demo'];await c.send('sync');const left=await c.send('review');
  assert.equal(left.Shared,'yes');assert.equal((await c.send('return',left.Action,aisle(left).selected.ref)).State,'stale');
});
test('a shared return interrupted by a roster refresh or a lost acknowledgement is never replayed',async()=>{
  const c=await cartTrial();c.sim.session.memberIds.push('peer');
  const offer=await c.send('sync');await c.send('allowShared',offer.Action);
  const cart=await c.send('review'),selected=aisle(cart).selected;
  const prompt=await c.send('returnPick',cart.Action,selected.ref);
  c.sim.session.memberIds.push('new-peer');const refreshed=await c.send('sync',undefined,selected.ref);
  assert.equal(refreshed.Notice,'membersChanged');assert.equal(refreshed.Shared,'yes');
  assert.notEqual(aisle(refreshed).selected.ref,selected.ref);
  assert.equal((await c.send('returnYes',prompt.Action,selected.ref)).State,'stale');assert.equal(c.posts.length,0);
  const updated=aisle(refreshed).selected.ref,again=await c.send('returnPick',refreshed.Action,updated);
  c.sim.after=()=>{throw Error('dropped shared return');};c.trace.length=0;
  const recovered=await c.send('returnYes',again.Action,updated);
  assert.equal(recovered.Notice,'reconciled');assert.equal(recovered.Shared,'yes');
  assert.ok(!recovered.Buzz && !recovered.Ref && !recovered.Undo);
  assert.deepEqual(c.trace.map(x=>x[0]),['POST',...Array(8).fill('GET')]);
  assert.equal((await c.send('returnYes',again.Action,updated)).State,'stale');assert.equal(c.posts.length,1);
});
test('shared Undo survives a peer picking a different row, but not a changed checked target',async()=>{
  for(const changed of [false,true]) {
    const c=await cartTrial();c.sim.session.memberIds.push('peer');
    const offer=await c.send('sync'),allow=await c.send('allowShared',offer.Action);
    const mine=await c.send('check',allow.Action);assert.equal(mine.Undo,'Pears');
    const peer=c.sim.items.shift();c.sim.cart[0].items.push({...peer,checkedBy:'peer'});
    if(changed)c.sim.cart[0].items.find(i=>i.id===85).quantity='changed';
    const latest=await c.send('sync');c.trace.length=0;
    const undo=await c.send('undo',latest.Action);
    if(changed) {assert.ok(!latest.Undo);assert.equal(undo.State,'stale');assert.deepEqual(c.trace,[]);}
    else {assert.equal(latest.Undo,'Pears');assert.equal(undo.Title,'Pears');
      assert.deepEqual(c.trace,[['POST',trip+'/items/85/uncheck']]);}
  }
});
test('Store clear with two stops switches directly in both directions, including after an uncertain reply',async()=>{
  const c=switches(await routeTrial());
  c.sim.session.stores.pop();c.items[5].splice(0);c.items[19].splice(0);
  const first=await c.send('sync');assert.equal(first.State,'clear');assert.equal(first.Route,'direct');
  assert.equal(first.Group,'Store #19');assert.equal(c.advances.length,0);
  assert.equal((await c.send('switchNext',first.Action,'19')).State,'stale');
  c.trace.length=0;const second=await c.send('switchNext',first.Action);
  assert.equal(second.Store,'Store #19');assert.equal(second.Group,'Market');assert.equal(second.Notice,'switched');
  assert.deepEqual(c.trace.map(x=>x[0]),['POST',...Array(8).fill('GET')]);
  assert.equal((await c.send('switchNext',first.Action)).State,'stale');
  c.advanceFault='refused';const refused=await c.send('switchNext',second.Action);
  assert.equal(refused.Notice,'switchRejected');assert.equal(refused.Store,'Store #19');
  c.advanceFault='lost';const back=await c.send('switchNext',refused.Action);
  assert.equal(back.Notice,'switchUncertain');assert.equal(back.Store,'Market');assert.ok(!back.Buzz && !back.Undo);
  assert.deepEqual(c.advances.map(a=>a.body),[{storeId:19},{storeId:5},{storeId:5}]);
});
test('Store clear with more choices opens the picker and never switches on the opening press',async()=>{
  const c=switches(await routeTrial());c.move(9);
  const clear=await c.send('sync');assert.equal(clear.Route,'pick');assert.ok(!clear.Group);
  assert.equal((await c.send('switchNext',clear.Action)).State,'stale');
  const picker=await c.send('stores',clear.Action);assert.equal(picker.Title,'Market');assert.equal(picker.State,'stores');
  const back=await c.send('storeBack',picker.Action,picker.Ref);assert.equal(back.State,'clear');assert.equal(back.Route,'pick');
  c.sim.extra=0;const done=await c.send('sync');assert.equal(done.State,'done');assert.equal(done.Route,'yes');
  assert.equal((await c.send('switchNext',done.Action)).State,'stale');assert.equal(c.advances.length,0);
});
test('solo route follows a phone store change, drops previous refs and Undo, and preserves cart attribution',async()=>{
  const c=await routeTrial(),initial=await c.send('sync');
  assert.equal(initial.State,'item');assert.equal(initial.Route,'yes');assert.equal(initial.Store,'Market');
  const checked=await c.send('check',initial.Action);assert.equal(checked.Undo,'Pears');
  // Use matching IDs and labels across snapshots, without overlapping the
  // previous store's checked row with the new store's unchecked rows.
  c.items[19].shift();c.move(19);c.trace.length=0;
  const next=await c.send('sync');assert.equal(next.Store,'Store #19');assert.equal(next.Notice,'storeChanged');
  assert.equal(next.Progress,'0/2 here');assert.ok(!next.Undo && !next.Buzz);
  const previous=aisle(checked).selected, current=aisle(next).selected;
  assert.equal(current.title,previous.title);assert.notEqual(current.ref,previous.ref);
  assert.equal((await c.send('check',next.Action,previous.ref)).State,'stale');
  assert.equal((await c.send('undo',checked.Action)).State,'stale');
  const cart=await c.send('review');assert.deepEqual(aisle(cart).rows.map(r=>[r.title,r.store,r.blocked]),
    [['Carrots','Market',true],['Pears','Market',true]]);
  assert.equal((await c.send('return',cart.Action,aisle(cart).selected.ref)).State,'stale');
  assert.equal(c.posts.length,1);assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));
  c.move(9);const clear=await c.send('sync');assert.equal(clear.State,'clear');assert.equal(clear.Store,'North Market');
  assert.equal(clear.Progress,'0/0 here');assert.equal(clear.Route,'pick');assert.ok(clear.Action && !clear.Undo);
});
test('a store switch between the two current reads cannot issue a mixed route snapshot',async()=>{
  const c=await routeTrial(),old=await c.send('sync');assert.equal(old.State,'item');
  c.sim.intercept=path=>{if(path===trip+'/review'){c.move(19);c.sim.intercept=null;}};
  const mixed=await c.send('sync');assert.equal(mixed.State,'stale');assert.ok(!mixed.Action && !mixed.Rows);
  assert.equal((await c.send('check',old.Action,aisle(old).selected.ref)).State,'stale');
  assert.equal((await c.send('sync')).Store,'Store #19');assert.equal(c.posts.length,0);
});
test('a route cart starts a separate group at each store even when category labels match',async()=>{
  const c=await routeTrial();
  c.cart[1].items.push({...c.cart[0].items[0],id:802,storeIds:[19]});
  await c.send('sync');const page=await c.send('review'),[here,there]=aisle(page).rows;
  assert.equal(there.group,here.group);assert.equal(there.title,here.title);
  assert.deepEqual([here.store,there.store],['Market','Store #19']);
  assert.ok(!here.blocked && there.blocked && !there.join);
  assert.equal((await c.send('return',page.Action,there.ref)).State,'stale');assert.equal(c.posts.length,0);
});
test('a failed first read at the new stop cannot restore the previous stop’s cursor',async()=>{
  const c=await routeTrial();await c.send('sync');const last=await c.send('next');
  assert.notEqual(last.Title,c.items[19][0].name);
  c.move(19);const row=c.sim.items[0],qty=row.quantity;row.quantity={bad:true};
  assert.equal((await c.send('sync',undefined,aisle(last).selected.ref)).State,'invalid');
  row.quantity=qty;const page=await c.send('sync');
  assert.equal(page.Title,row.name);assert.equal(page.Notice,'storeChanged');
  assert.notEqual(aisle(page).scope,aisle(last).scope);
});
test('invalid plans and combined or storeless trips cannot enable sequential store switching',async()=>{
  for(const mode of ['duplicate','negative','outside','combined','storeless']) {
    const c=switches(await routeTrial()),s=c.sim.session;
    if(mode==='duplicate')s.stores.push({storeId:5});
    if(mode==='negative')s.stores.push({storeId:-9});
    if(mode==='outside')s.activeStoreId=101;
    if(mode==='combined'||mode==='storeless'){
      s.activeStoreId=null;s.allStores=mode==='combined';if(!s.allStores)s.stores=[];
      c.sim.cart[0].storeId=null;
    }
    const p=await c.send('sync');
    assert.equal(p.State,({combined:'item',storeless:'item'})[mode]||'invalid',mode);
    assert.ok(!p.Route,mode);
    assert.ok(['stale','setup'].includes((await c.send('stores',p.Action)).State),mode);
    assert.equal(c.posts.length,0);assert.equal(c.advances.length,0);
  }
});
test('a route stays switchable after its final check without advancing or finishing automatically',async()=>{
  const c=switches(await routeTrial());c.sim.items.splice(1);c.sim.extra=0;
  const page=await c.send('sync');c.trace.length=0;const done=await c.send('check',page.Action);
  assert.equal(done.State,'done');assert.equal(done.Route,'yes');assert.equal(done.Undo,'Pears');
  const picker=await c.send('stores',done.Action);assert.equal(picker.State,'stores');
  const back=await c.send('storeBack',picker.Action,picker.Ref);
  assert.equal(back.State,'done');assert.equal(back.Undo,'Pears');assert.equal(c.sim.session.activeStoreId,5);
  assert.deepEqual(c.trace,[['POST',trip+'/items/85/check']]);assert.equal(c.advances.length,0);
});
test('a saved route launch follows the active stop but does not silently replace the route pin',async()=>{
  // An ordinary launch and the already-approved saved launch take different
  // controller paths; use the actual saved launch transport and clock.
  const records = new Map([['pantry.saved.v1',JSON.stringify({v:2,base,login:'route',pass:'password',uid:'demo',shopping:true})]]);
  const b=boot(!!process.env.BUNDLE,true,undefined,env=>env.localStorage={getItem:k=>records.get(k)??null,
    setItem:()=>assert.fail('read-only saved record'),removeItem:()=>assert.fail('read-only saved record')});
  b.events.ready();const c=await routeTrial(await cartTrial(b)),fetch=c.env.fetch;
  c.env.fetch=(url,opt)=>url===base+caps+'?format=json'?Promise.resolve({url,redirected:false,status:200,
    text:async()=>envelope(stock())}):fetch(url,opt);
  const first=await c.send('launch');assert.equal(first.Hint,'SHOP');assert.equal(first.Route,'yes');
  c.move(19);const second=await c.send('launch');assert.equal(second.Hint,'SHOP');assert.equal(second.Store,'Store #19');
  assert.notEqual(aisle(second).scope,aisle(first).scope);
  c.sim.session.stores.reverse();assert.equal((await c.send('launch')).State,'replaced');
  assert.equal((await c.send('switchStore',second.Action)).State,'setup');assert.equal(c.posts.length,0);
});
test('switch lifecycle bars duplicate submits, suspended acknowledgements, and replay after cancellation',async()=>{
  for(const mode of ['duplicate','late','expire','cancel','lost']) {
    let now=100;
    const b=boot(!!process.env.BUNDLE);b.env.now=()=>now;b.events.ready();await authorizeEdit(b);
    const r=switches(await routeTrial(await cartTrial(b)));
    const p=await r.send('sync'),picker=await r.send('stores',p.Action);
    let release;r.holdAdvance=()=>new Promise(resolve=>{release=resolve;});
    const seq=600;
    r.watch('switchStore',seq,picker.Action,picker.Ref);await flush();assert.equal(r.advances.length,1);
    r.watch('switchStore',seq,picker.Action,picker.Ref);
    assert.equal(r.out.filter(x=>x.Seq===seq).length,0);
    assert.equal((await r.send('switchStore',picker.Action,picker.Ref)).State,'busy');
    assert.equal((await r.send('check',p.Action,aisle(p).selected.ref)).State,'busy');
    if(mode==='late')now+=8000;
    if(mode==='expire')now+=MAX_ACCESS_MS;
    if(mode==='cancel')await r.config({op:'disconnect'});
    if(mode==='lost'){
      r.watch('sync',seq+1,'recover');await flush();
      assert.equal(r.out.find(x=>x.Seq===seq+1).Notice,'switchUncertain');
    }
    release();await flush();const answer=r.out.find(x=>x.Seq===seq);
    if(mode==='cancel'||mode==='lost')assert.equal(answer,undefined);
    else if(mode==='expire')assert.equal(answer.State,'expired');
    else {assert.equal(answer.Notice,mode==='late'?'switchUncertain':'switched');assert.equal(answer.Store,'Store #19');}
    assert.ok(!answer?.Buzz && !answer?.Undo);assert.equal(r.advances.length,1);
    assert.notEqual((await r.send('switchStore',picker.Action,picker.Ref)).Notice,'switched');
    assert.equal(r.advances.length,1);
  }
});

test('edit uses only validated labels from the latest full sync for both directions',async()=>{
  const c=await cartTrial();
  const full=[identity,current,house+'/stores',house+'/categories',trip+'/items',trip+'/review',current,identity];
  const sync=async()=>{
    c.trace.length=0;const p=await c.send('sync');
    assert.deepEqual(c.trace,full.map(path=>['GET',path]));return p;
  };
  assert.equal((await sync()).Store,'Market');
  c.sim.stores[0].name='South';c.sim.categories[0].name='Fruit';
  const page=await sync();assert.equal(page.Store,'South');assert.equal(page.Group,'Fruit');
  assert.equal(page.Notice,'changed');assert.ok(page.Action && !page.Undo && !page.Buzz);
  c.sim.stores[0].name='North';c.sim.categories[0].name='Invalid later';
  c.trace.length=0;
  const checked=await c.send('check',page.Action),undone=await c.send('undo',checked.Action);
  assert.equal(checked.Store,'South');assert.equal(undone.Store,'South');assert.equal(undone.Group,'Fruit');
  assert.ok(c.trace.every(([,p])=>!p.endsWith('/stores')&&!p.endsWith('/categories')));
  c.sim.categories[0].name='';const bad=await sync();assert.equal(bad.State,'invalid');assert.ok(!bad.Action);
  assert.equal((await c.send('check',undone.Action)).State,'stale');assert.equal(c.posts.length,2);
});
test('transport bounds private EDIT reads to two, excludes POST and cancels all on close',async()=>{
  for(const enabled of [false,true]) {
    const env=fake(),port=transport(env,base,enabled);
    await result(done=>port.open(done));assert.ok(port.authorize({...consent(),editConsent:enabled,returns:enabled}));
    const pending=[],out=[],done=e=>out.push(e);
    env.setTimeout=()=>1;env.clearTimeout=()=>{};
    env.fetch=(url,opt)=>new Promise(resolve=>pending.push({signal:opt.signal,
      release:()=>resolve({url,redirected:false,status:200,text:async()=>envelope({})})}));
    port.get(identity,done);port.get(current,done);port.get(trip+'/items',done);
    port.change(3,71,85,'check',done);
    assert.equal(pending.length,enabled?2:1);assert.deepEqual(out,Array(enabled?2:3).fill('blocked'));
    if(enabled) {
      pending[1].release();await flush();port.change(3,71,85,'check',done);
      assert.deepEqual(out,['blocked','blocked',null,'blocked']);
      pending[0].release();await flush();port.change(3,71,85,'check',done);
      port.get(identity,done);port.change(3,71,85,'check',done);
      assert.equal(pending.length,3);assert.deepEqual(out.slice(-3),[null,'blocked','blocked']);
      pending[2].release();await flush();port.get(identity,done);port.get(current,done);
    }
    const n=out.length;port.close();
    for(const req of pending.slice(enabled?3:0)) {assert.ok(req.signal.aborted);req.release();}
    await flush();assert.equal(out.length,n);
  }
});
for(const enabled of [true,false])test('status is exact and observational even across staged gates and suspended expiry: '+(enabled?'saved sign-in enabled':'saved sign-in disabled'),async()=>{
  const b=boot(!!process.env.BUNDLE,enabled);let clock=10;b.env.now=()=>clock;b.events.ready();
  async function observe(expect){
    const timers=[...b.timers],calls=b.env.calls.length,notices=b.out.length;
    assert.equal(await b.config({op:'status'}),enabled && expect!=='pending'?expect+':empty':expect);
    assert.equal(await b.config({op:'status',ticket:proof()}),'blocked');
    assert.deepEqual([...b.timers],timers);assert.equal(b.env.calls.length,calls);assert.equal(b.out.length,notices);
  }
  await observe('none');assert.equal(b.watch('demo').State,'stale');await observe('none');
  b.watch('disconnect');
  const check={...forms().check,edit:'cart-v2'},network=b.env.fetch;let release;
  b.env.fetch=(...args)=>new Promise(resolve=>release=()=>resolve(network(...args)));
  const pending=b.config(check);await observe('pending');release();await pending;b.env.fetch=network;
  const ask=b.out.at(-1);await observe('pending');
  assert.equal(b.watch('approveCart',2,ask.Token).State,'approvedCart');await observe('pending');
  const next={...check,op:'proceed',label:ask.Hint};assert.equal(await b.config(next),'allowedEdit');await observe('pending');
  const {edit,...ro}=next;
  assert.equal(await b.config({...ro,op:'connect',...consent(),editConsent:true,returns:true}),'linked');
  await observe('temporary');clock+=(MAX_ACCESS_MS-1000);await observe('temporary');clock+=1000;await observe('none');
  assert.equal(b.watch('sync',3).State,'expired','probe must not even reset an elapsed reader');
  await observe('none');await b.config(forms().check);clock+=120000;await observe('none');
  assert.equal(b.watch('sync',4).State,'expired');assert.equal(b.env.calls.length,2);
});
test('a stale empty settings page cannot replace another setup or a live session',async()=>{
  const b=boot(!!process.env.BUNDLE);b.events.ready();
  const start=()=>({...forms().check,edit:'cart-v2',idle:true});
  assert.equal(await b.config({op:'status'}),'none:empty');
  const first=start();assert.match(await b.config(first),/^verifiedEdit:/);
  const ask=b.out.at(-1),n=b.out.length;
  assert.equal(await b.config(start()),'pending');assert.equal(b.out.length,n);
  assert.equal(b.watch('approveCart',9,ask.Token).State,'approvedCart');
  const {idle,...check}=first;assert.equal(await b.config({...check,op:'proceed',label:ask.Hint}),'allowedEdit');
  assert.equal(await b.config({...consent(),op:'connect',ticket:check.ticket,label:ask.Hint,editConsent:true,returns:true}),'linked');
  const timers=[...b.timers];assert.equal(await b.config(start()),'temporary');
  assert.equal(await b.config({...start(),idle:false}),'blocked');
  assert.equal(await b.config({op:'status'}),'temporary:empty');assert.equal(b.env.calls.length,1);
  assert.deepEqual([...b.timers],timers);assert.equal(b.out.at(-1).State,'linked');
});
for(const live of ['cart','read'])test('verify without idle cannot replace an established '+live+' grant',async()=>{
  const b=boot(!!process.env.BUNDLE);b.events.ready();
  if(live==='cart')await authorizeEdit(b);
  else {
    const form=forms();await stage(b.config,(op,k)=>b.watch(op,1,k),b.out,form.check,form.join);
    assert.equal(await b.config(form.join),'linked');
  }
  const timers=[...b.timers],n=b.out.length,calls=b.env.calls.length;
  // The retained 0.7.1 page sends cart-v2 without idle and abandons an
  // unrecognized reply. Neither that pair nor internal read may reset a grant.
  for(const check of [{...forms().check,edit:'cart-v2'},forms().check]){
    assert.equal(await b.config(check),'temporary');
    assert.equal(await b.config({op:'abandon',ticket:check.ticket}),'blocked');
    assert.equal(await b.config({op:'status'}),'temporary:empty');
    assert.equal(b.out.length,n);assert.equal(b.env.calls.length,calls);assert.deepEqual([...b.timers],timers);
  }
  const c=await cartTrial(b),item=await c.send('sync');assert.equal(item.State,'item');
  assert.equal(!!item.Action,live==='cart');assert.equal(c.posts.length,0);
});
test('legacy verify during a held cart POST cannot interrupt or renew it',async()=>{
  const c=await cartTrial(),item=await c.send('sync');let release;
  c.sim.after=()=>new Promise(r=>release=r);c.watch('check',809,item.Action);await flush();
  assert.equal(c.posts.length,1);const timers=[...c.timers],n=c.out.length,requests=c.trace.length;
  const result=await c.config({...forms().check,edit:'cart-v2'});
  assert.equal(c.posts[0].opt.signal.aborted,false);assert.equal(result,'temporary');
  assert.equal(c.out.length,n);assert.equal(c.trace.length,requests);assert.deepEqual([...c.timers],timers);
  release();await flush();const receipt=c.out.at(-1);
  assert.equal(receipt.Seq,809);assert.equal(receipt.Undo,'Pears');assert.equal(receipt.Buzz,1);assert.equal(c.posts.length,1);
});
test('status cannot abort, renew or disturb an in-flight cart change',async()=>{
  const c=await cartTrial(), p=await c.send('sync');let unpause;
  c.sim.after=()=>new Promise(resolve=>unpause=resolve);
  c.watch('check',808,p.Action);await flush();assert.equal(c.posts.length,1);
  const timers=[...c.timers],n=c.trace.length,notices=c.out.length;
  for(let i=0;i<3;i++)assert.equal(await c.config({op:'status'}),'temporary:empty');
  assert.equal(c.posts[0].opt.signal.aborted,false);assert.equal(c.trace.length,n);assert.deepEqual([...c.timers],timers);
  assert.equal(c.out.length,notices);unpause();await flush();const result=c.out.find(x=>x.Seq===808);
  assert.equal(result.Undo,'Pears');assert.equal(result.Buzz,1);assert.equal(c.posts.length,1);
  assert.equal(await c.config({op:'disconnect'}),'disconnected');assert.equal(await c.config({op:'status'}),'none:empty');
});
function holdRequests(c) {
  const fetch=c.env.fetch,requests=[];
  c.env.fetch=(url,opt)=>new Promise(resolve=>requests.push({
    path:url.slice(base.length,-'?format=json'.length),method:opt.method,signal:opt.signal,
    release:response=>resolve(response?{url,redirected:false,status:200,...response}:fetch(url,opt))
  }));
  return requests;
}
for(const side of ['items','review']) test(side+' malformed snapshot never grants an action, including during reconciliation',async()=>{
  for(const kind of ['shape','row','scope','duplicate','nested'])for(const recovering of [false,true]) {
    const c=await cartTrial(),p=await c.send('sync'),fetch=c.env.fetch;
    c.sim.after=()=>{throw Error('response lost');};
    const row={...c.sim.items[0]};
    if(kind==='row')row.quantity={};
    if(kind==='scope')row.listId=999;
    if(kind==='nested')row.storeIds=[-1];
    const rows=kind==='duplicate'?[row,row]:[row];
    const data=kind==='shape'?{bogus:true}:side==='review'?{uncheckedCount:2,stores:[{storeId:5,items:rows}]}:rows;
    c.env.fetch=async (url,opt)=>{
      const response=await fetch(url,opt);
      return url===base+trip+'/'+side+'?format=json'?{...response,text:async()=>envelope(data)}:response;
    };
    c.trace.length=0;
    const answer=await c.send(recovering?'check':'sync',recovering?p.Action:undefined);
    assert.equal(answer.State,'invalid',kind);assert.ok(!answer.Action && !answer.Buzz && !answer.Undo);
    assert.deepEqual(c.trace.map(x=>x[0]),[...(recovering?['POST']:[]),...Array(8).fill('GET')]);
    assert.equal((await c.send('check',p.Action)).State,'stale');
    assert.equal(c.posts.length,Number(recovering));
  }
});
test('an exclusive held POST is the only call for check, selected return and Undo',async()=>{
  const c=await cartTrial();let card=await c.send('sync');const calls=holdRequests(c);
  for(const [n,op,id,buzz] of [[201,'check',85,1],[203,'return',61,1],[204,'undo',85,undefined]]) {
    if(op==='return')card=c.watch('review',n-1);
    const ref=op==='undo'?undefined:aisle(card).selected.ref;
    calls.length=0;c.watch(op,n,card.Action,ref);
    const replies=()=>c.out.filter(x=>x.Seq===n);
    assert.deepEqual(calls.map(x=>[x.method,x.path]),[['POST',trip+'/items/'+id+'/'+(op==='check'?'check':'uncheck')]]);
    assert.equal(replies().length,0);
    assert.equal(c.watch(op,n+1000,card.Action,ref).State,'busy');
    assert.equal(c.watch('sync',n+1001).State,'busy');assert.equal(calls.length,1);
    calls[0].release();await flush();
    assert.equal(calls.length,1);assert.equal(replies().length,1);card=replies()[0];assert.equal(card.Buzz,buzz);
    assert.deepEqual([...c.timers.values()],[MAX_ACCESS_MS]);
  }
  assert.equal(card.Title,'Pears');assert.ok(!card.Undo && !card.Ref);
});
test('a duplicate edit Seq never interrupts the original pending outcome',async()=>{
  for(const ambiguous of [false,true]) {
    const c=await cartTrial(),p=await c.send('sync'),calls=holdRequests(c),ref=aisle(p).selected.ref;
    const seq=p.Seq+1, replies=()=>c.out.filter(x=>x.Seq===seq);
    c.watch('check',seq,p.Action,ref);c.watch('check',seq,p.Action,ref);
    assert.equal(calls.length,1);assert.equal(replies().length,0);
    calls[0].release(ambiguous?{text:async()=>'{'}:null);await flush();
    if(ambiguous) {
      c.watch('check',seq,p.Action,ref);assert.equal(replies().length,0);
      for(let i=1;i<=8;i++){assert.equal(calls[i].method,'GET');calls[i].release();await flush();}
    }
    assert.equal(replies().length,1);assert.equal(replies()[0].Buzz,ambiguous?undefined:1);
    assert.equal(replies()[0].Notice,ambiguous?'reconciled':undefined);
    c.watch('check',seq,p.Action,ref);assert.equal(calls.length,ambiguous?9:1);
  }
});
test('lost watch delivery makes one recovery read attempt even if its first GET is offline',async()=>{
  const c=await cartTrial(),p=await c.send('sync');await c.send('check',p.Action);
  const network=c.env.fetch,methods=[];c.env.fetch=(url,opt)=>{methods.push(opt.method);throw Error('offline');};
  const failed=await c.send('sync','recover');assert.equal(failed.State,'offline');
  assert.deepEqual(methods,['GET']);assert.ok(!failed.Action && !failed.Buzz && !failed.Undo);
  c.env.fetch=network;const next=await c.send('sync','recover');assert.ok(next.Action && !next.Buzz && !next.Undo);
  assert.equal(next.Notice,'reconciled');assert.equal(c.posts.length,1);
});
test('an offline POST and a synchronous read failure do not make a third attempt',async()=>{
  const c=await cartTrial(),card=await c.send('sync'),fetch=c.env.fetch,methods=[];
  c.env.fetch=(url,opt)=>{methods.push(opt.method);throw Error('offline');};
  const page=await c.send('check',card.Action);
  assert.equal(page.State,'unknown');assert.deepEqual(methods,['POST','GET']);
  assert.ok(!page.Buzz && !page.Undo && !page.Action);
  assert.deepEqual([...c.timers.values()],[MAX_ACCESS_MS]);
  assert.equal((await c.send('check',card.Action)).State,'stale');
  c.env.fetch=fetch;assert.ok((await c.send('sync')).Action);
});
test('cart reset, expiry or read deadline aborts a held reconciliation body, never its successor',async()=>{
  for(const mode of ['cancel','disconnect','expire','deadline','watch'])for(const position of [0,4,7]) {
    const c=await cartTrial(),card=await c.send('sync'),calls=holdRequests(c);
    const event=c.out.find(x=>x.State==='confirmCart').Token;
    c.watch('check',501,card.Action);calls[0].release({text:async()=>'{'});await flush();
    for(let i=1;i<=position;i++){calls[i].release();await flush();}
    const held=calls[position+1];assert.equal(held.method,'GET');
    let releaseBody;held.release({text:()=>new Promise(resolve=>releaseBody=resolve)});await flush();assert.ok(releaseBody);
    const timer=ms=>[...c.timers].find(x=>x[1]===ms)[0],deadline=timer(18000);
    if(mode==='deadline')deadline();
    else if(mode==='expire')timer(MAX_ACCESS_MS)();
    else if(mode==='cancel')assert.equal(c.watch('cancel',502,event).State,'setup');
    else if(mode==='watch')c.watch('disconnect',502);
    else await c.config({op:mode});
    assert.ok(held.signal.aborted);
    const replies=c.out.filter(x=>x.Seq===501);
    assert.deepEqual(replies.map(x=>x.State),mode==='deadline'?['unknown']:[]);
    const n=c.out.length;releaseBody(envelope({}));await flush();deadline();
    assert.equal(c.out.length,n);assert.equal(calls.length,position+2);
    assert.deepEqual([...c.timers.values()],mode==='deadline'?[MAX_ACCESS_MS]:[]);
    assert.deepEqual(calls.map(x=>x.method),['POST',...Array(position+1).fill('GET')]);
    if(mode==='deadline'){c.watch('sync',503);assert.equal(calls.at(-1).method,'GET');await c.config({op:'disconnect'});}
    else assert.equal(c.watch('sync',503).State,'setup');
  }
});
test('access denial or replacement during a GET-only reconciliation ends the old grant',async()=>{
  for(const failure of ['auth','removed','replaced','forbidden','identity','closed']) {
    const c=await cartTrial(),card=await c.send('sync');c.trace.length=0;
    c.sim.after=()=>{
      if(failure==='forbidden')c.sim.status=403;
      if(failure==='auth')c.sim.session.memberIds=[];
      if(failure==='removed')c.sim.session.memberIds=['peer'];
      if(failure==='replaced')c.sim.session.id++;
      if(failure==='identity')c.sim.account='other';
      if(failure==='closed')c.sim.session=null;
      throw Error('write response lost');
    };
    const r=await c.send('check',card.Action);
    assert.equal(r.State,['identity','forbidden','removed'].includes(failure)?'auth':failure);
    assert.ok(!r.Action && !r.Undo && !r.Buzz);
    assert.deepEqual(c.trace.map(x=>x[0]),['POST','GET',...(['identity','forbidden'].includes(failure)?[]:['GET'])]);
    assert.equal(c.timers.size,0);assert.equal((await c.send('sync')).State,'setup');
  }
});
test('unavailable request controls block the POST; abort failures cannot revive it',async()=>{
  for(const mode of ['timer','request','abort']) {
    const c=await cartTrial(),card=await c.send('sync'),calls=holdRequests(c);
    const timer=c.env.setTimeout,Request=c.env.Request,Abort=c.env.AbortController;
    if(mode==='timer') {let count=0;c.env.setTimeout=(fn,ms)=>{
      if(ms===8000 && ++count===2)throw Error('transport timer unavailable');return timer(fn,ms);
    };}
    if(mode==='request') c.env.Request=class extends Request {constructor(){throw Error('request unavailable');}};
    if(mode==='abort') c.env.AbortController=class extends Abort {abort(){super.abort();throw Error('abort failed');}};
    c.watch('check',501,card.Action);
    if(mode==='abort') {
      assert.equal(c.watch('sync',502,'recover').State,'blocked');assert.equal(calls.length,1);
      assert.ok(calls[0].signal.aborted);calls[0].release({text:async()=>envelope({success:true})});
    }else {assert.equal(c.out.at(-1).State,'blocked');assert.equal(calls.length,0);}
    const n=c.out.length;await flush();assert.equal(c.out.length,n);assert.equal(c.timers.size,0);
  }
});
test('edit view requires a valid member roster and pins first active scope across bracket reads',async()=>{
  const {sim,send,posts}=await cartTrial();const session=sim.session;sim.session=null;
  assert.equal((await send('sync')).State,'none');sim.session=session;
  const a=await send('sync');assert.equal(a.Hint,'EDIT');assert.equal(a.Title,'Pears');
  assert.match(a.Action,/^[0-9a-f]{32}$/);assert.ok(a.Token>0 && a.Token<=MAX_ACCESS_SECONDS);
  const n=await send('next');assert.notEqual(n.Action,a.Action);assert.equal(n.Hint,'EDIT');
  const review=await send('review');assert.match(review.Action,/^[0-9a-f]{32}$/);
  assert.notEqual(review.Action,n.Action);assert.equal(review.Undo,undefined);assert.equal(posts.length,0);
  sim.session.id++;assert.equal((await send('sync')).State,'replaced');assert.equal((await send('sync')).State,'setup');
  for(const change of [s=>s.userId='else',s=>s.memberIds.push('demo'),s=>s.memberIds.push(' '),s=>s.memberIds.push(42)]) {
    const c=await cartTrial();change(c.sim.session);const bad=await c.send('sync');assert.equal(bad.State,'invalid');
    assert.ok(!bad.Action && !bad.Rows);assert.equal(c.posts.length,0);
  }
  const c=await cartTrial();c.sim.intercept=(p,data,calls)=>{if(calls.length===7)c.sim.session.memberIds.push('other');};
  assert.equal((await c.send('sync')).State,'stale');assert.equal(c.posts.length,0);
});
test('edit stale check does not consume the current list action',async()=>{
  const {send,watch,posts,trace}=await cartTrial();
  const old=await send('sync'), current=await send('next');
  assert.notEqual(current.Action,old.Action);trace.length=0;
  const stale=watch('check',old.Seq,old.Action);
  assert.equal(stale.State,'stale');assert.equal(stale.Action,undefined);assert.equal(trace.length,0);
  const result=await send('check',current.Action);
  assert.equal(result.Undo,current.Title);assert.equal(result.Buzz,1);
  assert.equal(posts.length,1);assert.equal(posts[0].url,base+trip+'/items/23/check?format=json');
  assert.equal((await send('check',current.Action)).State,'stale');assert.equal(posts.length,1);
});
test('edit stale undo does not consume the current cart action',async()=>{
  const {send,watch,posts,trace}=await cartTrial();
  const first=await send('sync'), old=await send('check',first.Action);
  const cart=await send('review');assert.equal(cart.Undo,'Pears');assert.notEqual(cart.Action,old.Action);
  trace.length=0;const stale=watch('undo',old.Seq,old.Action);
  assert.equal(stale.State,'stale');assert.equal(stale.Action,undefined);assert.equal(trace.length,0);
  const result=await send('undo',cart.Action);
  assert.equal(result.Title,'Pears');assert.equal(result.Undo,undefined);
  assert.equal(posts.length,2);assert.equal(posts[1].url,base+trip+'/items/85/uncheck?format=json');
  assert.equal((await send('undo',cart.Action)).State,'stale');assert.equal(posts.length,2);
});
test('edit ineligible operation leaves the valid action usable',async()=>{
  const {send,posts}=await cartTrial();const p=await send('sync');
  assert.equal((await send('undo',p.Action)).State,'stale');assert.equal(posts.length,0);
  assert.equal((await send('check',p.Action)).Undo,'Pears');assert.equal(posts.length,1);
});
test('one acknowledged check targets the selected stable ID without a supporting GET',async()=>{
  const {send,sim,trace,posts}=await cartTrial();sim.items[1].restocks=[];
  const first=await send('sync'),bread=await send('next');assert.equal(bread.Group,'Bakery');
  assert.equal((await send('check',first.Action)).State,'stale');assert.equal(posts.length,0);
  const fresh=await send('sync');assert.equal(fresh.Title,bread.Title);trace.length=0;
  const p=await send('check',fresh.Action);
  assert.equal(posts.length,1);assert.equal(posts[0].url,base+trip+'/items/23/check?format=json');
  assert.deepEqual(trace,[['POST',trip+'/items/23/check']]);
  assert.equal(p.Title,'Oat milk');assert.equal(p.Progress,'2/4 here');assert.equal(p.Hint,'EDIT');
  assert.equal(p.Buzz,1);assert.equal(p.Undo,bread.Title);assert.notEqual(p.Action,fresh.Action);
  assert.equal((await send('check',fresh.Action)).State,'stale');assert.equal(posts.length,1);
  assert.equal((await send('review')).Title,'Carrots');assert.equal((await send('next')).Title,bread.Title);
});
test('local moves preserve known list order across duplicate names and window edges',async()=>{
  const c=await cartTrial();
  Object.assign(c.sim.session,{allStores:true,activeStoreId:null,stores:[{storeId:5},{storeId:6}]});
  c.sim.cart[0].storeId=null;
  c.sim.items=Array.from({length:12},(_,i)=>({...c.sim.items[0],id:501+i,name:'Fruit',quantity:String(i)}));
  const first=await c.send('sync'),old=aisle(first).rows;
  c.trace.length=0;
  const checked=await c.send('check',first.Action,old[7].ref);
  assert.equal(checked.Store,'Combined');assert.equal(checked.Progress,'2/13 here');
  assert.deepEqual(aisle(checked).rows.slice(0,7).map(r=>r.ref),old.slice(0,7).map(r=>r.ref));
  assert.equal(aisle(checked).selected.qty,'8');
  const restored=await c.send('undo',checked.Action),a=aisle(restored);
  assert.equal(a.selected.ref,old[7].ref);assert.equal(restored.Progress,'1/13 here');
  assert.deepEqual(a.rows.map(r=>r.qty),['5','6','7','8','9','10','11','0']);
  assert.deepEqual(c.trace,[['POST',trip+'/items/508/check'],['POST',trip+'/items/508/uncheck']]);
});
test('an unchecked row assigned to a different fixed store cannot receive an action',async()=>{
  const c=await cartTrial();c.sim.items[0].storeIds=[9];
  const p=await c.send('sync');assert.equal(p.State,'invalid');assert.ok(!p.Action);
  assert.equal((await c.send('check',p.Action)).State,'stale');assert.equal(c.posts.length,0);
});
test('returning and picking a pre-existing row keeps cart identity and order across a large window',async()=>{
  const c=await cartTrial();c.sim.cart[0].items=Array.from({length:12},(_,i)=>({...c.sim.cart[0].items[0],
    id:401+i,name:'Fruit',quantity:String(i)}));
  await c.send('sync');const p=await c.send('review'),old=aisle(p).rows;c.trace.length=0;
  const r=await c.send('return',p.Action,old[7].ref),after=aisle(r);
  assert.equal(r.Ref,old[7].ref);assert.equal(r.Buzz,1);assert.equal(after.total,11);
  assert.deepEqual(after.rows.slice(0,7).map(x=>x.ref),old.slice(0,7).map(x=>x.ref));assert.equal(after.selected.qty,'8');
  const list=await c.send('list');assert.equal(aisle(list).selected.qty,'7');assert.equal(list.Progress,'11/15 here');
  const next=await c.send('check',list.Action,aisle(list).selected.ref);assert.equal(next.Progress,'12/15 here');
  const restored=await c.send('review');assert.equal(aisle(restored).total,12);assert.equal(aisle(restored).selected.qty,'8');
  assert.deepEqual(c.trace,[['POST',trip+'/items/408/uncheck'],['POST',trip+'/items/408/check']]);
});
test('refresh places a returned pre-existing row in Pantry order without clearing a confirmed Undo',async()=>{
  const c=await cartTrial(),list=await c.send('sync');
  const check=await c.send('check',list.Action),cart=await c.send('review');
  const returned=await c.send('return',cart.Action,aisle(cart).selected.ref);
  assert.equal(returned.Buzz,1);assert.equal(returned.Undo,'Pears');
  const local=await c.send('list'),old=aisle(local);
  assert.equal(old.rows.at(-1).title,'Carrots');assert.equal(old.selected.ref,old.rows.at(-1).ref);
  c.trace.length=0;
  const fresh=await c.send('sync',undefined,old.selected.ref),server=aisle(fresh);
  assert.equal(server.rows[0].ref,old.selected.ref);assert.equal(server.selected.ref,old.selected.ref);
  assert.equal(fresh.Undo,'Pears');assert.notEqual(fresh.Action,local.Action);assert.ok(!fresh.Notice && !fresh.Buzz && !fresh.Ref);
  assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));
  assert.equal((await c.send('undo',local.Action)).State,'stale');c.trace.length=0;
  const undone=await c.send('undo',fresh.Action);
  assert.equal(aisle(undone).selected.ref,check.Ref);assert.equal(undone.Progress,'0/4 here');
  assert.deepEqual(c.trace,[['POST',trip+'/items/85/uncheck']]);
});
test('refresh adopts a changed cart order but keeps the last confirmed row as Undo',async()=>{
  const c=await cartTrial(),list=await c.send('sync');
  await c.send('check',list.Action);const cart=await c.send('review'),selected=aisle(cart).selected;
  c.sim.cart[0].items.reverse();const fresh=await c.send('sync',undefined,selected.ref);
  assert.deepEqual(aisle(fresh).rows.map(row=>row.title),['Pears','Carrots']);
  assert.equal(aisle(fresh).selected.ref,selected.ref);assert.equal(fresh.Undo,'Pears');
  assert.ok(!fresh.Notice && !fresh.Buzz && !fresh.Ref && fresh.Action!==cart.Action);
  assert.equal((await c.send('undo',cart.Action)).State,'stale');
  assert.equal((await c.send('undo',fresh.Action)).Title,'Pears');
  assert.equal(c.posts.at(-1).url,base+trip+'/items/85/uncheck?format=json');
});
test('explicit rejection restores the picked row locally without credit or retries',async()=>{
  const c=await cartTrial(),p=await c.send('sync'),pick=aisle(p).rows[1];
  c.sim.ignore=true;c.sim.response={text:async()=>envelope({success:false})};c.trace.length=0;
  const r=await c.send('check',p.Action,pick.ref);
  assert.equal(r.Notice,'rejected');assert.equal(aisle(r).selected.ref,pick.ref);assert.equal(r.Progress,p.Progress);
  assert.ok(r.Action && r.Action!==p.Action && !r.Buzz && !r.Ref && !r.Undo);
  assert.deepEqual(c.trace,[['POST',trip+'/items/23/check']]);
});
for(const op of ['check','return','undo'])test('a refused '+op+' leaves the confirmed duplicate-name Undo on its exact row',async()=>{
  const c=await cartTrial();
  for(const [i,row] of c.sim.items.slice(0,2).entries())Object.assign(row,{name:'Tomato',quantity:String(i+1)});
  const first=await c.send('sync'),[twin,chosen]=aisle(first).rows;
  const got=await c.send('check',first.Action,chosen.ref);assert.equal(got.Undo,'Tomato');
  const before=op==='return'?await c.send('review'):got;
  const pick=op==='check'?twin:op==='return'?aisle(before).rows[0]:undefined;
  if(op==='return')assert.equal(pick.title,'Carrots');
  c.sim.ignore=true;c.sim.response={text:async()=>envelope({success:false})};c.trace.length=0;
  const refused=await c.send(op,before.Action,pick?.ref);
  assert.equal(refused.Notice,'rejected');assert.equal(refused.State,before.State);
  assert.equal(refused.Progress,before.Progress);assert.ok(!refused.Buzz && !refused.Ref);
  if(pick)assert.equal(aisle(refused).selected.ref,pick.ref);
  assert.deepEqual(c.trace,[['POST',trip+'/items/'+{check:'85/check',return:'61/uncheck',undo:'23/uncheck'}[op]]]);
  assert.equal(refused.Undo,'Tomato');assert.ok(refused.Action && refused.Action!==before.Action);
  assert.equal((await c.send('undo',before.Action)).State,'stale');
  c.sim.ignore=false;c.sim.response=null;c.trace.length=0;
  const undone=await c.send('undo',refused.Action);
  assert.equal(aisle(undone).selected.ref,chosen.ref);assert.equal(undone.Qty,'2');assert.ok(!undone.Undo && !undone.Buzz);
  assert.deepEqual(c.trace,[['POST',trip+'/items/23/uncheck']]);
});
test('lost response without a server move resumes only from a new validated read, never credits the pick',async()=>{
  const c=await cartTrial(),p=await c.send('sync');c.trace.length=0;
  c.sim.ignore=true;c.sim.after=()=>{throw Error('lost response');};
  const r=await c.send('check',p.Action);
  assert.equal(r.Notice,'reconciled');assert.equal(r.Progress,p.Progress);assert.ok(r.Action && !r.Buzz && !r.Ref && !r.Undo);
  assert.deepEqual(c.trace,[['POST',trip+'/items/85/check'],...[identity,current,house+'/stores',house+'/categories',
    trip+'/items',trip+'/review',current,identity].map(path=>['GET',path])]);
  assert.equal((await c.send('check',p.Action)).State,'stale');assert.equal(c.posts.length,1);
  c.sim.ignore=false;c.sim.after=null;
  assert.equal((await c.send('check',r.Action,aisle(r).selected.ref)).Buzz,1);
});
test('a sequence at or behind the issued action cannot spend it',async()=>{
  const c=await cartTrial(),p=await c.send('sync'),ref=aisle(p).selected.ref;
  assert.equal(c.watch('check',p.Seq,p.Action,ref).State,'stale');
  assert.equal(c.watch('check',p.Seq-1,p.Action,ref).State,'stale');
  assert.equal(c.posts.length,0);
  assert.equal((await c.send('check',p.Action,ref)).Buzz,1);
});
test('the first sequence after the native wrap can spend a current action',async()=>{
  const c=await cartTrial();c.watch('sync',2147483647);await flush();const p=c.out.at(-1),ref=aisle(p).selected.ref;
  c.watch('check',1,p.Action,ref);await flush();const answer=c.out.at(-1);
  assert.equal(answer.Seq,1);assert.equal(answer.Buzz,1);assert.equal(answer.Ref,ref);assert.equal(c.posts.length,1);
  c.trace.length=0;const count=c.out.length;
  c.watch('sync',2147483647,'recover');await flush();assert.deepEqual(c.trace,[]);assert.equal(c.out.length,count);
  c.watch('sync',2,'recover');await flush();assert.equal(c.out.at(-1).Notice,'reconciled');
  assert.deepEqual(c.trace.map(x=>x[0]),Array(8).fill('GET'));
});
test('a positive POST reply at the request cutoff with suspended timers only reconciles',async()=>{
  const b=boot(!!process.env.BUNDLE);let clock=100;b.env.now=()=>clock;b.events.ready();await authorizeEdit(b);
  const c=await cartTrial(b),p=await c.send('sync');c.trace.length=0;
  let release;c.sim.after=()=>new Promise(r=>release=r);
  c.watch('check',601,p.Action);await flush();assert.equal(c.posts.length,1);
  clock+=8000;release();await flush();
  const answer=c.out.filter(x=>x.Seq===601);assert.equal(answer.length,1);
  assert.equal(answer[0].Notice,'reconciled');assert.ok(!answer[0].Buzz && !answer[0].Undo && !answer[0].Ref);
  assert.deepEqual(c.trace.map(x=>x[0]),['POST',...Array(8).fill('GET')]);
});
test('a matching OCS refusal is explicit; a redirect status is not a cart answer',async()=>{
  const rejection=JSON.stringify({ocs:{meta:{status:'failure',statuscode:409},data:null}});
  for(const kind of ['ocs','redirect']) {
    const c=await cartTrial(),p=await c.send('sync');c.trace.length=0;
    c.sim.ignore=true;c.sim.response=kind==='ocs'?{status:409,text:async()=>rejection}:{status:302};
    const result=await c.send('check',p.Action);
    assert.ok(!result.Buzz && !result.Undo && !result.Ref);
    assert.equal(kind==='ocs'?result.Notice:result.State,kind==='ocs'?'rejected':'blocked');
    assert.deepEqual(c.trace,[['POST',trip+'/items/85/check']]);
  }
});
test('edit own last undo from review refresh and completion restores exact item',async()=>{
  const {send,sim,posts}=await cartTrial();sim.items[0].restocks=[];
  let p=await send('sync');assert.ok(!p.Undo);
  assert.equal((await send('undo',p.Action)).State,'stale');assert.equal(posts.length,0);
  p=await send('sync');p=await send('check',p.Action);assert.equal(p.Undo,'Pears');
  p=await send('sync');assert.equal(p.Undo,'Pears');p=await send('review');assert.equal(p.Title,'Carrots');
  assert.equal(p.Undo,'Pears');const key=p.Action;p=await send('undo',key);
  assert.equal(p.Title,'Pears');assert.equal(p.Progress,'1/4 here');assert.ok(!p.Buzz && !p.Undo);
  assert.equal(posts[1].url,base+trip+'/items/85/uncheck?format=json');
  assert.equal((await send('undo',key)).State,'stale');assert.equal(posts.length,2);
  p=await send('sync');for(let i=0;i<3;i++){const title=p.Title;p=await send('check',p.Action);assert.equal(p.Undo,title);}
  assert.equal(p.State,'done');assert.equal(p.Buzz,1);p=await send('sync');assert.equal(p.Undo,'Oat milk');
  p=await send('undo',p.Action);assert.equal(p.Title,'Oat milk');assert.equal(p.Progress,'3/4 here');assert.ok(!p.Undo);
  assert.equal(posts.at(-1).url,base+trip+'/items/92/uncheck?format=json');
  assert.equal((await send('undo',p.Action)).State,'stale');assert.equal(posts.length,6);
});
test('refresh revokes Undo on observed row or label changes but ignores differing stock projections',async()=>{
  for(const change of [s=>s.cart[0].items.at(-1).name='Other',s=>s.cart[0].items.at(-1).storeIds=[],
    s=>s.cart[0].items.at(-1).updatedAt++,s=>s.cart[0].storeId=9,s=>s.items[0].quantity='changed',
    s=>s.cart[0].items.at(-1).checkedBy='else',s=>s.cart[0].items.pop(),s=>s.categories[0].name='New name',s=>s.extra=1]) {
    const c=await cartTrial();const a=await c.send('sync'),p=await c.send('check',a.Action);assert.equal(p.Undo,'Pears');
    change(c.sim);const now=await c.send('sync');assert.ok(!now.Undo,String(change));assert.equal(now.Notice,'changed');
    assert.equal((await c.send('undo',now.Action)).State,'stale');assert.equal(c.posts.length,1);
  }
  const c=await cartTrial(),p=await c.send('sync');await c.send('check',p.Action);
  c.sim.cart[0].items.at(-1).restock={newPreview:[1,2]};c.sim.items[0].restocks=[{newPreview:true}];
  const same=await c.send('sync');assert.equal(same.Undo,'Pears');assert.ok(!same.Notice && !same.Buzz);
});
test('malformed mutation acknowledgements and lost responses cannot credit a successful move',async()=>{
  for(const mode of ['empty','string','number','bad','meta','http','offline']) {
    const c=await cartTrial();const a=await c.send('sync');c.trace.length=0;
    if(mode==='empty'||mode==='string'||mode==='number')c.sim.response={text:async()=>envelope(
      mode==='empty'?{}:{success:mode==='string'?'true':1})};
    if(mode==='bad')c.sim.response={text:async()=>'invalid'};
    if(mode==='meta')c.sim.response={text:async()=>JSON.stringify({ocs:{meta:{status:'failure',statuscode:200},data:{success:true}}})};
    if(mode==='http')c.sim.response={status:500}; // Not a classified transient; 502 is covered separately.
    if(mode==='offline')c.sim.after=()=>{c.sim.status=503;throw Error('connection lost');};
    const p=await c.send('check',a.Action);
    assert.equal(p.State,mode==='offline'?'unknown':'item',mode);assert.ok(!p.Buzz && !p.Undo && !p.Ref);
    if(p.State==='item')assert.ok(p.Notice==='reconciled' && p.Action && p.Action!==a.Action);
    else assert.ok(!p.Action);
    assert.equal(c.posts.length,1);assert.deepEqual(c.trace.map(x=>x[0]),['POST',...Array(mode==='offline'?1:8).fill('GET')]);
    c.sim.status=200;const r=await c.send('sync');assert.ok(r.Action && !r.Undo && !r.Buzz,mode);
    assert.equal((await c.send('check',a.Action)).State,'stale');assert.equal(c.posts.length,1);
  }
});
test('shopping sign-in grants only after watch approval; no writes until a deliberate pick',async()=>{
  const b=await openSettings(),{get,page:ui,ask,watch,approve,replies,env}=b;
  for(const stale of ['approve','approveEdit']) assert.equal(watch(stale,1,ask.Token).State,'stale');
  await b.proceed();assert.equal(replies.at(-1),'waiting');assert.ok(get('credentials').hidden);
  assert.equal(ui.calls.length,2);await approve();assert.equal(replies.at(-1),'allowedSave');
  assert.equal(watch('approveCart',2,ask.Token).State,'stale');
  const input=consent();get('login').value=input.login;get('pass').value=input.pass;
  await flush();assert.ok(!ui.calls.some(([,m])=>m.op==='connectSave'));
  const map=new Map();env.localStorage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};
  const {send,posts,trace}=await cartTrial(b);
  get('connect').onclick();await flush();assert.equal(b.out.at(-1).State,'linked');
  assert.equal(get('pass').value,'');assert.equal(get('login').value,'');
  assert.equal(env.calls.length,1);assert.ok(env.calls.every(c=>c.options.method==='GET' && !c.options.headers.Authorization));
  assert.ok(replies.every(x=>/^verifiedSave:[0-9A-F]{8}$|^(?:allowedSave|acceptedSave|waiting)$/.test(x)));
  assert.equal(trace.length,8);assert.ok(trace.every(([method])=>method==='GET'));assert.equal(map.size,1);
  assert.equal(await b.config(ui.calls.at(-1)[1]),'blocked');
  const page=await send('sync');assert.equal(posts.length,0);
  const p=await send('check',page.Action);assert.equal(p.Undo,'Pears');assert.equal(p.Buzz,1);
  assert.equal((await send('undo',p.Action)).Title,'Pears');assert.equal(posts.length,2);
  for(const [i,action] of ['check','uncheck'].entries()) {
    assert.equal(posts[i].url,base+trip+'/items/85/'+action+'?format=json');
    const opt=posts[i].opt;assert.equal(opt.method,'POST');assert.equal(opt.body,undefined);
    assert.ok(opt.headers.Authorization);assert.equal(opt.redirect,'error');assert.equal(opt.credentials,'omit');
  }
});
test('observing a new account, trip, owner or route, or missing caller, revokes the old action',async()=>{
  for(const [code,change] of [['replaced',s=>s.session.id++],['auth',s=>s.session.memberIds=['peer']],
    ['replaced',s=>{s.session.userId='peer';s.session.memberIds.push('peer')}],['closed',s=>s.session=null],
    ['replaced',s=>{s.session.activeStoreId=6;s.session.stores=[{storeId:6}]}],['auth',s=>s.account='else']]) {
    const c=await cartTrial(),p=await c.send('sync');change(c.sim);
    const fresh=await c.send('sync');assert.equal(fresh.State,code);assert.ok(!fresh.Action && !fresh.Buzz && !fresh.Undo);
    assert.equal((await c.send('check',p.Action,aisle(p).selected.ref)).State,'setup');assert.equal(c.posts.length,0);
  }
});
test('edit delayed post duplicate restart cancellation expiry and lost reply do not replay',async()=>{
  const prev=await cartTrial(),old=(await prev.send('sync')).Action;
  for(const mode of ['cancel','timeout','expired','drop','reply']) {
    const c=await cartTrial();const event=c.out.find(x=>x.State==='confirmCart').Token;
    await c.send('sync');assert.equal((await c.send('check',old)).State,'stale');assert.equal(c.posts.length,0);
    const a=await c.send('sync');let finish;
    c.sim.after=()=>new Promise(r=>finish=r);
    c.watch('check',500,a.Action);await flush();assert.equal(c.posts.length,1);
    assert.equal((await c.send('check',a.Action)).State,'busy');assert.equal((await c.send('sync')).State,'busy');
    const timer=(ms,i=0)=>[...c.timers].filter(x=>x[1]===ms)[i][0]();
    if(mode==='cancel')assert.equal(c.watch('cancel',504,event).State,'setup');
    if(mode==='timeout')timer(8000);
    if(mode==='expired')timer(MAX_ACCESS_MS);
    if(mode==='drop')timer(8000,1);
    if(mode!=='reply')assert.ok(c.posts[0].opt.signal.aborted);
    finish();await flush();const replies=c.out.filter(x=>x.Seq===500);
    if(mode==='cancel'||mode==='expired')assert.equal(replies.length,0);
    else if(mode==='reply') {assert.equal(replies[0].Buzz,1);assert.equal((await c.send('sync')).Undo,'Pears');}
    else {assert.equal(replies.length,1);assert.equal(replies[0].Notice,'reconciled');assert.ok(!replies[0].Buzz && !replies[0].Undo && replies[0].Action);}
    await c.send('check',a.Action);assert.equal(c.posts.length,1);
  }
});
test('edit rejects impossible remaining count on authoritative refresh and handles nullable store projections',async()=>{
  const c=await cartTrial(),p=await c.send('sync');c.sim.extra=-3;
  const bad=await c.send('sync');assert.equal(bad.State,'invalid');assert.ok(!bad.Action);
  assert.equal((await c.send('check',p.Action,aisle(p).selected.ref)).State,'stale');assert.equal(c.posts.length,0);
  for(const allStores of [true,false]) {
    const e=await cartTrial();Object.assign(e.sim.session,{allStores,activeStoreId:null,stores:allStores?[{storeId:5},{storeId:6}]:[]});
    e.sim.cart[0].storeId=null;
    const a=await e.send('sync');e.trace.length=0;const b=await e.send('check',a.Action);
    assert.equal(b.Store,allStores?'Combined':'Any store');assert.equal(b.Buzz,1);assert.equal(b.Undo,'Pears');
    assert.equal((await e.send('undo',b.Action)).Title,'Pears');assert.deepEqual(e.trace.map(x=>x[0]),['POST','POST']);
  }
});
test('phone rejects legacy read grants at verification and proceed, with no credential handoff',async()=>{
  for(const response of ['verified:ABCDEF01','verifiedEdit:ABCDEF01','allowed','allowedEdit','allowedSave ','verifiedSave:bad']) {
    const ui=settings({},async m=>m.op==='verify' && response.startsWith('allowed')?'verifiedSave:ABCDEF01':response);
    const {get}=ui;ui.event.ready({target:'pkjs'});await flush();get('base').value=base;get('verify').onclick();await flush();
    get('proceed').onclick();await flush();get('connect').onclick();await flush();
    assert.ok(get('credentials').hidden && get('access').disabled && get('proceed').disabled);
    assert.ok(!ui.calls.some(([,m])=>m.op==='connectSave'));assert.equal(get('code').textContent,'');
  }
});
test('write denial or untrusted URL ends access; a lost uncheck revalidates before offering an action',async()=>{
  for(const kind of ['redirect','forbidden','ocsDenied','lostUncheck','replaced','revoked']) {
    const c=await cartTrial();const a=await c.send('sync');const b=await c.send('check',a.Action);
    if(kind==='redirect')c.sim.response={redirected:true,url:'https://other.invalid/'};
    if(kind==='forbidden')c.sim.response={status:403};
    if(kind==='ocsDenied')c.sim.response={text:async()=>JSON.stringify({ocs:{meta:{status:'failure',statuscode:403},data:{success:true}}})};
    if(kind==='lostUncheck')c.sim.after=()=>{throw Error('dropped');};
    if(kind==='replaced')c.sim.after=()=>{c.sim.session.id++;throw Error('dropped');};
    if(kind==='revoked')c.sim.after=()=>{c.sim.session.memberIds=['peer'];throw Error('dropped');};
    const p=await c.send('undo',b.Action);assert.equal(c.posts.length,2);
    assert.ok(!p.Buzz && !p.Undo && !p.Ref);
    assert.equal(p.State,({redirect:'blocked',forbidden:'auth',ocsDenied:'auth',lostUncheck:'item',replaced:'replaced',revoked:'auth'})[kind]);
    const r=await c.send('sync');if(kind==='lostUncheck') assert.ok(p.Notice==='reconciled' && r.Action && r.Title==='Pears');
    else assert.equal(r.State,'setup');
    assert.equal(c.posts.length,2);assert.ok(c.posts.every(x=>x.url.startsWith(base+trip+'/items/85/')));
  }
});
function aisle(page) {
  assert.equal(typeof page.Rows,'string','bounded aisle required');
  const [header,...lines]=page.Rows.split('\n');
  const [scope,pos,total]=header.split('\t');
  assert.match(scope,/^[a-z0-9-]{1,48}$/);
  const rows=lines.map(line=>{
    const [tag,group,title,qty,store]=line.split('\t');
    assert.match(tag,/^[bcBC][a-f0-9]{8}$/);
    return {ref:scope+':'+tag.slice(1),join:tag[0].toLowerCase()==='c',blocked:/^[BC]/.test(tag),group,title,qty,store};
  });
  return {rows,scope,pos:+pos,total:+total,selected:rows[pos]};
}
test('aisle follows contiguous category IDs and preserves selected row on READ ONLY',async()=>{
  const {cfg,send,env}=app(),f=forms();await cfg.stage(f);await cfg(f.join);
  const t=await testTrip();env.fetch=t.env.fetch;
  t.sim.categories[1].name='Produce';
  t.sim.items=Array.from({length:25},(_,i)=>({...t.sim.items[0],id:920183741+i,
    name:'Item '+i,quantity:i===1?null:'1\tkg',categoryId:i===2?11:10}));
  const first=aisle(await send('sync'));
  assert.equal(first.rows.length,8);assert.equal(first.total,25);
  assert.equal(first.selected.title,'Item 0');assert.equal(first.selected.qty,'1 kg');
  assert.equal(first.rows[1].qty,'');assert.deepEqual(first.rows.slice(0,5).map(x=>x.join),[false,true,false,false,true]);
  const tail=aisle(await send('prev'));
  assert.equal(tail.pos,2);assert.equal(tail.selected.title,'Item 24');
  assert.deepEqual(tail.rows[3],first.selected);assert.ok(!JSON.stringify(tail).includes('920183741'));
  const cart=await send('review');assert.equal(aisle(cart).selected.store,cart.Store);
  assert.notEqual(aisle(cart).scope,first.scope);assert.ok(!cart.Action);
  assert.equal((await send('return')).State,'stale');assert.equal(t.calls.length,8);
});
test('EDIT confirms exact scoped refs, not repeated labels, across three fresh actions',async()=>{
  const c=await cartTrial();c.sim.items.forEach(x=>{x.name='Same';x.quantity='1';x.categoryId=10;});
  let page=await c.send('sync');const {rows}=aisle(page);
  assert.equal(new Set(rows.map(x=>x.ref)).size,3);
  for(const row of rows) {
    assert.equal(aisle(page).selected.ref,row.ref);
    const action=page.Action;page=await c.send('check',action);
    assert.equal(page.Ref,row.ref);assert.equal(page.Buzz,1);assert.notEqual(page.Action,action);
  }
  assert.equal(page.State,'done');assert.ok(!page.Rows);assert.equal(page.Undo,'Same');
  assert.deepEqual(c.posts.map(x=>x.url),[85,23,92].map(id=>base+trip+'/items/'+id+'/check?format=json'));
  const restored=await c.send('undo',page.Action);assert.equal(aisle(restored).selected.ref,rows[2].ref);
  assert.notEqual(aisle(await (await cartTrial()).send('sync')).scope,aisle(restored).scope);
});
test('check requires both current action and issued scoped ref',async()=>{
  const c=await cartTrial();
  for(const [b,page] of [[c,await c.send('sync')]]) {
    const {rows}=aisle(page);const token=page.Action||page.Token;
    for(const Ref of [null,'','other:00000001',aisle(page).scope+':deadbeef']) {
      b.watch('check',page.Seq+1,token,Ref);await flush();assert.equal(b.out.at(-1).State,'stale');
    }
    assert.equal(c.posts.length,0);b.watch('check',page.Seq+2,token,rows[0].ref);await flush();
    assert.equal(b.out.at(-1).Ref,rows[0].ref);c.posts.length=0;
  }
});
test('EDIT bind skipped picks and named undo to explicit refs, not phone cursor',async()=>{
  const c=await cartTrial();
  for(const [b,page] of [[c,await c.send('sync')]]) {
    const {rows}=aisle(page), token=page.Action||page.Token;
    const send=async(op,n,key,ref)=>{b.watch(op,n,key,ref);await flush();return b.out.at(-1);};
    const first=await send('check',100,token,rows[0].ref);
    const second=await send('check',101,first.Action||first.Token,rows[2].ref);
    assert.equal(second.Ref,rows[2].ref);assert.equal(second.Undo,rows[2].title);
    assert.ok(aisle(second).rows.some(x=>x.ref===rows[1].ref));
    assert.equal((await send('check',102,first.Action||first.Token,rows[1].ref)).State,'stale');
    const restored=await send('undo',103,second.Action||second.Token);
    assert.equal(aisle(restored).selected.ref,rows[2].ref);
  }
  assert.deepEqual(c.posts.map(x=>x.url),['85/check','92/check','92/uncheck'].map(path=>base+trip+'/items/'+path+'?format=json'));
});
test('window edges page from local focus, invalidate old tokens and never accept out-of-window refs',async()=>{
  const c=await cartTrial();c.sim.items=Array.from({length:25},(_,i)=>({...c.sim.items[0],id:501+i,name:'Row '+i}));
  const p=await c.send('sync'),old=aisle(p).rows;const calls=c.trace.length;
  const next=await c.send('next',p.Action,old[7].ref);assert.equal(next.Title,'Row 8');
  const rows=aisle(next).rows;
  assert.equal((await c.send('check',next.Action,old[0].ref)).State,'stale');
  assert.equal((await c.send('check',p.Action,rows[0].ref)).State,'stale');
  assert.equal(c.posts.length,0);assert.equal(c.trace.length,calls);
  const back=await c.send('prev',next.Action,rows[0].ref);assert.equal(back.Title,'Row 5');
  const current=aisle(back).rows;
  const picked=await c.send('check',back.Action,current[7].ref);
  assert.equal(picked.Ref,current[7].ref);assert.equal(picked.Undo,current[7].title);
  assert.deepEqual(aisle(picked).rows.slice(0,7).map(x=>x.ref),current.slice(0,7).map(x=>x.ref));
  assert.equal((await c.send('check',picked.Action,current[0].ref)).Ref,current[0].ref);
  assert.equal(c.posts.length,2);
});
test('wire budget includes eight maximal UTF-8 rows, undo and fresh action',async t=>{
  const c=await cartTrial();c.sim.stores[0].name='é'.repeat(20);c.sim.categories[0].name='G'.repeat(40);
  c.sim.items=Array.from({length:10},(_,i)=>({...c.sim.items[0],id:99+i,
    name:'é'.repeat(24),quantity:'Q'.repeat(40)}));
  const page=await c.send('check',(await c.send('sync')).Action);
  assert.equal(aisle(page).rows.length,8);
  const bytes=obj=>1+Object.values(obj).reduce((n,x)=>n+7+(typeof x==='number'?4:1+Buffer.byteLength(x)),0);
  const scope='z'.repeat(48),ref=scope+':ffffffff';
  const upper=bytes({...page,Notice:'reconciled',Rows:page.Rows.replace(/^[^\n]+/,scope+'\t2\t4294967295'),
    Progress:'4294967295/8589934590 here',Ref:ref,Token:scope,Launch:2147483647});
  const out=bytes({Op:'check',Seq:1,Token:scope,Ref:ref});
  t.diagnostic(`actual ${bytes(page)}; conservative ${upper} in / ${out} out`);
  const limits=fs.readFileSync('src/c/main.c','utf8').match(/app_message_open\((\d+), *(\d+)\)/);
  assert.ok(upper<=Number(limits[1]) && out<=Number(limits[2]));
  assert.deepEqual(require('../package.json').pebble.messageKeys.slice(13),['Rows','Ref','Notice','Route','Shared','DetailPage','Article','Launch']);
  const recoverMax=bytes({Op:'sync',Seq:2147483647,Token:'recover',Ref:ref,Launch:2147483647});
  t.diagnostic(`tagged recovery max ${recoverMax} out`);assert.ok(recoverMax<=Number(limits[2]));
  const c2=await cartTrial();c2.sim.stores[0].name='é'.repeat(20);c2.sim.categories[0].name='G'.repeat(40);
  const full={...c2.sim.items[0],name:'é'.repeat(24),quantity:'Q'.repeat(40)};
  c2.sim.cart[0].items=Array.from({length:10},(_,i)=>({...full,id:501+i}));
  c2.sim.items=[full];await c2.send('check',(await c2.send('sync')).Action);
  const cart=await c2.send('review'),reply=await c2.send('return',cart.Action,aisle(cart).rows[6].ref);
  assert.equal(aisle(reply).rows.length,8);assert.ok(reply.Undo && reply.Buzz && reply.Action && reply.Ref);
  const cartMax=bytes({...reply,Route:'yes',Shared:'yes',Launch:2147483647,Rows:reply.Rows.replace(/^[^\n]+/,scope+'\t7\t4294967295'),
    Progress:'Cart 4294967295/4294967295',Ref:ref,Token:MAX_ACCESS_SECONDS});
  const returnMax=bytes({Op:'return',Seq:1,Token:scope,Ref:ref});
  const enterMax=bytes({Op:'stores',Seq:1,Token:scope,Ref:ref});
  const pickMax=bytes({Op:'switchStore',Seq:1,Token:'f'.repeat(32),Ref:'f'.repeat(32)});
  const pickerMax=bytes({State:'stores',Seq:1,Token:MAX_ACCESS_SECONDS,Title:'T'.repeat(48),Store:'S'.repeat(40),
    Progress:'4294967295/4294967295',Hint:'EDIT',Route:'current',Shared:'yes',Action:'f'.repeat(32),Ref:'f'.repeat(32)});
  const confirmMax=bytes({State:'returnConfirm',Seq:1,Token:MAX_ACCESS_SECONDS,Title:'T'.repeat(48),Store:'S'.repeat(40),
    Qty:'Q'.repeat(40),Hint:'EDIT',Shared:'yes',Action:'f'.repeat(32),Ref:ref});
  const confirmOut=bytes({Op:'returnYes',Seq:1,Token:'f'.repeat(32),Ref:ref});
  t.diagnostic(`cart actual ${bytes(reply)}; conservative ${cartMax} in / ${returnMax} out`);
  assert.ok(Math.max(cartMax,pickerMax,confirmMax)<=Number(limits[1]) && Math.max(returnMax,enterMax,pickMax,confirmOut)<=Number(limits[2]));
});
test('legacy EDIT cannot grant selected returns; new approval and copy cover cart returns',async()=>{
  const b=boot(!!process.env.BUNDLE);b.events.ready();
  assert.equal(await b.config({...forms().check,edit:true}),'blocked');
  assert.match(fs.readFileSync('settings.html','utf8'),/return selected cart items/i);
  await authorizeEdit(b);
});
test('cart window binds distinct refs, store labels and denies cross-list checks',async()=>{
  const c=await cartTrial(),p=await c.send('sync'),got=await c.send('check',p.Action);
  const cart=await c.send('review'),{rows}=aisle(cart);
  assert.deepEqual(rows.map(r=>[r.title,r.store,r.blocked]),[['Carrots','Market',false],['Pears','Market',false]]);
  assert.notEqual(rows[1].ref,got.Ref);assert.equal(cart.Progress,'Cart 1/2');
  assert.equal((await c.send('check',cart.Action,rows[1].ref)).State,'stale');
  assert.equal((await c.send('undo',cart.Action)).Title,'Pears');
});
test('selected return is independent of Undo in EDIT; stale and cross-view refs fail',async()=>{
  const c=await cartTrial();
  for(const [b,p] of [[c,await c.send('sync')]]) {
    let seq=500;
    const send=async(op,page,ref)=>{b.watch(op,++seq,page.Action||page.Token,ref);await flush();return b.out.at(-1);};
    const got=await send('check',p,aisle(p).selected.ref),cart=await send('review',got);
    const {rows}=aisle(cart);assert.equal(rows[0].title,'Carrots');
    assert.equal((await send('return',got,rows[0].ref)).State,'stale');
    assert.equal((await send('return',cart,got.Ref)).State,'stale');
    const result=await send('return',cart,rows[0].ref);
    assert.equal(result.Ref,rows[0].ref);assert.equal(result.Buzz,1);assert.equal(result.Undo,'Pears');
    assert.equal(aisle(result).selected.title,'Pears');assert.equal(result.Progress,'Cart 1/1');
    assert.equal((await send('return',cart,rows[1].ref)).State,'stale');
    const undone=await send('undo',result);assert.equal(undone.Title,'Pears');
    assert.ok(aisle(undone).rows.some(x=>x.title==='Carrots'));
    assert.equal((await send('review',undone)).State,'empty');
  }
  assert.deepEqual(c.posts.map(x=>x.url),['85/check','61/uncheck','85/uncheck'].map(path=>base+trip+'/items/'+path+'?format=json'));
});
test('selected return acknowledges only an eligible issued row and the positive POST result',async()=>{
  for(const kind of ['foreign','other store','lost','missing','collateral','ok']) {
    const c=await cartTrial(),row=c.sim.cart[0].items[0];
    if(kind==='foreign')row.checkedBy='other';
    if(kind==='other store')c.sim.cart[0].storeId=9;
    await c.send('sync');const page=await c.send('review'),selected=aisle(page).selected;
    if(kind==='lost')c.sim.after=()=>{throw Error('offline');};
    if(kind==='missing'){c.sim.ignore=true;c.sim.response={text:async()=>envelope({})};}
    if(kind==='collateral')c.sim.after=()=>{c.sim.items[1].quantity='changed';};
    c.trace.length=0;const r=await c.send('return',page.Action,selected.ref);
    const expected={foreign:'stale','other store':'stale',ok:'empty',lost:'empty',collateral:'empty',missing:'cart'}[kind];
    assert.equal(r.State,expected,kind);assert.equal(selected.blocked,expected==='stale');
    assert.equal(c.posts.length,Number(expected!=='stale'));
    if(kind==='ok'||kind==='collateral'){assert.equal(r.Ref,selected.ref);assert.equal(r.Buzz,1);assert.equal(c.trace.length,1);}
    else if(expected!=='stale')assert.ok(r.Notice==='reconciled' && !r.Buzz && !r.Undo && !r.Ref);
    else assert.ok(!r.Buzz && !r.Ref && !r.Action);
    const count=c.posts.length;await c.send('return',page.Action,selected.ref);assert.equal(c.posts.length,count);
    if(kind==='collateral')assert.equal((await c.send('sync')).Notice,'changed');
  }
});
test('cart returns reject conflicting assignments and ambiguous IDs; refresh invalidates prior eligibility',async()=>{
  for(const kind of ['assignment','ambiguous','changed order','other owner','changed store','duplicate']) {
    const c=await cartTrial(),row=c.sim.cart[0].items[0];
    if(kind==='assignment')row.storeIds=[9];
    if(kind==='ambiguous')row.checkedBy={id:c.sim.account};
    await c.send('sync');const p=await c.send('review'),pick=aisle(p).selected;
    if(kind==='duplicate')c.sim.items.push({...row});
    if(kind==='changed order')c.sim.items.reverse();
    if(kind==='other owner')c.sim.session.userId='peer';
    if(kind==='changed store'){c.sim.session.stores[0].storeId=9;c.sim.session.activeStoreId=9;}
    if(kind==='assignment' || kind==='ambiguous')assert.ok(pick.blocked,kind);
    else {
      const refreshed=await c.send('sync',undefined,pick.ref);
      if(kind==='changed order')assert.ok(!refreshed.Notice && refreshed.Action && refreshed.Action!==p.Action);
      else assert.ok(!refreshed.Action,kind);
    }
    const answer=await c.send('return',p.Action,pick.ref);
    assert.equal(c.posts.length,0,kind);assert.ok(!answer.Action && !answer.Buzz && !answer.Undo && !answer.Ref,kind);
  }
});
