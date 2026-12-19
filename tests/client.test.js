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
function settings(input={},send=()=>Promise.resolve('verifiedEdit:'+proof().slice(0,8).toUpperCase()),probe=async()=>'none') {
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
  const html=fs.existsSync('settings.html')?fs.readFileSync('settings.html','utf8'):'';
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
  const ui=settings({},m=>Promise.resolve(m.op==='verify'?'verifiedEdit:'+proof().slice(0,8).toUpperCase():m.op==='proceed'?'allowedEdit':m.op==='connect'?'linked':'disconnected'));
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
    events.appmessage({payload:{Op,Seq,Token,Ref}});return out.at(-1);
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
  assert.equal(watch('sync').State,'setup');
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
  assert.deepEqual(out.at(-1),{Seq:6,State:'auth'});
  assert.equal(watch('sync',7).State,'setup');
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
  const operations = storage.match(/store\(\)\.\w+\([^)]*\)/g);
  assert.deepEqual(operations,['getItem(key)','setItem(key,raw)','getItem(key)','getItem(key)','getItem(key)','removeItem(key)','getItem(key)'].map(op=>'store().'+op));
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
  assert.equal((js.match(/['"]POST['"]/g)||[]).length,1);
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
  get('connect').onclick();get('connect').onclick();await flush();stage('finish');
  assert.equal(page.calls.filter(([,m])=>m.op==='connect').length,1);
  assert.match(get('status').textContent,/watch/i);assert.doesNotMatch(get('status').textContent,/signed in|connected|success/i);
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
test('lost sign-in or disconnect replies never claim success or strand the page',async()=>{
  for(const op of ['connect','disconnect'])for(const way of ['reject','silent']){
    let late;
    const p=settings({},m=>m.op===op ? (way==='reject'?Promise.reject(Error('lost')):new Promise(r=>late=r)) :
      Promise.resolve(m.op==='verify'?'verifiedEdit:ABCDEF01':'allowedEdit'));
    const {get,event,timers}=p;event.ready({target:'pkjs'});await flush();
    if(op==='connect') {
      get('base').value=base;get('verify').onclick();await flush();
      get('proceed').onclick();await flush();
      const input=consent();get('login').value=input.login;get('pass').value=input.pass;
    }
    get(op).onclick();await flush();
    if(way==='silent') {
      assert.equal(timers.size,1);const [expire,ms]=[...timers][0];assert.ok(ms<=20000);expire();
      late(op==='connect'?'linked':'disconnected');await flush();
    }
    assert.ok(!get('disconnect').disabled && get('credentials').hidden && get('finish').hidden);
    assert.ok(get('server').hidden && get('verify').disabled,'disconnect before another sign-in');
    assert.equal(get('pass').value,'');assert.equal(get('login').value,'');
    assert.match(get('status').textContent,op==='connect'?/watch.*disconnect/i:/disconnect.*again/i);
    assert.doesNotMatch(get('status').textContent,/disconnected|signed in/i);
    assert.equal(p.calls.filter(([,m])=>m.op===op).length,1);
  }
});
test('phone retry focuses each new step and cannot inherit an old approval timer',async()=>{
  const {get,event,timers,calls}=settings({},async m=>m.op==='verify'?'verifiedEdit:ABCDEF01':'disconnected'),titles=[];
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
  for(const phase of ['verify','proceed','connect']) {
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
      if(phase==='connect') {
        const input=consent();get('login').value=input.login;get('pass').value=input.pass;get('connect').onclick();await flush();
      }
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
      if(m.op==='verify'){now+=edge==='verify'?120000:6000;return 'verifiedEdit:1234ABCD';}
      if(m.op==='proceed'){if(edge==='proceed')now+=114000;return 'allowedEdit';}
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
    assert.ok(!ui.calls.some(([,m])=>m.op==='connect'));assert.equal(ui.calls.at(-1)[1].op,'abandon');
  }
});
test('malformed sign-in acknowledgement is uncertain until a confirmed disconnect',async()=>{
  const ui=settings({},async m=>({verify:'verifiedEdit:1234ABCD',proceed:'allowedEdit',connect:'unexpected',disconnect:'disconnected'})[m.op]);
  const {get}=ui;ui.event.ready({target:'pkjs'});await flush();get('base').value=base;get('verify').onclick();await flush();
  get('proceed').onclick();await flush();const input=consent();get('login').value=input.login;get('pass').value=input.pass;
  get('connect').onclick();await flush();assert.ok(get('server').hidden && get('finish').hidden && get('verify').disabled);
  assert.match(get('status').textContent,/watch.*disconnect/i);assert.equal(get('pass').value,'');
  get('disconnect').onclick();await flush();assert.ok(!get('server').hidden && !get('verify').disabled);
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
// Retain the actual settings script while replacing the PKJS controller,
// as in pantry-upgrade/upgrade.cjs. Simulates lifecycle, not Android.
for(const kind of ['cold','expiry','suspended expiry','denied','warm','watch disconnect'])test('retained receipt: '+kind,async()=>{
  let now=1000;
  const runtime=()=>{const x=boot(!!process.env.BUNDLE);x.env.now=()=>now;x.events.ready();return x;};
  let b=runtime();const config=m=>b.config(m),page=settings({},config,config),{event,get}=page;
  const click=async id=>{assert.equal(get(id).disabled,false,id);get(id).onclick();await flush();};
  async function link(){
    get('base').value=base;await click('verify');const prompt=b.out.at(-1);
    assert.equal(prompt.State,'confirmCart');assert.equal(b.watch('approveCart',20,prompt.Token).State,'approvedCart');
    await click('proceed');const input=consent();get('login').value=input.login;get('pass').value=input.pass;
    get('connect').onclick();await flush();assert.equal(get('title').textContent,'Sign-in sent');
    assert.equal(get('login').value,'');assert.equal(get('pass').value,'');
  }
  event.ready({target:'pkjs'});await flush();await link();
  const network=b.env.fetch,c=await cartTrial(b);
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
  const n=c.trace.length,requests=b.env.calls.length;page.document.visibilityState='hidden';event.visibilitychange?.();
  page.document.visibilityState='visible';event.visibilitychange?.();event.pageshow?.();await flush();
  assert.equal(c.trace.length,n);assert.equal(b.env.calls.length,requests);
  assert.deepEqual(page.calls.map(([,m])=>m.op),['verify','proceed','connect']);
  if(kind==='warm'){
    assert.match(get('title').textContent,/temporary/i);assert.match(get('status').textContent,/refresh/i);
    assert.ok(get('server').hidden && get('verify').disabled);
    b.watch('sync',1);await flush();assert.equal(b.out.at(-1).State,'item');assert.equal(b.out.at(-1).Token,MAX_ACCESS_SECONDS-60);
  }else{
    assert.ok(get('finish').hidden && !get('server').hidden && !get('verify').disabled,'stale finish must offer fresh sign-in');
    assert.match(get('status').textContent,/no .*session/i);
    if(kind!=='cold')b.env.fetch=network;
    await link();const again=await cartTrial(b),before=b.out.length;
    again.watch('sync',42);await flush();
    assert.deepEqual(b.out.slice(before).map(x=>[x.Seq,x.State]),[[42,'item']]);
    assert.equal(again.trace.length,8);
    assert.deepEqual(page.calls.map(([,m])=>m.op),['verify','proceed','connect','verify','proceed','connect']);
  }
  assert.deepEqual(page.checks,[['pkjs',{op:'status'}],['pkjs',{op:'status'}]]);
  assert.ok(page.calls.filter(([,m])=>m.op==='verify').every(([,m])=>m.idle===true));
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
  assert.ok(!p.get('server').hidden && !p.get('verify').disabled);assert.match(p.get('status').textContent,/no temporary session/i);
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
    const p=settings({},async m=>m.op==='verify'?'verifiedEdit:1234ABCD':'disconnected',()=>new Promise(r=>pending.push(r)));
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
  for(const op of ['approval','credentials','connect','disconnect']){
    let late;const p=settings({},m=>m.op===op?new Promise(r=>late=r):Promise.resolve(m.op==='verify'?'verifiedEdit:ABCD1234':'allowedEdit'));
    const {get,event}=p;event.ready({target:'pkjs'});await flush();
    if(op==='disconnect')get('disconnect').onclick();
    else {
      get('base').value=base;get('verify').onclick();await flush();
      if(op!=='approval'){
        get('proceed').onclick();await flush();const credentials=consent();get('login').value=credentials.login;get('pass').value=credentials.pass;
        if(op==='connect')get('connect').onclick();
      }
    }
    event.ready({target:'pkjs'});event.visibilitychange();get('check').onclick();assert.equal(p.checks.length,1);
    event.pagehide();event.pageshow({persisted:true});await flush();
    assert.equal(get('login').value,'');assert.equal(get('pass').value,'');assert.equal(get('code').textContent,'');
    assert.ok(get('credentials').hidden && get('access').disabled && !get('disconnect').disabled);
    if(late){
      late(op==='connect'?'linked':'disconnected');await flush();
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
    assert.equal(await config({...grant,op:'connect',...input,editConsent:true,returns:true}),'blocked',mode);
    assert.equal(env.calls.length,1);
  }
  let release;
  const ui=settings({},m=>m.op==='verify'?new Promise(r=>release=r):Promise.resolve('disconnected'));
  ui.event.ready({target:'pkjs'});await flush();ui.get('base').value=base;ui.get('verify').onclick();ui.get('disconnect').onclick();
  release('verifiedEdit:'+proof().slice(0,8).toUpperCase());await flush();assert.equal(ui.get('proceed').disabled,true);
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
  tripData.sim.session.activeStoreId=12;tripData.sim.session.stores.push({storeId:12});
  watch('sync',7);await flush();assert.deepEqual(out.at(-1),{Seq:7,State:'replaced'});
  assert.equal(watch('next',8).State,'stale');
  tripData.sim.status=401;watch('sync',9);await flush();assert.equal(out.at(-1).State,'auth');
  assert.equal(watch('sync',10).State,'setup');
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
    const {watch,get,approve,env,out,timers,config}=await openSettings();await approve();
    const input=consent();get('login').value=input.login;get('pass').value=input.pass;
    get('connect').onclick();await flush();assert.equal(out.at(-1).State,'linked');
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
    const {get,approve,ask,watch,env,config,timers,out}=await openSettings();
    await approve();const submit=()=>{
      const input=consent();get('login').value=input.login;get('pass').value=input.pass;
      get('connect').onclick();
    };
    if(order==='before') assert.equal(watch('cancel',2,ask.Token).State,'setup');
    submit();await flush();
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
  c.sim.items.reverse();const current=await c.send('sync');assert.ok(current.Action && !current.Undo);
  assert.equal((await c.send('undo',added.Action)).State,'stale');assert.equal(c.posts.length,1);
});
test('stale scoped check, return and named Undo never retarget after reorder or item changes',async()=>{
  for(const op of ['check','return','undo']) {
    const c=await cartTrial();let p=await c.send('sync');
    if(op==='undo')p=await c.send('check',p.Action);
    if(op==='return')p=await c.send('review');
    const pick=aisle(p).rows.at(-1),count=c.posts.length;
    c.sim.items.reverse();c.sim.cart[0].items[0].quantity='new';
    const fresh=await c.send(op,p.Action,op==='undo'?undefined:pick.ref);
    assert.equal(fresh.Notice,'unsent');assert.equal(c.posts.length,count);assert.ok(!fresh.Undo && !fresh.Ref && !fresh.Buzz);
    assert.ok(fresh.Action && fresh.Action!==p.Action);if(op!=='undo')assert.equal(aisle(fresh).selected.ref,pick.ref);
    assert.equal((await c.send(op,p.Action,pick.ref)).State,'stale');assert.equal(c.posts.length,count);
    const next=await c.send(op==='return'?'return':'check',fresh.Action,aisle(fresh).selected.ref);
    assert.equal(next.Buzz,1);assert.equal(c.posts.length,count+1);
  }
});
test('lost writes reconcile only by validated current target, never a receipt or a replay',async()=>{
  for(const op of ['check','undo','return'])for(const kind of ['lost','collateral','notMoved','denied','invalid']) {
    const c=await cartTrial();let p=await c.send('sync');
    if(op==='undo')p=await c.send('check',p.Action);
    if(op==='return')p=await c.send('review');
    const ref=op==='undo'?undefined:aisle(p).selected.ref,count=c.posts.length;
    c.sim.ignore=kind==='notMoved';
    c.sim.after=()=>{
      if(kind==='collateral'){c.sim.items.reverse();c.sim.items.at(-1).updatedAt++;return;}
      if(kind==='denied')c.sim.status=401;
      if(kind==='invalid')c.sim.items.push({...c.sim.items[0]});
      throw Error('lost');
    };
    const x=await c.send(op,p.Action,ref);assert.ok(!x.Buzz && !x.Undo && !x.Ref);assert.equal(c.posts.length,count+1);
    if(kind==='denied'){assert.equal(x.State,'auth');assert.equal((await c.send('sync')).State,'setup');continue;}
    if(kind==='invalid'){assert.equal(x.State,'invalid');assert.ok(!x.Action);continue;}
    if(kind==='notMoved'){
      assert.equal(x.State,'unknown');const locked=await c.send('sync');assert.ok(!locked.Action && !locked.Hint);
      if(op==='check')c.sim.cart[0].items.push(c.sim.items.shift());else c.sim.items.unshift(c.sim.cart[0].items.pop());
      const delayed=await c.send('sync');assert.equal(delayed.Notice,'reconciled');assert.ok(!delayed.Buzz && !delayed.Undo);
    }else{
      assert.equal(x.Notice,'reconciled');assert.equal(x.Hint,'EDIT');assert.equal(x.Progress,op==='return'?undefined:op==='check'?'2/4 here':'1/4 here');
    }
    assert.equal((await c.send(op,p.Action,ref)).State,'stale');assert.equal(c.posts.length,count+1);
    const current=await c.send('sync');assert.ok(!current.Undo && !current.Buzz);if(current.Rows)assert.ok(current.Action);
  }
});
test('post-read reordering outside old window re-centers without a stale receipt',async()=>{
  const c=await cartTrial();c.sim.items=Array.from({length:20},(_,i)=>({...c.sim.items[0],id:501+i,name:'Item '+i}));
  const p=await c.send('sync'),pick=aisle(p).rows[2];
  c.sim.after=()=>c.sim.items.splice(12,0,c.sim.items.shift());
  const r=await c.send('check',p.Action,pick.ref);
  assert.equal(r.Notice,'reconciled');assert.ok(r.Action && !r.Undo && !r.Buzz);assert.equal(c.posts.length,1);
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
test('invalid paired read is not retried as offline; late deadline cannot suppress denial',async()=>{
  for(const kind of ['invalid','denial','revoked','invalidLate']) {
    const b=boot(!!process.env.BUNDLE);let clock=100;b.env.now=()=>clock;b.events.ready();await authorizeEdit(b);
    const c=await cartTrial(b),card=await c.send('sync'),calls=holdRequests(c);
    c.watch('check',501,card.Action);const [who,session]=calls;
    if(kind==='invalid') {
      session.release({text:async()=>'{'});await flush();who.release({status:503});
    }else{
      who.release({status:503});await flush();clock+=18001;
      if(kind==='revoked')c.sim.session.memberIds.push('peer');
      session.release(kind==='denial'?{status:401}:kind==='invalidLate'?{text:async()=>'{'}:null);
    }
    await flush();assert.equal(calls.length,2,kind);assert.equal(c.posts.length,0);
    assert.equal(c.out.at(-1).State,kind==='denial'?'auth':kind==='revoked'?'solo':'invalid');
  }
});
test('already queued approval expiry cannot cancel the new trip during recovery',async()=>{
  const b=boot(!!process.env.BUNDLE);b.events.ready();const check={...forms().check,edit:'cart-v2'};
  await b.config(check);const stale=[...b.timers.keys()][0];await authorizeEdit(b);const c=await cartTrial(b);
  stale();assert.ok((await c.send('sync')).Action);assert.equal(c.posts.length,0);
});
test('lost watch delivery recovers with a fresh read and revokes even an undelivered confirmed Undo',async()=>{
  for(const kind of ['pre','sent','delivered','noMove','cancel','expired']) {
    const c=await cartTrial(),p=await c.send('sync');
    let release;c.sim.ignore=kind==='noMove';
    if(kind==='pre')c.sim.intercept=()=>new Promise(r=>release=r);
    if(kind==='sent'||kind==='noMove')c.sim.after=()=>new Promise(r=>release=r);
    c.watch('check',501,p.Action);await flush();const posted=kind!=='pre';
    if(kind==='delivered')assert.equal(c.out.at(-1).Undo,'Pears');
    if(kind==='cancel')await c.config({op:'disconnect'});
    if(kind==='expired')[...c.timers].find(x=>x[1]===MAX_ACCESS_MS)[0]();
    c.sim.intercept=null;c.trace.length=0;const now=await c.send('sync','recover');
    if(kind==='cancel'||kind==='expired'){assert.equal(now.State,'setup');assert.equal(c.trace.length,0);continue;}
    assert.equal(c.trace.length,8,kind);assert.ok(c.trace.every(([method])=>method==='GET'));
    assert.ok(!now.Buzz && !now.Undo && !now.Ref);
    if(kind==='noMove')assert.ok(!now.Action && !now.Hint);
    else assert.ok(now.Action && now.Action!==p.Action && now.Notice,kind);
    const n=c.out.length;if(release)release();await flush();assert.equal(c.out.length,n);
    assert.equal((await c.send('check',p.Action)).State,'stale');assert.equal(c.posts.length,posted?1:0);
  }
});
test('a failed recovery reports invalid once without blocking the next deliberate recovery read',async()=>{
  const c=await cartTrial(),p=await c.send('sync'),orig=c.env.fetch;
  c.env.fetch=async url=>({url,status:200,redirected:false,text:async()=>'{'});
  const bad=await c.send('sync','recover');assert.equal(bad.State,'invalid');assert.ok(!bad.Action);
  c.env.fetch=orig;c.trace.length=0;const now=await c.send('sync','recover');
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
test('invalid paired read stays invalid when the sibling outlives the deadline',async()=>{
  const c=await cartTrial(),card=await c.send('sync'),calls=holdRequests(c);
  c.watch('check',701,card.Action);const deadline=[...c.timers].find(x=>x[1]===45000)[0];
  calls[1].release({text:async()=>'{'});await flush();deadline();await flush();
  assert.equal(calls.length,2);assert.ok(calls[0].signal.aborted);assert.equal(c.out.at(-1).State,'invalid');
  calls[0].release();await flush();assert.equal(c.out.filter(x=>x.Seq===701).length,1);assert.equal(c.posts.length,0);
});
test('deadline at every request boundary never locks an unsubmitted pick or credits a late write',async()=>{
  for(let tick=1;tick<=40;tick++) {
    const b=boot(!!process.env.BUNDLE);let clock=100;b.env.now=()=>clock;b.events.ready();await authorizeEdit(b);
    const c=await cartTrial(b),card=await c.send('sync');let step=0;
    c.env.now=()=>{if(++step===tick)clock+=46000;return clock;};
    const p=await c.send('check',card.Action);
    assert.ok(p && p.Action && p.Action!==card.Action,'boundary '+tick);
    assert.equal(c.posts.length<=1,true);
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

  const added=await send('check',initial.Action,aisle(initial).selected.ref);
  assert.equal(added.Buzz,1);assert.equal(added.Undo,'Pears');assert.equal(added.Progress,'2/4 here');
  const review=await send('review');assert.deepEqual(aisle(review).rows.map(row=>row.title),['Carrots','Pears']);
  const returned=await send('return',review.Action,aisle(review).selected.ref);
  assert.equal(returned.Buzz,1);assert.equal(returned.Undo,'Pears');assert.equal(returned.Progress,'Cart 1/1');
  const undone=await send('undo',returned.Action);
  assert.equal(undone.Title,'Pears');assert.equal(undone.Progress,'0/4 here');assert.ok(!undone.Undo);
  assert.equal((await send('review')).State,'empty');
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
for(const side of ['items','review']) test(side+' malformed paired data outranks outage, not denial or cancellation',async()=>{
  for(const [kind,peer] of [['shape','offline'],['row','timeout'],['scope','offlineFirst'],['duplicate','deadline'],
      ['row','denied'],['row','cancel'],['shape','expired'],['nested','offline'],['row','post']]) {
    const c=await cartTrial(),p=await c.send('sync'),calls=holdRequests(c);
    const offset=peer==='post'?9:2;
    c.watch('check',620,p.Action);
    for(let i=0;i<offset;i++){calls[i].release();await flush();}
    const pair=calls.slice(offset),bad=pair.find(x=>x.path===trip+'/'+side),other=pair.find(x=>x!==bad);
    const row={...c.sim.items[0]};
    if(kind==='row')row.quantity={};
    if(kind==='scope')row.listId=999;
    if(kind==='nested')row.storeIds=[-1];
    const rows=kind==='duplicate'?[row,row]:[row];
    const data=kind==='shape'?{bogus:true}:side==='review'?{uncheckedCount:2,stores:[{storeId:5,items:rows}]}:rows;
    if(peer==='offlineFirst'){other.release({status:503});await flush();}
    bad.release({text:async()=>envelope(data)});await flush();
    if(peer==='cancel')await c.config({op:'disconnect'});
    else if(['deadline','timeout','expired'].includes(peer)) {
      const delay={deadline:45000,timeout:8000,expired:MAX_ACCESS_MS}[peer];
      [...c.timers].find(x=>x[1]===delay)[0]();
    } else if(peer!=='offlineFirst') other.release({status:peer==='denied'?403:503});
    await flush();other.release();await flush();
    assert.equal(calls.length,offset+2,kind+':'+peer);assert.equal(c.posts.length,peer==='post'?1:0);
    const results=c.out.filter(x=>x.Seq===620);
    assert.deepEqual(results.map(x=>x.State),['cancel','expired'].includes(peer)?[]:[peer==='denied'?'auth':'invalid']);
    assert.ok(results.every(x=>!x.Action && !x.Undo && !x.Notice && !x.Buzz));
  }
});
test('edit check and undo wait for three paired read barriers on each side of one exclusive POST',async()=>{
  const c=await cartTrial();let card=await c.send('sync');const calls=holdRequests(c);
  for(const [seq,op] of [[201,'check'],[202,'undo']]) {
    calls.length=0;c.watch(op,seq,card.Action);
    const result=()=>c.out.filter(x=>x.Seq===seq);
    const reads=[[identity,current],[trip+'/items',trip+'/review'],[current,identity]];
    const rounds=[...reads,[trip+'/items/85/'+(op==='check'?'check':'uncheck')],...reads];
    let n=0;
    for(const paths of rounds) {
      assert.deepEqual(calls.slice(n).map(x=>x.path),paths);
      assert.ok(calls.slice(n).every(x=>x.method===(paths.length===1?'POST':'GET')));
      assert.equal([...c.timers.values()].filter(ms=>ms===45000).length,1);
      const batch=calls.slice(n);n+=batch.length;
      if(op==='check')batch.reverse();
      for(const call of batch) {
        assert.equal(result().length,0);assert.equal(calls.length,n);
        assert.equal((await c.send(op,card.Action)).State,'busy');
        call.release();await flush();
      }
    }
    assert.equal(calls.length,13);assert.equal(result().length,1);card=result()[0];
    if(op==='check') {assert.equal(card.Buzz,1);assert.equal(card.Undo,'Pears');}
    else {assert.equal(card.Title,'Pears');assert.ok(!card.Buzz && !card.Undo);}
    assert.deepEqual([...c.timers.values()],[MAX_ACCESS_MS]);
  }
});
test('edit synchronous read failure stops the batch without a stray GET or POST',async()=>{
  for(const at of [1,2,7,8]) {
    const c=await cartTrial(),card=await c.send('sync'),fetch=c.env.fetch;
    let n=0;
    c.env.fetch=(url,opt)=>{
      if(opt.method==='GET' && ++n===at) throw Error('offline');
      return fetch(url,opt);
    };
    const page=await c.send('check',card.Action);
    assert.equal(page.State,'item');assert.equal(n,at+8);assert.equal(page.Notice,at>6?'reconciled':'skipped');
    assert.equal(c.posts.length,at>6?1:0);assert.ok(!page.Buzz && !page.Undo && page.Action && page.Action!==card.Action);
    assert.deepEqual([...c.timers.values()],[MAX_ACCESS_MS]);
    assert.equal((await c.send('check',card.Action)).State,'stale');
  }
});
test('edit resets abort both pending reads and discard late bodies and queued deadlines',async()=>{
  for(const mode of ['cancel','disconnect','expire','deadline','watch']) for(const offset of [0,2,4,7,9,11]) {
    const c=await cartTrial(),card=await c.send('sync'),calls=holdRequests(c);
    const event=c.out.find(x=>x.State==='confirmCart').Token;
    c.watch('check',501,card.Action);
    const timer=ms=>[...c.timers].find(x=>x[1]===ms)[0],deadline=timer(45000);
    for(let i=0;i<offset;i++){calls[i].release();await flush();}
    const pair=calls.slice(offset);assert.equal(pair.length,2);
    let releaseBody;
    pair[0].release({text:()=>new Promise(resolve=>releaseBody=resolve)});await flush();
    if(mode==='deadline')deadline();
    else if(mode==='expire')timer(MAX_ACCESS_MS)();
    else if(mode==='cancel')assert.equal(c.watch('cancel',502,event).State,'setup');
    else if(mode==='watch')c.watch('disconnect',502);
    else await c.config({op:mode});
    assert.ok(pair.every(x=>x.signal.aborted));
    if(mode==='deadline') {
      assert.equal(calls.length,offset+3);assert.equal(calls.at(-1).method,'GET');
      const again=timer(18000);deadline();assert.equal(calls.length,offset+3);
      again();again();assert.ok(calls.at(-1).signal.aborted);assert.deepEqual([...c.timers.values()],[MAX_ACCESS_MS]);
    } else assert.equal(c.timers.size,0);
    const replies=c.out.filter(x=>x.Seq===501);
    assert.deepEqual(replies.map(x=>x.State),mode==='deadline'?[offset>6?'unknown':'timeout']:[]);
    const n=c.out.length;pair[1].release();releaseBody(envelope({}));await flush();
    deadline();assert.equal(c.out.length,n);assert.equal(calls.length,offset+(mode==='deadline'?3:2));
    assert.equal(c.posts.length,offset>6?1:0);
    if(mode==='deadline'){c.watch('sync',503);assert.equal(calls.length,offset+4);assert.equal(calls.at(-1).method,'GET');await c.config({op:'disconnect'});}
    else assert.equal(c.watch('sync',503).State,'setup');
  }
});
test('edit denial or revoked membership cannot be masked by a failed sibling read',async()=>{
  for(const offset of [0,4,7,11]) for(const failure of ['auth','solo','replaced','forbidden','identity']) {
    const c=await cartTrial(),card=await c.send('sync'),calls=holdRequests(c);
    c.watch('check',501,card.Action);
    for(let i=0;i<offset;i++){calls[i].release();await flush();}
    const pair=calls.slice(offset),bad=pair.find(x=>x.path===(failure==='identity'?identity:current));
    const other=pair.find(x=>x!==bad);
    other.release({status:503});await flush();
    if(failure==='forbidden')bad.release({status:403});
    else {
      if(failure==='auth')c.sim.session.memberIds=[];
      if(failure==='solo')c.sim.session.memberIds.push('peer');
      if(failure==='replaced')c.sim.session.id++;
      if(failure==='identity')c.sim.account='other';
      bad.release();
    }
    await flush();const replies=c.out.filter(x=>x.Seq===501);
    assert.deepEqual(replies.map(x=>x.State),[['identity','forbidden'].includes(failure)?'auth':failure]);
    assert.ok(!replies[0].Action && !replies[0].Undo && !replies[0].Buzz);
    assert.equal(c.posts.length,offset>6?1:0);assert.equal(c.timers.size,0);
    assert.equal(c.watch('sync',502).State,'setup');
  }
});
test('edit read setup failures cancel any active peer, even if abort itself throws',async()=>{
  for(const mode of ['timer','request','abort']) {
    const c=await cartTrial(),card=await c.send('sync'),calls=holdRequests(c);
    const timer=c.env.setTimeout,Request=c.env.Request,Abort=c.env.AbortController;
    if(mode==='timer') c.env.setTimeout=(fn,ms)=>{
      if(ms===8000 && calls.length===1)throw Error('timer unavailable');
      return timer(fn,ms);
    };
    if(mode==='request') c.env.Request=class extends Request {
      constructor(...args){super(...args);if(calls.length===1)throw Error('request unavailable');}
    };
    if(mode==='abort') c.env.AbortController=class extends Abort {
      abort(){super.abort();throw Error('abort failed');}
    };
    c.watch('check',501,card.Action);
    if(mode==='abort')assert.equal(c.watch('disconnect',502).State,'setup');
    else assert.equal(c.out.at(-1).State,'blocked');
    assert.equal(calls.length,mode==='abort'?2:1);assert.ok(calls.every(x=>x.signal.aborted));
    const n=c.out.length;calls.forEach(x=>x.release());await flush();
    assert.equal(c.out.length,n);assert.equal(c.timers.size,0);assert.equal(c.posts.length,0);
  }
});
test('edit view requires sole canonical owner and pins first active scope',async()=>{
  const {sim,send,posts}=await cartTrial();const session=sim.session;sim.session=null;
  assert.equal((await send('sync')).State,'none');sim.session=session;
  const a=await send('sync');assert.equal(a.Hint,'EDIT');assert.equal(a.Title,'Pears');
  assert.match(a.Action,/^[0-9a-f]{32}$/);assert.ok(a.Token>0 && a.Token<=MAX_ACCESS_SECONDS);
  const n=await send('next');assert.notEqual(n.Action,a.Action);assert.equal(n.Hint,'EDIT');
  const review=await send('review');assert.match(review.Action,/^[0-9a-f]{32}$/);
  assert.notEqual(review.Action,n.Action);assert.equal(review.Undo,undefined);assert.equal(posts.length,0);
  sim.session.id++;assert.equal((await send('sync')).State,'replaced');assert.equal((await send('sync')).State,'setup');
  for(const change of [s=>s.userId='else',s=>s.memberIds.push('else'),s=>s.stores.push({storeId:6})]) {
    const c=await cartTrial();change(c.sim.session);assert.equal((await c.send('sync')).State,'solo');
    assert.equal((await c.send('sync')).State,'setup');assert.equal(c.posts.length,0);
  }
  const c=await cartTrial();c.sim.intercept=(p,data,calls)=>{if(calls.length===7)c.sim.session.memberIds.push('other');};
  assert.equal((await c.send('sync')).State,'solo');assert.equal(c.posts.length,0);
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
test('edit checks selected stable ID only after fresh reads and proves resulting cart',async()=>{
  const {send,sim,trace,posts}=await cartTrial();sim.items[1].restocks=[];
  const first=await send('sync'),bread=await send('next');assert.equal(bread.Group,'Bakery');
  assert.equal((await send('check',first.Action)).State,'stale');assert.equal(posts.length,0);
  const fresh=await send('sync');assert.equal(fresh.Title,bread.Title);trace.length=0;
  const p=await send('check',fresh.Action);
  assert.equal(posts.length,1);assert.equal(posts[0].url,base+trip+'/items/23/check?format=json');
  const gets=[identity,current,trip+'/items',trip+'/review',current,identity].map(path=>['GET',path]);
  assert.deepEqual(trace,[...gets,['POST',trip+'/items/23/check'],...gets]);
  assert.equal(p.Title,'Oat milk');assert.equal(p.Progress,'2/4 here');assert.equal(p.Hint,'EDIT');
  assert.equal(p.Buzz,1);assert.equal(p.Undo,bread.Title);assert.notEqual(p.Action,fresh.Action);
  assert.equal((await send('check',fresh.Action)).State,'stale');assert.equal(posts.length,1);
  assert.equal((await send('review')).Title,'Carrots');assert.equal((await send('next')).Title,bread.Title);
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
test('edit revokes undo after a remote change even across refresh; proof excludes stock projections',async()=>{
  for(const change of [s=>s.cart[0].items.at(-1).name='Other',s=>s.cart[0].items.at(-1).storeIds=[],
    s=>s.cart[0].items.at(-1).updatedAt++,s=>s.cart[0].storeId=9,s=>s.items[0].quantity='changed',
    s=>s.cart[0].items.at(-1).checkedBy='else',s=>s.cart[0].items.pop()]) {
    const c=await cartTrial();const a=await c.send('sync');const p=await c.send('check',a.Action);assert.equal(p.Undo,'Pears');
    change(c.sim);const now=await c.send('sync');assert.ok(!now.Undo,String(change));
    assert.equal((await c.send('undo',now.Action)).State,'stale');assert.equal(c.posts.length,1);
  }
  for(const change of [s=>s.items[0].updatedAt++,s=>s.items[0].name='Changed',s=>s.items[0].storeIds=[],
    s=>s.items.shift(),s=>s.session.id++,s=>s.session.memberIds.push('peer'),s=>s.session.userId='peer',s=>s.session=null,
    s=>{s.session.activeStoreId=6;s.session.stores=[{storeId:6}]},s=>s.account='else']) {
    const c=await cartTrial();const a=await c.send('sync');change(c.sim);
    const p=await c.send('check',a.Action);assert.ok(!p.Buzz && !p.Undo);assert.equal(c.posts.length,0,String(change));
  }
});
test('edit uncertain outcomes require matching target before resuming without credit',async()=>{
  for(const mode of ['lost','failure','noMove','renamed','other','checker','store','bad','offline']) {
    const c=await cartTrial();const a=await c.send('sync');c.trace.length=0;
    if(mode==='noMove')c.sim.ignore=true;
    if(mode==='failure')c.sim.response={text:async()=>envelope({success:false})};
    if(mode==='bad')c.sim.response={text:async()=>'invalid'};
    c.sim.after=()=>{
      if(mode==='lost')throw Error('response lost');
      if(mode==='offline')c.sim.status=503;
      if(mode==='renamed')c.sim.cart[0].items.at(-1).name='Changed';
      if(mode==='other')c.sim.items[0].updatedAt++;
      if(mode==='checker')c.sim.cart[0].items.at(-1).checkedBy='else';
      if(mode==='store')c.sim.cart[0].storeId=9;
    };
    const p=await c.send('check',a.Action);const locked=['noMove','checker','store'].includes(mode);
    assert.equal(p.State,locked||mode==='offline'?'unknown':'item',mode);assert.ok(!p.Buzz && !p.Undo && !p.Ref);
    if(p.State==='item')assert.ok(p.Notice==='reconciled' && p.Action && p.Action!==a.Action);
    assert.equal(c.posts.length,1);assert.deepEqual(c.trace.slice(6,8),[['POST',trip+'/items/85/check'],['GET',identity]]);
    c.sim.status=200;const r=await c.send('sync');assert.ok(!r.Undo && !r.Buzz,mode);
    if(locked)assert.ok(!r.Action && !r.Hint);else assert.ok(r.Action && r.Hint==='EDIT');
    assert.equal((await c.send('check',a.Action)).State,'stale');assert.equal(c.posts.length,1);
  }
});
test('shopping sign-in grants only after watch approval; no writes until a deliberate pick',async()=>{
  const b=await openSettings(),{get,page:ui,ask,watch,approve,replies,env}=b;
  for(const stale of ['approve','approveEdit']) assert.equal(watch(stale,1,ask.Token).State,'stale');
  await b.proceed();assert.equal(replies.at(-1),'waiting');assert.ok(get('credentials').hidden);
  assert.equal(ui.calls.length,2);await approve();assert.equal(replies.at(-1),'allowedEdit');
  assert.equal(watch('approveCart',2,ask.Token).State,'stale');
  const input=consent();get('login').value=input.login;get('pass').value=input.pass;
  await flush();assert.ok(!ui.calls.some(([,m])=>m.op==='connect'));
  get('connect').onclick();await flush();assert.equal(b.out.at(-1).State,'linked');
  assert.equal(get('pass').value,'');assert.equal(get('login').value,'');
  assert.equal(env.calls.length,1);assert.ok(env.calls.every(c=>c.options.method==='GET' && !c.options.headers.Authorization));
  assert.ok(replies.every(x=>/^verifiedEdit:[0-9A-F]{8}$|^(?:allowedEdit|linked|waiting)$/.test(x)));
  assert.equal(await b.config(ui.calls.at(-1)[1]),'blocked');
  const {send,posts}=await cartTrial(b);const page=await send('sync');assert.equal(posts.length,0);
  const p=await send('check',page.Action);assert.equal(p.Undo,'Pears');assert.equal(p.Buzz,1);
  assert.equal((await send('undo',p.Action)).Title,'Pears');assert.equal(posts.length,2);
  for(const [i,action] of ['check','uncheck'].entries()) {
    assert.equal(posts[i].url,base+trip+'/items/85/'+action+'?format=json');
    const opt=posts[i].opt;assert.equal(opt.method,'POST');assert.equal(opt.body,undefined);
    assert.ok(opt.headers.Authorization);assert.equal(opt.redirect,'error');assert.equal(opt.credentials,'omit');
  }
});
test('edit slow or suspended precheck cannot submit after deadline even with timers suspended',async()=>{
  const b=boot(!!process.env.BUNDLE);let clock=100;b.env.now=()=>clock;b.events.ready();await authorizeEdit(b);
  const c=await cartTrial(b),a=await c.send('sync');let count=0;
  c.sim.intercept=()=>{if(++count===6)clock+=18000;};
  const p=await c.send('check',a.Action);assert.equal(c.posts.length,0);assert.equal(p.State,'item');
  assert.ok(!p.Buzz && !p.Undo && p.Notice==='skipped');assert.ok((await c.send('sync')).Action);
});
test('external changes during precheck stop this pick and refresh without reapproval',async()=>{
  const c=await cartTrial(),p=await c.send('sync');c.sim.cart[0].items.push(c.sim.items.pop());
  const bad=await c.send('check',p.Action);assert.equal(c.posts.length,0);assert.equal(bad.Notice,'unsent');
  assert.ok(bad.Action && bad.Hint==='EDIT' && !bad.Undo && !bad.Buzz && !bad.Ref);assert.equal(bad.Progress,'2/4 here');
  const fresh=await c.send('sync');assert.ok(fresh.Action && !fresh.Undo && !fresh.Notice);
  assert.equal((await c.send('check',p.Action)).State,'stale');assert.equal(c.posts.length,0);
  const d=await cartTrial();const a=await d.send('sync');const b=await d.send('check',a.Action);
  d.sim.cart[0].items.at(-1).name='Changed';const r=await d.send('sync');assert.ok(r.Action && !r.Undo && r.Notice==='changed');
  assert.equal((await d.send('undo',b.Action)).State,'stale');assert.equal(d.posts.length,1);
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
    const timer=ms=>[...c.timers].find(x=>x[1]===ms)[0]();
    if(mode==='cancel')assert.equal(c.watch('cancel',504,event).State,'setup');
    if(mode==='timeout')timer(45000);
    if(mode==='expired')timer(MAX_ACCESS_MS);
    if(mode==='drop')timer(8000);
    if(mode!=='reply')assert.ok(c.posts[0].opt.signal.aborted);
    finish();await flush();const replies=c.out.filter(x=>x.Seq===500);
    if(mode==='cancel'||mode==='expired')assert.equal(replies.length,0);
    else if(mode==='reply') {assert.equal(replies[0].Buzz,1);assert.equal((await c.send('sync')).Undo,'Pears');}
    else {assert.equal(replies.length,1);assert.equal(replies[0].Notice,'reconciled');assert.ok(!replies[0].Buzz && !replies[0].Undo && replies[0].Action);}
    await c.send('check',a.Action);assert.equal(c.posts.length,1);
  }
});
test('edit rejects impossible remaining count before POST and checks nullable store on real projections',async()=>{
  const c=await cartTrial(),p=await c.send('sync');c.sim.extra=-3;
  const bad=await c.send('check',p.Action);assert.equal(c.posts.length,0);assert.equal(bad.State,'invalid');
  const d=await cartTrial();d.sim.extra=-3;const badFirst=await d.send('sync');assert.ok(!badFirst.Action);
  for(const allStores of [true,false]) {
    const e=await cartTrial();Object.assign(e.sim.session,{allStores,activeStoreId:null,stores:allStores?[{storeId:5},{storeId:6}]:[]});
    e.sim.cart[0].storeId=null;
    const a=await e.send('sync'),b=await e.send('check',a.Action);assert.equal(b.Buzz,1);assert.equal(b.Undo,'Pears');
    assert.equal((await e.send('undo',b.Action)).Title,'Pears');assert.equal(e.posts.length,2);
  }
});
test('phone rejects legacy read grants at verification and proceed, with no credential handoff',async()=>{
  for(const response of ['verified:ABCDEF01','allowed','allowedEdit ','verifiedEdit:bad']) {
    const ui=settings({},async m=>m.op==='verify' && response.startsWith('allowed')?'verifiedEdit:ABCDEF01':response);
    const {get}=ui;ui.event.ready({target:'pkjs'});await flush();get('base').value=base;get('verify').onclick();await flush();
    get('proceed').onclick();await flush();get('connect').onclick();await flush();
    assert.ok(get('credentials').hidden && get('access').disabled && get('proceed').disabled);
    assert.ok(!ui.calls.some(([,m])=>m.op==='connect'));assert.equal(get('code').textContent,'');
  }
});
test('edit authorization rejected or redirected at write closes without forwarding; lost uncheck reconciles',async()=>{
  for(const kind of ['redirect','forbidden','lostUncheck','replaced','revoked']) {
    const c=await cartTrial();const a=await c.send('sync');const b=await c.send('check',a.Action);
    if(kind==='redirect')c.sim.response={redirected:true,url:'https://other.invalid/'};
    if(kind==='forbidden')c.sim.response={status:403};
    if(kind==='lostUncheck')c.sim.after=()=>{throw Error('dropped');};
    if(kind==='replaced')c.sim.after=()=>{c.sim.session.id++;};
    if(kind==='revoked')c.sim.after=()=>{c.sim.session.memberIds.push('peer');};
    const p=await c.send('undo',b.Action);assert.equal(c.posts.length,2);
    assert.ok(!p.Buzz && !p.Undo);assert.equal(p.State,({redirect:'blocked',forbidden:'auth',lostUncheck:'item',replaced:'replaced',revoked:'solo'})[kind]);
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
      b.watch('check',22,token,Ref);await flush();assert.equal(b.out.at(-1).State,'stale');
    }
    assert.equal(c.posts.length,0);b.watch('check',23,token,rows[0].ref);await flush();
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
    Progress:'4294967295/8589934590 here',Ref:ref,Token:scope});
  const out=bytes({Op:'check',Seq:1,Token:scope,Ref:ref});
  t.diagnostic(`actual ${bytes(page)}; conservative ${upper} in / ${out} out`);
  const limits=fs.readFileSync('src/c/main.c','utf8').match(/app_message_open\((\d+), *(\d+)\)/);
  assert.ok(upper<=Number(limits[1]) && out<=Number(limits[2]));
  assert.deepEqual(require('../package.json').pebble.messageKeys.slice(13),['Rows','Ref','Notice']);
  const c2=await cartTrial();c2.sim.stores[0].name='é'.repeat(20);c2.sim.categories[0].name='G'.repeat(40);
  const full={...c2.sim.items[0],name:'é'.repeat(24),quantity:'Q'.repeat(40)};
  c2.sim.cart[0].items=Array.from({length:10},(_,i)=>({...full,id:501+i}));
  c2.sim.items=[full];await c2.send('check',(await c2.send('sync')).Action);
  const cart=await c2.send('review'),reply=await c2.send('return',cart.Action,aisle(cart).rows[6].ref);
  assert.equal(aisle(reply).rows.length,8);assert.ok(reply.Undo && reply.Buzz && reply.Action && reply.Ref);
  const cartMax=bytes({...reply,Notice:'reconciled',Rows:reply.Rows.replace(/^[^\n]+/,scope+'\t7\t4294967295'),
    Progress:'Cart 4294967295/4294967295',Ref:ref,Token:scope});
  const returnMax=bytes({Op:'return',Seq:1,Token:scope,Ref:ref});
  t.diagnostic(`cart actual ${bytes(reply)}; conservative ${cartMax} in / ${returnMax} out`);
  assert.ok(cartMax<=Number(limits[1]) && returnMax<=Number(limits[2]));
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
test('cart return requires current eligible membership, positive result and exact delta',async()=>{
  for(const kind of ['foreign','other store','revoked','renamed','lost','missing','collateral','ok']) {
    const c=await cartTrial(),row=c.sim.cart[0].items[0];
    if(kind==='foreign')row.checkedBy='other';
    if(kind==='other store')c.sim.cart[0].storeId=9;
    await c.send('sync');const page=await c.send('review'),selected=aisle(page).selected;
    if(kind==='revoked')c.sim.session.memberIds.push('other');
    if(kind==='renamed')row.name='Other';
    if(kind==='lost')c.sim.after=()=>{throw Error('offline');};
    if(kind==='missing')c.sim.ignore=true;
    if(kind==='collateral')c.sim.after=()=>{c.sim.items[1].quantity='changed';};
    c.trace.length=0;const r=await c.send('return',page.Action,selected.ref);
    const expected={foreign:'stale','other store':'stale',revoked:'solo',renamed:'cart',ok:'empty',lost:'empty',collateral:'empty'}[kind]||'unknown';
    assert.equal(r.State,expected,kind);assert.equal(selected.blocked,expected==='stale');
    assert.equal(c.posts.length,expected==='empty'||expected==='unknown'?1:0);
    if(kind==='ok'){assert.equal(r.Ref,selected.ref);assert.equal(r.Buzz,1);assert.equal(c.trace.length,13);}
    else if(expected==='empty')assert.ok(r.Notice==='reconciled' && !r.Buzz && !r.Undo && !r.Ref);
    else if(kind==='renamed')assert.ok(r.Notice==='unsent' && !r.Buzz && !r.Ref && r.Action!==page.Action);
    else assert.ok(!r.Buzz && !r.Ref && !r.Action);
    const count=c.posts.length;await c.send('return',page.Action,selected.ref);assert.equal(c.posts.length,count);
  }
});
test('cart returns reject conflicting assignments, ambiguous IDs and concurrent reordered rows',async()=>{
  for(const kind of ['assignment','ambiguous','changed order','other owner','changed store','duplicate']) {
    const c=await cartTrial(),row=c.sim.cart[0].items[0];
    if(kind==='assignment')row.storeIds=[9];
    if(kind==='ambiguous')row.checkedBy={id:c.sim.account};
    await c.send('sync');const p=await c.send('review'),pick=aisle(p).selected;
    if(kind==='duplicate')c.sim.items.push({...row});
    if(kind==='changed order')c.sim.items.reverse();
    if(kind==='other owner')c.sim.session.userId='peer';
    if(kind==='changed store'){c.sim.session.stores[0].storeId=9;c.sim.session.activeStoreId=9;}
    const answer=await c.send('return',p.Action,pick.ref);
    assert.equal(c.posts.length,0,kind);assert.ok(!answer.Buzz && !answer.Undo && !answer.Ref,kind);
    if(kind==='changed order') assert.ok(answer.Notice==='unsent' && answer.Action && answer.Action!==p.Action);
    else assert.ok(!answer.Action,kind);
    if(kind==='assignment' || kind==='ambiguous')assert.ok(pick.blocked,kind);
  }
});
