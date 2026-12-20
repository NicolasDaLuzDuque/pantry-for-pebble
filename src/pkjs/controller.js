// SPDX-License-Identifier: GPL-3.0-only
"use strict";
var transport = require('./transport');
var client = require('./client');
// Live pilot: expose opt-in only. Ordinary sign-in never saves.
var SAVED_SIGN_IN = true;
module.exports = function controller(env, notify) {
  var prefs = SAVED_SIGN_IN ? require('./remember')(env) : null;
  var draft, draftTimer, expectedUser, removal;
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
    draft = {ticket:msg.ticket,label:msg.label,base:msg.base,login:msg.login,pass:msg.pass,since:now()};
    var armed = draftTimer = env.setTimeout(function(){ if (armed === draftTimer) discard(); },120000);
  }
  var deadline, overrun, editing, demo, port, gate, sessionEvent, reader, expiry, started, duration;
  function now() { return env.now ? env.now() : Date.now(); }
  function expired() {
    var age = now()-started;
    return expiry !== undefined && (age < 0 || age >= duration);
  }
  function arm(ms) {
    if (expiry !== undefined) env.clearTimeout(expiry);
    started = now();
    duration = ms;
    var armed = expiry = env.setTimeout(function() {
      if (expiry !== armed) return;
      reset();
      notify({State:'expired'});
    }, ms);
  }
  // Check again after every await: app timers can be suspended with the phone.
  function bound(active) {
    function guard(fn) {
      return function(){
        var args = Array.prototype.slice.call(arguments), done = args.pop();
        if (active !== port) return;
        if (expired()) return done('expired');
        var turn = overrun;
        if (turn && turn(fn === active.change)) return;
        args.push(function(error,data) {
          if (active !== port || turn !== overrun) return;
          if (expired()) return done('expired');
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
  function reset() {
    var pending = gate && gate.pending;
    retireRemoval();
    discard();
    stopDeadline();
    if (expiry !== undefined) env.clearTimeout(expiry);
    expiry = undefined;
    if (reader) reader.close();
    else if (port) port.close();
    demo = editing = false;
    reader = port = gate = sessionEvent = expectedUser = null;
    if (pending) pending('blocked');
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
  function loadDemo(preset) {
    reset();
    demo = true;
    reader = require('./fixture')(preset,nextToken);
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
      var status = expired() || demo ? 'none' : gate ? 'pending' : reader ? 'temporary' : 'none';
      return reply(prefs && status !== 'pending' ? status+':'+prefs.read().state : status);
    }
    if (expired()) reset();
    if (exact(msg,'op') && (msg.op === 'sample' || msg.op === 'noTrip')) {
      loadDemo(msg.op);
      notify({State:'sample'});
      return reply('selected');
    }
    if (exact(msg,'op') && msg.op === 'disconnect') {
      reset(); notify({State:'setup'}); return reply('disconnected');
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
      reset();
      notify({State:'setup'});
      return reply(result);
    }
    if (prefs && draft && exact(msg,'label op ticket') && msg.ticket === draft.ticket && msg.label === draft.label) {
      if (msg.op === 'discard') { discard(); return reply('discarded'); }
      if (msg.op === 'remember') {
        var age = now()-draft.since;
        if (!(age >= 0 && age < 120000)) { discard(); return reply('blocked'); }
        if (!draft.validated || deadline !== undefined) return reply('notReady');
        var candidate = draft;
        discard();
        return reply(prefs.save(candidate));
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
      if (reader && !demo) return reply('temporary');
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
    var optIn = prefs && !gate.saved && gate.edit && msg.remember === true &&
      exact(msg,'base consent editConsent label login op pass remember returns ticket');
    var handoff = gate.saved ? msg.op === 'restore' && exact(msg,gate.edit ?
      'base consent editConsent label op returns ticket' : 'base consent label op ticket') :
      msg.op === 'connect' && (optIn || exact(msg,gate.edit ? 'base consent editConsent label login op pass returns ticket' :
        'base consent label login op pass ticket'));
    if (handoff && gate.phase === 'allowed' && msg.consent === true &&
        (!gate.edit || (msg.editConsent === true && msg.returns === true))) {
      var input = msg;
      if (gate.saved) {
        // Never attach credentials to the original bridge object. Re-read
        // the exact selected record after approval, never alias by address.
        var stored = prefs.read().record;
        if (!stored || JSON.stringify(stored) !== JSON.stringify(gate.saved)) {
          reset(); notify({State:'setup'}); return reply('blocked');
        }
        expectedUser = stored.uid;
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
      arm(600000);
      reader = editing ? require('./editor')(bound(port),function(){return challenge(null,null).event;},nextToken) : client(bound(port),null,nextToken);
      var event = sessionEvent;
      if (reply('linked') !== false && event === sessionEvent) notify({State:'linked',Token:event});
    } else reply('blocked');
  }
  function watch(op, reply, token, ref) {
    if (op === 'disconnect') reset();
    if (op === 'demo') {
      loadDemo();
      op = 'sync';
    }
    if (expired()) { reset(); return reply({State:'expired'}); }
    if (op === 'cancel') {
      if (!token || token !== (gate ? gate.event : sessionEvent)) return reply({State:'stale'});
      reset(); return reply({State:'setup'});
    }
    if (op === 'approveEdit') return reply({State:'stale'});
    if (op === 'approve' || op === 'approveCart') {
      if (!gate || gate.phase !== 'confirm' || gate.event !== token || gate.edit !== (op === 'approveCart')) return reply({State:'stale'});
      gate.phase = 'approved';
      return reply({State:gate.edit?'approvedCart':'approved'});
    }
    if (!reader) return reply({State:'setup'});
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
        if (editing) return transient('timeout');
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
    if ((!demo && op === 'sync') || editRequest) budget(editRequest);
    if (!editing && !demo && (op === 'check' || op === 'undo' || op === 'return')) return reply({State:'stale'});
    function deliver(page) {
      // Validation requires the full, authenticated, scoped edit snapshot.
      // Only a separate deliberate phone action can commit the draft.
      if (draft) {
        if (op === 'sync' && page.Title && page.Hint === 'EDIT' && draft.uid) draft.validated = true;
        else discard();
      }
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
      if (demo) page.Hint = 'DEMO';
      else if (reader && page.Title) page.Token = Math.floor((duration - (now()-started))/1000);
      reply(page);
    }
    if (demo || editing) reader.run(op,deliver,token,ref);
    else reader.run(op,deliver,null,false,ref);
  }
  return {watch:watch,config:config};
};