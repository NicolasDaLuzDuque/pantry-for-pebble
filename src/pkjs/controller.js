// SPDX-License-Identifier: GPL-3.0-only
"use strict";
var transport = require('./transport');
var client = require('./client');
// Old setup messages and legacy upgrades do not imply phone save consent.
var SAVED_SIGN_IN = true;
var SAVE_CONSENT = 'phone-v1';
// Match ACCESS_MAX_SECONDS on the watch. Setup and storage intents use
// separate, short deadlines and never inherit the access window.
var ACCESS_MAX_MS = 4 * 60 * 60 * 1000;
var SETUP_MAX_MS = 120000;
module.exports = function controller(env, notify) {
  var prefs = SAVED_SIGN_IN ? require('./remember')(env) : null;
  var expectedUser, removal, auto, boundRecord, saving, receipt;
  function retireRemoval() {
    if (removal) env.clearTimeout(removal.timer);
    removal = null;
  }
  function prepareRemoval(ticket) {
    if (used.length >= 128 || used.indexOf(ticket) >= 0) return 'blocked';
    used.push(ticket);
    retireRemoval();
    var current = prefs.snapshot();
    if (current === null) return 'blocked';
    try {
      var intent = {ticket:ticket,token:challenge(null,null).event,raw:current,since:now()};
      intent.timer = env.setTimeout(function(){ if (intent === removal) retireRemoval(); },30000);
      removal = intent;
      return 'forget:'+intent.token;
    } catch (ignore) { return 'blocked'; }
  }

  var deadline, overrun, editing, reopening, port, gate, sessionEvent, reader, expiry;
  var setupStarted, setupSeen, setupInvalid;
  // The access clock outlives a failed transport or an undelivered page.
  // It carries no authority: a retry must build a new validated reader.
  var accessUntil, accessSeen, accessEstablished, accessInvalid, accessRestartAt;
  function now() { return env.now ? env.now() : Date.now(); }
  function accessRemaining(time) {
    if (accessUntil === undefined) return 0;
    // A suspended timer cannot detect wall-clock rollback. Reject any
    // regression observed during active access, and latch expiry so a
    // later clock change cannot revive the grant (even after status).
    if (accessInvalid || !(time >= accessSeen && time < accessUntil)) {
      accessInvalid = true;
      accessRestartAt = accessUntil;
      return 0;
    }
    accessSeen = time;
    return accessUntil-time;
  }
  function remainingMs() { return accessRemaining(now()); }
  function setupRemaining(time) {
    var left = setupStarted+SETUP_MAX_MS-time;
    if (setupInvalid || !(time >= setupSeen && left > 0)) {
      setupInvalid = true;
      return 0;
    }
    setupSeen = time;
    return left;
  }
  function expired(time) {
    if (expiry === undefined) return false;
    if (time === undefined) time = now();
    return !(setupStarted === undefined ? accessRemaining(time) : setupRemaining(time));
  }
  // Keep the restart floor even if a fresh negotiation is denied. A new
  // connection or saved launch must not re-arm before the old cutoff.
  function canStartAccess(time) {
    return isFinite(time) && (accessRestartAt === undefined || time >= accessRestartAt);
  }
  function arm(ms) {
    if (expiry !== undefined) env.clearTimeout(expiry);
    var armed = expiry = env.setTimeout(function() {
      if (expiry !== armed) return;
      if (saving) return saveFailed('expired');
      reset(false,'expired');
      notify({State:'expired'});
    }, ms);
  }
  function startAccess(since, established, elapsed) {
    setupStarted = undefined;
    accessUntil = since+ACCESS_MAX_MS;
    accessSeen = since+(elapsed || 0);
    accessEstablished = established;
    accessInvalid = false;
    arm(ACCESS_MAX_MS-(elapsed || 0));
  }
  // Check again after every await: app timers can be suspended with the phone.
  function ended() {
    if (saving) return saving.check();
    if (expired()) return 'expired';
    if ((auto && auto.raw !== prefs.snapshot()) || (boundRecord && boundRecord !== prefs.snapshot())) return 'replaced';
  }
  function bound(active, identity) {
    function guard(fn) {
      var write = fn === active.change || fn === active.advance;
      return function(){
        var args = Array.prototype.slice.call(arguments), done = args.pop();
        if (active !== port) return;
        var stop = ended();
        if (stop) return done(stop);
        var turn = overrun;
        if (turn && turn()) return;
        var retryCheck=turn && turn.retryCheck && fn===active.change && args[3]==='check';
        var attempts=0;
        args.push(function(error,data,retryable) {
          if (active !== port || turn !== overrun) return;
          var stop = ended();
          if (stop) return done(stop);
          if (retryCheck && retryable) turn.sawTransient=true;
          if (!error && args[0] === '/ocs/v2.php/cloud/user') {
            // Validate the canonical account before the first trip request.
            if (expectedUser && (!data || data.id !== expectedUser)) return done('auth');
            if (identity && data) identity(data.id);
          }
          // A suspended timer cannot turn a late positive reply into a receipt.
          if (write && (!error || error === 'rejected') && turn && turn()) return;
          if (retryCheck && retryable && attempts<2) {
            var delay=attempts ? 900 : 300;
            // Share the original eight-second write budget across backoff
            // and attempts. Keep at least a second for an actual request.
            if (turn.until-now() >= delay+1000 && remainingMs() >= delay+1000) {
              try {
                var scheduled=env.setTimeout(function(){
                  if (active !== port || turn !== overrun || turn.backoff!==scheduled) return;
                  turn.backoff=undefined;
                  var reason=ended();
                  if (reason) return done(reason);
                  if (turn()) return;
                  if (turn.until-now()<1000 || remainingMs()<1000) return done('unknown');
                  attempts++;
                  dispatch();
                },delay);
                turn.backoff=scheduled;
                return;
              } catch (ignore) { return done('unknown'); }
            }
          }
          // A later refusal cannot disprove an earlier ambiguous POST.
          if (attempts && (error === 'rejected' || (!error && data && data.success === false))) return done('unknown');
          done(error,data);
        });
        // The saved-record bridge and operation budget check run above.
        // Sample again immediately before dispatch, including for a POST.
        function dispatch() {
          if (expired()) return done('expired');
          if (turn && write) turn.submitted();
          fn.apply(active,args);
        }
        dispatch();
      };
    }
    return {close:active.close, get:guard(active.get), change:guard(active.change), advance:guard(active.advance),
      overdue:function(){return overrun && overrun();},
      beginRetry:function(){return active===port && overrun && overrun.beginRetry && overrun.beginRetry();}};
  }
  function stopDeadline() {
    if (overrun && overrun.backoff !== undefined) env.clearTimeout(overrun.backoff);
    if (deadline !== undefined) env.clearTimeout(deadline);
    deadline = overrun = undefined;
  }
  function endAccess(keepClock) {
    stopDeadline();
    if (!keepClock) {
      if (expiry !== undefined) {
        if (setupStarted === undefined) {
          remainingMs();
          // A first saved launch that never granted access is not a
          // revalidation. Discard its provisional clock, not the old floor.
          if (!accessEstablished) accessUntil = undefined;
        }
        env.clearTimeout(expiry);
      }
      expiry = setupStarted = undefined;
    }
    if (reader) reader.close();
    else if (port) port.close();
    editing = reopening = false;
    boundRecord = auto = reader = port = sessionEvent = expectedUser = null;
  }
  function reset(keepClock, reason) {
    var pending = gate && gate.pending;
    retireRemoval();
    if (saving) {
      if (saving.timer !== undefined) env.clearTimeout(saving.timer);
      saving.result.state = reason || 'cancelled';
      saving.input = saving = null;
    }
    endAccess(keepClock);
    gate = null;
    if (pending) pending(reason === 'expired' ? 'expired' : 'blocked');
  }
  function saveFailed(state) {
    var event = gate.event;
    reset(false,state);
    notify({State:'saveFailed',Hint:state,Token:event});
  }
  function saveStatus(msg) {
    if (!receipt || !exact(msg,'label op ticket') || msg.ticket !== receipt.ticket || msg.label !== receipt.label)
      return 'save:unknown';
    var time = now();
    if (saving) {
      var denial = saving.check(time);
      if (!denial) return 'save:pending';
      saveFailed(denial);
    }
    if (!(time >= receipt.seen && time < receipt.until)) { receipt = null; return 'save:unknown'; }
    receipt.seen = time;
    return 'save:'+receipt.state;
  }
  function startSave(msg, reply, since) {
    var active = port;
    gate.phase = 'saving';
    // The attempt owns its outcome independently of the status lookup.
    var result = receipt = {ticket:gate.ticket,label:gate.label,state:'pending',seen:since,until:since+120000};
    var intent = saving = {input:{base:msg.base,login:msg.login,pass:msg.pass},check:current,result:result};
    function current(time) {
      if (saving !== intent) return 'cancelled';
      if (time === undefined) time = now();
      if (!(time >= result.seen && time < result.until) || expired(time) || !canStartAccess(time)) return 'expired';
      result.seen = time;
      if (time-since >= 18000) return 'timeout';
    }
    if (!active.authorize(msg)) { saveFailed('blocked'); return reply('acceptedSave'); }
    var uid, validating = require('./editor')(bound(active,function(value){uid = value;}),
      function(){return challenge(null,null).event;},nextToken);
    intent.timer = env.setTimeout(function(){if (saving === intent) saveFailed(expired()?'expired':'timeout');},18000);
    // Delivery of this reply is not confirmation. Never resend credentials.
    reply('acceptedSave');
    var stop = current();
    if (stop) { if (saving === intent) saveFailed(stop); return; }
    validating.run('sync',function(page){
      if (saving !== intent) return;
      var stop = current();
      if (stop) return saveFailed(stop);
      if (!page.Title || page.Hint !== 'EDIT' || !uid) return saveFailed(page.Title?'invalid':page.State);
      var outcome = prefs.saveShopping(intent.input,uid,current);
      if (saving !== intent) return;
      if (outcome.state !== 'saved') return saveFailed(outcome.state);
      // A slow synchronous bridge can confirm the write after expiry.
      // Report the record accurately without granting an expired session.
      if (current()) return saveFailed('savedInactive');
      validating.interrupt();
      env.clearTimeout(intent.timer);
      saving = intent.input = null;
      result.state = 'saved';
      editing = true;
      launchTag=undefined;
      expectedUser = uid;
      boundRecord = outcome.raw;
      sessionEvent = gate.event;
      gate = null;
      reader = validating;
      // No action has been delivered. Sync revalidates the trip pinned
      // by this snapshot and the exact saved login before showing one.
      startAccess(since,true,result.seen-since);
      notify({State:'linked',Token:sessionEvent});
    });
  }
  function disconnect() {
    if (accessUntil !== undefined) remainingMs();
    accessUntil = undefined;
    reset();
  }
  // Non-secret freshness tag, not an authorization mechanism. The timestamp
  // and random boot salt separate restarts without requiring storage in PKJS.
  function randomWords(count) {
    try { return env.crypto.getRandomValues(new Uint32Array(count)); }
    catch (ignore) {
      var words=[];
      for (var i=0;i<count;i++) words.push(Math.floor(Math.random()*4294967296));
      return words;
    }
  }
  var salt, serial = 0, launchTag, launchSerial;
  function nextLaunch() {
    if (launchSerial === undefined) launchSerial=randomWords(1)[0]%2147483647;
    launchSerial=launchSerial%2147483647+1;
    return launchTag=launchSerial;
  }
  function tagged(reply,tag) {
    return function(page) { page.Launch=tag;reply(page); };
  }
  function nextToken() {
    if (!salt) {
      var parts = randomWords(3);
      salt = Date.now().toString(36)+'-'+parts[0].toString(36)+parts[1].toString(36)+parts[2].toString(36);
    }
    return salt+'-'+(++serial).toString(36);
  }
  // The phone creates a correlation ticket. PKJS creates a separate public
  // comparison label and one-use watch event ID. Neither attests the origin.
  function challenge(base,ticket) {
    var bytes = new Uint8Array(20), id = '';
    env.crypto.getRandomValues(bytes);
    for (var i=0;i<bytes.length;i++) id += ('0'+bytes[i].toString(16)).slice(-2);
    if (/^0+$/.test(id)) throw new Error('random');
    return {base:base,ticket:ticket,label:id.slice(0,8).toUpperCase(),event:id.slice(8),phase:'checking'};
  }
  function exact(msg,fields) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return false;
    var keys = Object.keys(msg).sort();
    return keys.length === fields.split(' ').length && keys.join(' ') === fields;
  }
  var used = [];
  function config(msg, reply) {
    // Observe only. Even after suspended timers, leave teardown to the
    // existing deadline/operation guards. Never expose a grant or its scope.
    if (msg && msg.op === 'status') {
      if (!exact(msg,'op')) return reply('blocked');
      var status = expired() ? 'none' : gate || (auto && auto.opening) ? 'pending' : reader ? 'temporary' : 'none';
      return reply(prefs && status !== 'pending' ? status+':'+prefs.read().state : status);
    }
    if (msg && msg.op === 'saveStatus') return reply(saveStatus(msg));
    if (expired()) { if (saving) saveFailed('expired'); else reset(false,'expired'); }
    if (exact(msg,'op') && msg.op === 'disconnect') {
      disconnect(); notify({State:'setup'}); return reply('disconnected');
    }
    if (!msg || typeof msg.ticket !== 'string' || !/^[0-9a-f]{32}$/.test(msg.ticket)) return reply('blocked');
    if (prefs && msg.op === 'prepareForget' && exact(msg,'op ticket')) return reply(prepareRemoval(msg.ticket));
    if (removal && exact(msg,'op ticket token') && msg.ticket === removal.ticket && msg.token === removal.token &&
        (msg.op === 'forget' || msg.op === 'cancelForget')) {
      var intent = removal, elapsed = now()-intent.since;
      retireRemoval();
      if (msg.op === 'cancelForget') return reply('discarded');
      if (!(elapsed >= 0 && elapsed < 30000)) return reply('blocked');
      // Only a definite mismatch is inert. A successful or uncertain
      // deletion must still end access and cancel outstanding requests.
      var result = prefs.remove(intent.raw);
      if (result === 'blocked') return reply(result);
      disconnect();
      receipt = null;
      notify({State:'setup'});
      return reply(result);
    }

    if (msg.op === 'abandon' && exact(msg,'op ticket') && gate && gate.ticket === msg.ticket) {
      reset(); notify({State:'setup'}); return reply('disconnected');
    }
    // A previous 'none' is not permission to replace a newer setup or trip.
    var saved = !!prefs && msg.saved === true && msg.idle === true &&
      (exact(msg,'base idle op saved ticket') || (exact(msg,'base edit idle op saved ticket') && msg.edit === 'cart-v2'));
    var phoneSave = msg.save === SAVE_CONSENT && msg.idle === true && msg.edit === 'cart-v2' &&
      exact(msg,'base edit idle op save ticket');
    var idle = phoneSave || saved || (exact(msg,'base edit idle op ticket') && msg.idle === true);
    var cart = (idle || exact(msg,'base edit op ticket')) && msg.edit === 'cart-v2';
    if (msg.op === 'verify' && (exact(msg,'base op ticket') || cart || saved)) {
      var started = now();
      // Legacy forms may supersede an unfinished setup, never a live grant.
      if (auto && auto.opening) return reply('pending');
      if (reader) return reply('temporary');
      if (gate && (idle || gate.phoneSave)) return reply('pending');
      if (phoneSave) {
        var storage = prefs ? prefs.read().state : 'unavailable';
        if (storage !== 'empty') return reply(storage === 'unavailable' ? 'noStorage' : 'replaced');
      }
      var selected = saved ? prefs.read().record : null;
      if (saved && (!selected || msg.base !== selected.base)) return reply('blocked');
      if (used.length >= 128 || used.indexOf(msg.ticket) >= 0) return reply('blocked');
      used.push(msg.ticket);
      if (typeof env.btoa !== 'function' || typeof env.setTimeout !== 'function' ||
          typeof env.clearTimeout !== 'function') return reply('blocked');
      reset();
      launchTag=undefined;
      notify({State:'setup'});
      try { gate = challenge(msg.base,msg.ticket); } catch (ignore) { return reply('blocked'); }
      gate.edit = cart;
      gate.saved = selected;
      gate.phoneSave = phoneSave;
      var preflight = gate;
      // Check address starts one deadline. No later phase can renew it.
      setupStarted = setupSeen = started;
      setupInvalid = false;
      var left = setupRemaining(now());
      if (!left) { reset(); return reply('expired'); }
      port = transport(env,gate.base,gate.edit);
      gate.pending = reply;
      arm(left);
      return port.open(function(state) {
        if (gate !== preflight) return;
        gate.pending = null;
        if (expired()) state = 'expired';
        if (state !== 'verified') { reset(); return reply(state); }
        gate.phase = 'confirm';
        notify({State:gate.edit?'confirmCart':'confirm',Hint:gate.label,Token:gate.event});
        reply((gate.phoneSave?'verifiedSave:':gate.edit?'verifiedEdit:':'verified:')+gate.label);
      });
    }
    if (!gate || gate.ticket !== msg.ticket || gate.label !== msg.label || gate.base !== msg.base)
      return reply('blocked');
    var fields = (gate.edit ? 'base edit' : 'base') + ' label op' + (gate.saved ? ' saved' : gate.phoneSave ? ' save' : '') + ' ticket';
    if (msg.op === 'proceed' && exact(msg,fields) && (!gate.saved || msg.saved === true) &&
        (!gate.edit || msg.edit === 'cart-v2') && (!gate.phoneSave || msg.save === SAVE_CONSENT)) {
      if (gate.phase === 'confirm') return reply('waiting');
      if (gate.phase !== 'approved') return reply('blocked');
      gate.phase = 'allowed';
      return reply(gate.phoneSave?'allowedSave':gate.edit?'allowedEdit':'allowed');
    }
    var handoff = gate.phoneSave ? msg.op === 'connectSave' && msg.save === SAVE_CONSENT &&
      exact(msg,'base consent editConsent label login op pass returns save ticket') : gate.saved ? msg.op === 'restore' && exact(msg,gate.edit ?
      'base consent editConsent label op returns ticket' : 'base consent label op ticket') :
      msg.op === 'connect' && exact(msg,gate.edit ? 'base consent editConsent label login op pass returns ticket' :
        'base consent label login op pass ticket');
    if (handoff && gate.phase === 'allowed' && msg.consent === true &&
        (!gate.edit || (msg.editConsent === true && msg.returns === true))) {
      var since = now();
      if (expired(since)) { reset(false,'expired'); notify({State:'expired'}); return reply('blocked'); }
      accessRemaining(since);
      if (!canStartAccess(since)) { reset(); notify({State:'expired'}); return reply('blocked'); }
      retireRemoval();
      if (gate.phoneSave) return startSave(msg,reply,since);
      var input = msg;
      if (gate.saved) {
        // Never attach credentials to the original bridge object. Re-read
        // the exact selected record after approval, never alias by address.
        var stored = prefs.read().record;
        if (!stored || JSON.stringify(stored) !== JSON.stringify(gate.saved)) {
          reset(); notify({State:'setup'}); return reply('blocked');
        }
        expectedUser = stored.uid;
        boundRecord = JSON.stringify(stored);
        input = {base:stored.base,login:stored.login,pass:stored.pass,consent:true,
          editConsent:gate.edit,returns:gate.edit};
      }
      if (!port.authorize(input)) { reset(); notify({State:'setup'}); return reply('blocked'); }
      if (expired()) { reset(false,'expired'); notify({State:'expired'}); return reply('blocked'); }
      // Back may be in transit when the phone finishes connecting. Retain
      // only this event identifier, not the preflight or submitted fields.
      editing = gate.edit;
      launchTag=undefined;
      sessionEvent = gate.event;
      gate = null;
      startAccess(since,true);
      reader = editing ? require('./editor')(bound(port),function(){return challenge(null,null).event;},nextToken) : client(bound(port),null,nextToken);
      var event = sessionEvent;
      if (reply('linked') !== false && event === sessionEvent) notify({State:'linked',Token:event});
    } else reply('blocked');
  }
  // Only a native launch can start a saved read. PKJS ready, ordinary sync,
  // configuration status and page visibility never consult the network for it.
  function launch(reply,scope,seq,remember) {
    var needsTimer = !scope && expiry === undefined;
    if (needsTimer) {
      var time = now();
      accessRemaining(time);
      if (!canStartAccess(time)) return reply({State:'expired'});
    }
    var result = prefs ? prefs.read() : {state:'unavailable'};
    if (!result.record) {
      if (scope) reset();
      else endAccess();
      return reply({State:result.state === 'empty' ? 'noLogin' :
        result.state === 'invalid' ? 'badSave' : 'noStorage'});
    }
    var account = result.record, shopping = account.v === 2 || !!scope;
    var issued = remember ? auto.issued : null;
    var approvedStore = scope ? auto.activeStore : undefined;
    if (scope) {
      // Promotion consumes the local ticket, not the read session's age.
      // A new connection and editor must observe the exact approved scope.
      if (auto.raw !== JSON.stringify(account)) { reset(); return reply({State:'replaced'}); }
      reader.close();
      reader = null;
    } else if (needsTimer) {
      var since = now(), left = accessRemaining(since);
      if (!canStartAccess(since)) return reply({State:'expired'});
      if (left) arm(left);
      else startAccess(since,false);
    }
    if (expired()) { reset(); return reply({State:'expired'}); }
    auto = {raw:JSON.stringify(account),opening:true,promoting:!!scope,seq:seq,remember:remember,issued:issued,
      savedShopping:account.v === 2 || remember === true};
    expectedUser = account.uid;
    var active = port = transport(env,account.base,shopping);
    active.open(function(state){
      if (port !== active) return;
      var error = ended();
      if (error) { reset(); return reply({State:error}); }
      if (state !== 'verified' || !active.authorize({base:account.base,login:account.login,pass:account.pass,
          consent:true,editConsent:shopping,returns:shopping})) {
        reset(); return reply({State:state === 'verified' ? 'blocked' : state});
      }
      editing = shopping;
      reader = editing ? require('./editor')(bound(active),function(){return challenge(null,null).event;},nextToken,scope,approvedStore) : client(bound(active),{
        observe:function(session,uid,scope){ auto.scope = scope; auto.activeStore = session.activeStoreId; },
        capture:function(){}
      },nextToken);
      watch('sync',reply,undefined,undefined,seq);
    });
  }
  function watch(op, reply, token, ref, seq, generation) {
    var recovery=op==='sync' && token==='recover';
    // A generation is correlation, not an action token. Reject an old
    // watch before touching the grant, live editor or any operation timer.
    if (recovery && (!launchTag || generation!==launchTag)) return;
    if (op==='sync' && seq!==undefined) reply=tagged(reply,launchTag || nextLaunch());
    var switchRequest = op === 'switchStore' || op === 'switchNext';
    var picker = switchRequest || ['stores','storeNext','storePrev','storeBack'].indexOf(op) >= 0;
    var sharedGate = op === 'allowShared' || op === 'sharedBack';
    var sharedReturn = ['returnPick','returnBack','returnYes'].indexOf(op) >= 0;
    if (['launch','shop','rememberShop','sync','cancel','disconnect','approve','approveCart','check','retryCheck','return','undo',
         'list','review','prev','next'].indexOf(op) < 0 && !picker && !sharedGate && !sharedReturn) return reply({State:'stale'});
    if (op === 'launch') {
      if (token !== undefined || ref !== undefined) return reply({State:'stale'});
      if (expired()) { if (saving) saveFailed('expired'); else reset(false,'expired'); }
      if (gate) return reply({State:'busy'});
      if (auto && auto.opening && !auto.promoting && seq !== undefined && seq === auto.seq) return;
      reply=tagged(reply,nextLaunch());
      if (auto && auto.opening && !auto.promoting) {
        // A retransmission already has a reply pending. A reopened watch
        // cannot accept that Seq: retire only the obsolete saved read,
        // not an independently prepared Forget, and revalidate from scratch.
        endAccess(true);
        return launch(reply,null,seq);
      }
      var unresolved = editing && reader && reader.unresolved();
      var liveRoute = editing && reader && reader.routing();
      if (unresolved || liveRoute) {
        var endedEdit = ended();
        if (endedEdit) { reset(false,endedEdit); return reply({State:endedEdit}); }
      }
      if ((reader && !auto && (!expectedUser || (boundRecord && !editing))) ||
          ((unresolved || liveRoute) && (boundRecord || (auto && auto.savedShopping)))) {
        // Never substitute a different saved login. Revalidate a live
        // shopping session on its own transport, scope and original clock.
        stopDeadline();
        if (editing) {
          if (!port.interrupt()) { reset(); return reply({State:'blocked'}); }
          reader = reader.reopen();
          reopening = true;
        } else {
          if (!port.viewOnly()) { reset(); return reply({State:'blocked'}); }
          reader.interrupt();
        }
        return watch('sync',reply,undefined,undefined,seq);
      }
      // Reopen against current server state with a fresh transport and
      // actions, but keep the fixed deadline of still-live phone access.
      reset(true);
      return launch(reply,null,seq);
    }
    if (op === 'disconnect') disconnect();
    if (expired()) { if (saving) saveFailed('expired'); else reset(false,'expired'); return reply({State:'expired'}); }
    if (op === 'cancel') {
      if (!token || token !== (gate ? gate.event : sessionEvent)) return reply({State:'stale'});
      if (gate) reset();
      else disconnect();
      return reply({State:'setup'});
    }
    if (op === 'approveEdit') return reply({State:'stale'});
    if (op === 'approve' || op === 'approveCart') {
      if (!gate || gate.phase !== 'confirm' || gate.event !== token || gate.edit !== (op === 'approveCart')) return reply({State:'stale'});
      gate.phase = 'approved';
      return reply({State:gate.edit?'approvedCart':'approved'});
    }
    if (op === 'shop' || op === 'rememberShop') {
      if (!auto || !auto.scope || auto.opening || editing || deadline !== undefined ||
          !auto.ticket || token !== auto.ticket || ref !== undefined) return reply({State:'stale'});
      auto.ticket = null;
      var age = now()-auto.issued;
      if (!(age >= 0 && age < 120000)) return reply({State:'stale'});
      if (ended()) { reset(); return reply({State:'replaced'}); }
      return launch(reply,auto.scope,seq,op === 'rememberShop');
    }
    var lost = editing && recovery;
    if (lost && reader && !reader.acceptsRecovery(seq,overrun && overrun.seq)) return;
    if ((reopening || (auto && auto.opening)) && deadline !== undefined) return reply({State:'busy'});
    if (!reader) return reply({State:'setup'});
    if (auto && (op === 'sync' || op === 'next' || op === 'prev' || op === 'list' || op === 'review')) auto.ticket = null;
    var reason = ended();
    if (reason) { reset(false,reason); return reply({State:reason}); }
    // Nothing else may reply on the Seq of an operation still being settled.
    if (overrun && seq !== undefined && overrun.seq === seq) return;
    // A watch that lost its write reply has already dropped the queue.
    // Supersede the old request before starting a fresh read.
    if (lost) {
      stopDeadline();
      reader.readRecovery(seq,ref);
      if (!port.interrupt()) { reset(); return reply({State:'blocked'}); }
    } else if (deadline !== undefined) return reply({State:'busy'});
    var manual=op==='retryCheck' && editing;
    var editRequest = editing && (op === 'check' || op === 'undo' || op === 'return' || op === 'returnYes' || switchRequest || manual);
    var submitted = false, recovering = lost;
    var mutationCutoff;
    function transient(state) {
      var qualifies=!!(submitted && overrun && overrun.sawTransient);
      stopDeadline();
      if (expired()) return deliver({State:'expired'});
      var decision=qualifies || (manual && submitted) ? {seq:seq,offer:qualifies} : null;
      reader.interrupt(null,editRequest && !submitted,decision);
      if (!port.interrupt()) return deliver({State:'blocked'});
      if (recovering) return deliver({State:submitted ? 'unknown' : state});
      if (manual && !submitted) { recovering=true;return deliver({State:state}); }
      if (mutationCutoff && now() >= mutationCutoff) {
        recovering=true;
        return deliver({State:submitted ? 'unknown' : 'timeout'});
      }
      // A single, independent GET-only pass. Never re-enter the edit path.
      recovering = true;
      budget(false);
      if ((qualifies || manual) && seq !== undefined) notify({State:'checkingCart',Seq:seq});
      reader.run('sync',deliver,undefined,undefined,seq);
    }
    function budget(write) {
      var start = now(), max = write ? 8000 : 18000;
      // The watch gives either edit 29s. Leave 2s for the bridge. A
      // deliberate retry shares that window across fresh validation,
      // its one POST, and any remaining read-only reconciliation.
      if (!mutationCutoff && (manual || (write && op==='check'))) mutationCutoff=start+27000;
      if (manual && !write && !recovering) max=9000;
      if (mutationCutoff) max=Math.min(max,Math.max(0,mutationCutoff-start));
      function timeout() {
        if (overrun !== checkTime) return;
        if (editing && !reopening && !(auto && auto.opening)) return transient('timeout');
        reset();
        reply({State:'timeout'});
      }
      function checkTime() {
        var age = now()-start;
        if (age < 0 || age >= max) { timeout(); return true; }
        return false;
      }
      checkTime.submitted = function(){ submitted = true; };
      checkTime.seq = seq;
      checkTime.retryCheck=write && op==='check';
      checkTime.until=start+max;
      if (manual && !write && !recovering) checkTime.beginRetry=function(){
        if (checkTime()) return false;
        stopDeadline();budget(true);return true;
      };
      overrun = checkTime;
      deadline = env.setTimeout(timeout,max);
    }
    if (op === 'sync' || editRequest) budget(editRequest && !manual);
    if (!editing && (op === 'check' || op === 'retryCheck' || op === 'undo' || op === 'return' || picker || sharedGate || sharedReturn)) return reply({State:'stale'});
    function deliver(page) {
      if (op === 'sharedBack' && page.State === 'setup') disconnect();
      if (switchRequest && page.refreshStore) return transient('unknown');
      if (reopening) {
        reopening = false;
        if (!page.Title || page.Hint !== 'EDIT') { reset(); return reply(page); }
        page.Hint = 'SHOP';
      }
      if (auto && auto.opening && !page.Title) { reset(); return reply(page); }
      if (editing && (page.State === 'offline' || page.State === 'timeout' || page.State === 'unknown') && !recovering)
        return transient(page.State);
      stopDeadline();
      // If the advance may have landed, an invalid follow-up snapshot is
      // an unresolved switch, not a validation error before submission.
      if (recovering && submitted && (page.State === 'offline' || page.State === 'timeout' ||
          (switchRequest && (page.State === 'stale' || page.State === 'invalid')))) page = {State:'unknown'};
      if (!switchRequest && (page.Notice === 'switched' || page.Notice === 'switchRejected')) page.Notice = 'switchUncertain';
      if (lost && page.Title && page.Hint === 'EDIT' && ['storeChanged','switchUncertain','membersChanged'].indexOf(page.Notice)<0)
        page.Notice = 'reconciled';
      if (recovering && page.Title && page.Hint === 'EDIT' && page.State !== 'retryOffer') {
        if (editRequest && !submitted) page.Notice = 'skipped';
        else if (!page.Notice) page.Notice = 'online';
      }
      if (editing && ['solo','replaced','closed'].indexOf(page.State) >= 0) reset();
      if (page.State === 'auth' || page.State === 'expired' || page.State === 'blocked') reset();
      if (auto && auto.opening && editing && page.Title && page.Hint === 'EDIT') {
        // Persist base consent only after a fresh scoped snapshot. No cart
        // mutation, token, scope, timestamp or receipt belongs in preferences.
        if (auto.remember) {
          var age = now()-auto.issued;
          if (!(age >= 0 && age < 120000) || !remainingMs()) { reset(); return reply({State:'expired'}); }
          var saved = prefs.rememberShopping(auto.raw);
          if (!saved) { reset(); return reply({State:'saveUnknown'}); }
          auto.raw = saved;
        }
        if (auto.remember || !auto.promoting) page.Hint = 'SHOP';
      }
      if (auto) auto.opening = false;
      if (auto && page.Title && !editing) {
        try { auto.issued = now(); auto.ticket = challenge(null,null).event; page.Hint = 'V'+auto.ticket; }
        catch (ignore) { reset(); return reply({State:'blocked'}); }
      }
      if (reader && page.Title) {
        var left = remainingMs();
        if (!left) { reset(); return reply({State:'expired'}); }
        accessEstablished = true;
        // Whole seconds are only a watch UI hint, not authorization.
        page.Token = Math.ceil(left/1000);
      }
      reply(page);
    }
    if (editing) reader.run(op,deliver,token,ref,seq);
    else reader.run(op,deliver,null,ref);
  }
  function article(ref,index,reply) {
    // Keep article responses out of an outstanding write/read's bridge turn.
    // No action, TTL, network reads or session transitions on this path.
    if (deadline !== undefined || reopening || (auto && auto.opening)) return;
    var data='';
    if (reader && !ended()) {
      try { data=reader.article(ref,index) || ''; } catch (ignore) {}
    }
    reply({State:'article',Ref:ref,DetailPage:index,Article:data});
  }
  return {watch:watch,config:config,article:article};
};