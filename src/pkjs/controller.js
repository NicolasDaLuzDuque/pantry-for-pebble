"use strict";
var transport = require('./transport');
var client = require('./client');
// Live pilot: expose opt-in only. Ordinary sign-in never saves.
var SAVED_SIGN_IN = true;
// Match ACCESS_MAX_SECONDS on the watch. Setup and storage intents use
// separate, short deadlines and never inherit the access window.
var ACCESS_MAX_MS = 4 * 60 * 60 * 1000;
module.exports = function controller(env, notify) {
  var prefs = SAVED_SIGN_IN ? require('./remember')(env) : null;
  var draft, draftTimer, expectedUser, removal, auto, boundRecord;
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
  function discard() {
    if (draftTimer !== undefined) env.clearTimeout(draftTimer);
    draft = draftTimer = undefined;
  }
  function stageSave(msg) {
    // A settings page retained from a view-only release cannot opt in to
    // shopping. Bind both its staged and final messages to that disclosure.
    draft = {ticket:msg.ticket,label:msg.label,base:msg.base,login:msg.login,pass:msg.pass,
      shopping:msg.remember === 'shop-v2',since:now()};
    var armed = draftTimer = env.setTimeout(function(){ if (armed === draftTimer) discard(); },120000);
  }
  var deadline, overrun, editing, reopening, port, gate, sessionEvent, reader, expiry, setupStarted;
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
  function expired() {
    if (expiry === undefined) return false;
    if (setupStarted === undefined) return !remainingMs();
    var age = now()-setupStarted;
    return age < 0 || age >= 120000;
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
      reset();
      notify({State:'expired'});
    }, ms);
  }
  function startAccess(since, established) {
    setupStarted = undefined;
    accessUntil = since+ACCESS_MAX_MS;
    accessSeen = since;
    accessEstablished = established;
    accessInvalid = false;
    arm(ACCESS_MAX_MS);
  }
  // Check again after every await: app timers can be suspended with the phone.
  function ended() {
    if (expired()) return 'expired';
    if ((auto && auto.raw !== prefs.snapshot()) || (boundRecord && boundRecord !== prefs.snapshot())) return 'replaced';
  }
  function bound(active) {
    function guard(fn) {
      return function(){
        var args = Array.prototype.slice.call(arguments), done = args.pop();
        if (active !== port) return;
        var stop = ended();
        if (stop) return done(stop);
        var turn = overrun;
        if (turn && turn(fn === active.change)) return;
        args.push(function(error,data) {
          if (active !== port || turn !== overrun) return;
          var stop = ended();
          if (stop) return done(stop);
          if (!error && args[0] === '/ocs/v2.php/cloud/user') {
            // Validate the canonical account before the first trip request.
            if (expectedUser && (!data || data.id !== expectedUser)) return done('auth');
            if (draft && data) draft.uid = data.id;
          }
          // Let the reader validate denial and membership first, even if a
          // timer was suspended. Every next request is separately guarded.
          if (fn === active.change && (!error || error === 'timeout' || error === 'offline') && turn && turn()) return;
          done(error,data);
        });
        // The saved-record bridge and operation budget check run above.
        // Sample again immediately before dispatch, including for a POST.
        if (expired()) return done('expired');
        fn.apply(active,args);
      };
    }
    return {close:active.close, get:guard(active.get), change:guard(active.change),
      overdue:function(){return overrun && overrun();}};
  }
  function stopDeadline() {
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
  function reset(keepClock) {
    var pending = gate && gate.pending;
    retireRemoval();
    discard();
    endAccess(keepClock);
    gate = null;
    if (pending) pending('blocked');
  }
  function disconnect() {
    if (accessUntil !== undefined) remainingMs();
    accessUntil = undefined;
    reset();
  }
  // Non-secret freshness tag, not an authorization mechanism. The timestamp
  // and random boot salt separate restarts without requiring storage in PKJS.
  var salt, serial = 0;
  function nextToken() {
    if (!salt) {
      var parts = [];
      try { parts = env.crypto.getRandomValues(new Uint32Array(3)); }
      catch (ignore) {
        for (var i=0;i<3;i++) parts.push(Math.floor(Math.random()*4294967296));
      }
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
    if (expired()) reset();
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
      notify({State:'setup'});
      return reply(result);
    }
    if (prefs && draft && exact(msg,'label op ticket') && msg.ticket === draft.ticket && msg.label === draft.label) {
      if (msg.op === 'discard') { discard(); return reply('discarded'); }
      if (msg.op === (draft.shopping ? 'saveShop' : 'remember')) {
        var age = now()-draft.since;
        if (!(age >= 0 && age < 120000)) { discard(); return reply('blocked'); }
        if (!draft.validated || deadline !== undefined) return reply('notReady');
        var candidate = draft;
        discard();
        var outcome = prefs.save(candidate);
        if (outcome.state === 'saved') { expectedUser = candidate.uid; boundRecord = outcome.raw; }
        return reply(outcome.state);
      }
    }
    if (msg.op === 'abandon' && exact(msg,'op ticket') && gate && gate.ticket === msg.ticket) {
      reset(); notify({State:'setup'}); return reply('disconnected');
    }
    // A previous 'none' is not permission to replace a newer setup or trip.
    var saved = !!prefs && msg.saved === true && msg.idle === true &&
      (exact(msg,'base idle op saved ticket') || (exact(msg,'base edit idle op saved ticket') && msg.edit === 'cart-v2'));
    var idle = saved || (exact(msg,'base edit idle op ticket') && msg.idle === true);
    var cart = (idle || exact(msg,'base edit op ticket')) && msg.edit === 'cart-v2';
    if (msg.op === 'verify' && (exact(msg,'base op ticket') || cart || saved)) {
      // Legacy forms may supersede an unfinished setup, never a live grant.
      if (auto && auto.opening) return reply('pending');
      if (reader) return reply('temporary');
      if (idle && gate) return reply('pending');
      var selected = saved ? prefs.read().record : null;
      if (saved && (!selected || msg.base !== selected.base)) return reply('blocked');
      if (used.length >= 128 || used.indexOf(msg.ticket) >= 0) return reply('blocked');
      used.push(msg.ticket);
      if (typeof env.btoa !== 'function' || typeof env.setTimeout !== 'function' ||
          typeof env.clearTimeout !== 'function') return reply('blocked');
      reset();
      notify({State:'setup'});
      try { gate = challenge(msg.base,msg.ticket); } catch (ignore) { return reply('blocked'); }
      gate.edit = cart;
      gate.saved = selected;
      port = transport(env,gate.base,gate.edit);
      gate.pending = reply;
      return port.open(function(state) {
        gate.pending = null;
        if (state !== 'verified') { reset(); return reply(state); }
        gate.phase = 'confirm';
        setupStarted = now();
        arm(120000);
        notify({State:gate.edit?'confirmCart':'confirm',Hint:gate.label,Token:gate.event});
        reply((gate.edit?'verifiedEdit:':'verified:')+gate.label);
      });
    }
    if (!gate || gate.ticket !== msg.ticket || gate.label !== msg.label || gate.base !== msg.base)
      return reply('blocked');
    var fields = (gate.edit ? 'base edit' : 'base') + ' label op' + (gate.saved ? ' saved' : '') + ' ticket';
    if (msg.op === 'proceed' && exact(msg,fields) && (!gate.saved || msg.saved === true) &&
        (!gate.edit || msg.edit === 'cart-v2')) {
      if (gate.phase === 'confirm') return reply('waiting');
      if (gate.phase !== 'approved') return reply('blocked');
      gate.phase = 'allowed';
      return reply(gate.edit?'allowedEdit':'allowed');
    }
    var optIn = prefs && !gate.saved && gate.edit && (msg.remember === true || msg.remember === 'shop-v2') &&
      exact(msg,'base consent editConsent label login op pass remember returns ticket');
    var handoff = gate.saved ? msg.op === 'restore' && exact(msg,gate.edit ?
      'base consent editConsent label op returns ticket' : 'base consent label op ticket') :
      msg.op === 'connect' && (optIn || exact(msg,gate.edit ? 'base consent editConsent label login op pass returns ticket' :
        'base consent label login op pass ticket'));
    if (handoff && gate.phase === 'allowed' && msg.consent === true &&
        (!gate.edit || (msg.editConsent === true && msg.returns === true))) {
      var since = now();
      accessRemaining(since);
      if (!canStartAccess(since)) { reset(); notify({State:'expired'}); return reply('blocked'); }
      var input = msg;
      if (gate.saved) {
        // Never attach credentials to the original bridge object. Re-read
        // the exact selected record after approval, never alias by address.
        var stored = prefs.read().record;
        if (!stored || JSON.stringify(stored) !== JSON.stringify(gate.saved)) {
          reset(); notify({State:'setup'}); return reply('blocked');
        }
        expectedUser = stored.uid;
        if (!gate.edit) boundRecord = JSON.stringify(stored);
        input = {base:stored.base,login:stored.login,pass:stored.pass,consent:true,
          editConsent:gate.edit,returns:gate.edit};
      }
      if ((optIn && prefs.read().state !== 'empty') || !port.authorize(input)) { reset(); notify({State:'setup'}); return reply('blocked'); }
      retireRemoval();
      if (optIn) stageSave(msg);
      // Back may be in transit when the phone finishes connecting. Retain
      // only this event identifier, not the preflight or submitted fields.
      editing = gate.edit;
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
    auto = {raw:JSON.stringify(account),opening:true,promoting:!!scope,seq:seq,remember:remember,issued:issued};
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
      reader = editing ? require('./editor')(bound(active),function(){return challenge(null,null).event;},nextToken,scope) : client(bound(active),{
        observe:function(session,uid,scope){ auto.scope = scope; },
        capture:function(){}
      },nextToken);
      watch('sync',reply);
    });
  }
  function watch(op, reply, token, ref, seq) {
    if (['launch','shop','rememberShop','sync','cancel','disconnect','approve','approveCart','check','return','undo',
         'list','review','prev','next'].indexOf(op) < 0) return reply({State:'stale'});
    if (op === 'launch') {
      if (token !== undefined || ref !== undefined) return reply({State:'stale'});
      if (expired()) reset();
      if (gate) return reply({State:'busy'});
      if (auto && auto.opening && !auto.promoting) {
        // A retransmission already has a reply pending. A reopened watch
        // cannot accept that Seq: retire only the obsolete saved read,
        // not an independently prepared Forget, and revalidate from scratch.
        if (seq !== undefined && seq === auto.seq) return;
        endAccess(true);
        return launch(reply,null,seq);
      }
      if (reader && !auto && (!expectedUser || (boundRecord && !editing))) {
        // Never substitute a different saved login. Revalidate a live
        // shopping session on its own transport, scope and original clock.
        discard();
        stopDeadline();
        if (editing) {
          if (!port.interrupt()) { reset(); return reply({State:'blocked'}); }
          var fresh = reader.reopen();
          if (!fresh) { reset(); return reply({State:'unknown'}); }
          reader = fresh;
          reopening = true;
        } else {
          if (!port.viewOnly()) { reset(); return reply({State:'blocked'}); }
          reader.interrupt();
        }
        return watch('sync',reply);
      }
      // Reopen against current server state with a fresh transport and
      // actions, but keep the fixed deadline of still-live phone access.
      reset(true);
      return launch(reply,null,seq);
    }
    if (op === 'disconnect') disconnect();
    if (expired()) { reset(); return reply({State:'expired'}); }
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
    if ((reopening || (auto && auto.opening)) && deadline !== undefined) return reply({State:'busy'});
    if (!reader) return reply({State:'setup'});
    if (auto && (op === 'sync' || op === 'next' || op === 'prev' || op === 'list' || op === 'review')) auto.ticket = null;
    if (ended()) { reset(); return reply({State:'replaced'}); }
    // A watch that lost its write reply has already dropped the queue.
    // Supersede even an in-flight precheck before starting a fresh read.
    var lost = editing && op === 'sync' && token === 'recover';
    if (lost) {
      discard();
      stopDeadline();
      var malformed = reader.interrupt(ref);
      if (!port.interrupt()) { reset(); return reply({State:'blocked'}); }
      if (malformed) return reply({State:'invalid'});
    } else if (deadline !== undefined) return reply({State:'busy'});
    var editRequest = editing && (op === 'check' || op === 'undo' || op === 'return');
    var submitted = false, recovering = false;
    function transient(state) {
      discard();
      stopDeadline();
      if (expired()) return deliver({State:'expired'});
      var invalid = reader.interrupt(null,editRequest && !submitted);
      if (!port.interrupt()) return deliver({State:'blocked'});
      if (invalid) return deliver({State:'invalid'});
      if (recovering) return deliver({State:submitted ? 'unknown' : state});
      // A single, independent GET-only pass. Never re-enter the edit path.
      recovering = true;
      budget(false);
      reader.run('sync',deliver);
    }
    function budget(write) {
      var start = now();
      function timeout() {
        if (overrun !== checkTime) return;
        if (editing && !reopening && !(auto && auto.opening)) return transient('timeout');
        reset();
        reply({State:'timeout'});
      }
      function checkTime(post) {
        var age = now()-start;
        if (age < 0 || age >= (write && submitted ? 45000 : 18000)) { timeout(); return true; }
        if (post) submitted = true;
        return false;
      }
      overrun = checkTime;
      deadline = env.setTimeout(timeout,write?45000:18000);
    }
    if (op === 'sync' || editRequest) budget(editRequest);
    if (!editing && (op === 'check' || op === 'undo' || op === 'return')) return reply({State:'stale'});
    function deliver(page) {
      // Validation requires the full, authenticated, scoped edit snapshot.
      // Only a separate deliberate phone action can commit the draft.
      if (draft) {
        if (op === 'sync' && page.Title && page.Hint === 'EDIT' && draft.uid) draft.validated = true;
        else discard();
      }
      if (reopening) {
        reopening = false;
        if (!page.Title || page.Hint !== 'EDIT') { reset(); return reply(page); }
        page.Hint = 'SHOP';
      }
      if (auto && auto.opening && !page.Title) { reset(); return reply(page); }
      if (editing && (page.State === 'offline' || page.State === 'timeout') && !recovering)
        return transient(page.State);
      stopDeadline();
      if (recovering && submitted && (page.State === 'offline' || page.State === 'timeout')) page = {State:'unknown'};
      if (lost && page.Title && page.Hint === 'EDIT') page.Notice = 'reconciled';
      if (recovering && page.Title && page.Hint === 'EDIT') {
        if (editRequest && !submitted) page.Notice = 'skipped';
        else if (!page.Notice) page.Notice = 'online';
      }
      if (editing && ['solo','replaced','closed'].indexOf(page.State) >= 0) reset();
      if (page.State === 'auth' || page.State === 'expired' || page.State === 'blocked') reset();
      if (auto && auto.opening && editing && page.Title && page.Hint === 'EDIT') {
        // Persist consent only after a fresh scoped solo snapshot. No cart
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
    if (editing) reader.run(op,deliver,token,ref);
    else reader.run(op,deliver,null,false,ref);
  }
  return {watch:watch,config:config};
};