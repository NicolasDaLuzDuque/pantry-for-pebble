// SPDX-License-Identifier: GPL-3.0-only
"use strict";
var model = require('./model');
var api = '/ocs/v2.php/apps/pantry/api';
var current = api + '/shopping/sessions/current';
var identity = '/ocs/v2.php/cloud/user';
module.exports = function client(port,policy,nextScope) {
  // Scoped aliases, never server IDs or write capabilities.
  var scopeKey, activeStore, members, prefix, aliases, serial;
  function reference(id) {
    if (!aliases[id]) {
      if (++serial > 0xffffffff) throw {state:'invalid'};
      aliases[id] = ('00000000'+serial.toString(16)).slice(-8);
    }
    return aliases[id];
  }
  var view, expectedScope, uid, busy, closed, snapshot, resume, epoch=0;
  function cursor(anchor) {
    if (!view) return resume;
    var selected = view.selection(), row = anchor && view.target(anchor);
    // A watch-local highlight is presentation only, never write authority.
    if (row) selected[row.cart ? 'cart' : 'item'] = row.id;
    return selected;
  }
  function interrupt(anchor) {
    epoch++;
    resume = cursor(anchor);
    busy = false;
    snapshot = view = null;
  }
  function close() {
    closed = true;
    uid = expectedScope = null;
    interrupt();
    resume = null;
    port.close();
  }
  function render(parts,selection) {
    view = model.view(parts[1],parts[2],parts[3],parts[4],parts[5],selection,prefix,reference,
      policy && policy.sharedCart && policy.sharedCart());
    if (policy) policy.capture(parts[1],parts[4],parts[5],parts[2],parts[3]);
    return view.card();
  }
  // Apply only an acknowledged change to the validated read model.
  function project(selection,move) {
    try {
      if (move) move(snapshot[4],snapshot[5]);
      return render(snapshot,selection);
    } catch (e) {
      interrupt();
      return {State:e.state || 'invalid'};
    }
  }
  function run(op,reply,selection,anchor) {
    if (busy) return reply({State:'busy'});
    if (closed) return reply({State:op === 'sync' ? 'setup' : 'stale'});
    if (op !== 'sync') {
      if (!view || ['review','list','prev','next','stay'].indexOf(op) < 0) return reply({State:'stale'});
      try { return reply(view.card(op,anchor)); } catch (ignore) { return fail('invalid'); }
    }
    busy = true;
    var turn = epoch, previous = selection || cursor(anchor);
    resume = previous;
    snapshot = view = null;
    var paths = [identity,current], parts = [], scope, observedMembers;
    function fail(state) {
      snapshot = view = null;
      busy = false;
      if (state === 'auth') close();
      if (state === 'closed' || state === 'replaced' || state === 'auth') expectedScope = null;
      reply({State:state || 'invalid'});
    }
    function checkScope(session) {
      if (session === null && (scope || expectedScope)) throw {state:'closed'};
      var observed = model.scope(session,uid);
      var peers = policy && policy.observe(session,uid,observed);
      if ((scope && observed !== scope) || (expectedScope && observed !== expectedScope)) throw {state:'replaced'};
      if (scope && session.activeStoreId !== parts[1].activeStoreId) {
        scopeKey = undefined;
        resume = {};
        if (policy && policy.storeRace) policy.storeRace();
        throw {state:'stale'};
      }
      if (scope && observedMembers !== peers) {
        scopeKey = undefined;
        if (policy && policy.storeRace) policy.storeRace();
        throw {state:'stale'};
      }
      scope = observed;
      observedMembers = peers;
    }
    function next() {
      var path = paths[parts.length];
      port.get(path,function(error,data) {
        if (closed || turn !== epoch) return;
        if (error) return fail(error);
        var page;
        try {
          if (path === identity) {
            if (!data || typeof data.id !== 'string' || !data.id.trim() || (uid && data.id !== uid)) return fail('auth');
            uid = data.id;
          } else if (path === current) checkScope(data);
          parts.push(data);
          if (parts.length === 2) {
            var house = api + '/houses/' + data.houseId;
            var trip = house + '/shopping/sessions/' + data.id;
            paths.push(house+'/stores',house+'/categories',trip+'/items',trip+'/review',current,identity);
          }
          if (parts.length === paths.length) {
            expectedScope = scope;
            var store = parts[1].activeStoreId;
            if (scopeKey !== scope || activeStore !== store) {
              if (scopeKey !== undefined) resume = previous = null;
              if (nextScope) prefix = nextScope();
              scopeKey = scope; activeStore = store; members = observedMembers; aliases = {}; serial = 0;
            } else if (members !== observedMembers) {
              if (nextScope) prefix = nextScope();
              members = observedMembers; aliases = {}; serial = 0;
            }
            page = render(parts,previous);
            snapshot = parts;
          }
        } catch (e) { return fail(e.state); }
        if (!page) return next();
        if (port.overdue && port.overdue()) return;
        busy = false;
        reply(page);
      });
    }
    next();
  }
  return {run:run,project:project,close:close,interrupt:interrupt,selection:cursor,
    article:function(ref,index) { return !busy && !closed && snapshot && view && view.article(ref,index); },
    rotate:function() { scopeKey = undefined; },
    target:function(ref) { return view && view.target(ref); }};
};
