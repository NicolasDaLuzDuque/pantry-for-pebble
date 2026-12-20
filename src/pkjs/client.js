// SPDX-License-Identifier: GPL-3.0-only
"use strict";
var model = require('./model');
var api = '/ocs/v2.php/apps/pantry/api';
var current = api + '/shopping/sessions/current';
var identity = '/ocs/v2.php/cloud/user';
module.exports = function client(port,policy,nextScope) {
  // Scoped aliases, never server IDs or write capabilities. A view may move
  // or rotate its action without changing the aliases of surviving rows.
  var scopeKey, prefix, aliases, serial;
  function reference(id) {
    if (!aliases[id]) {
      if (++serial > 0xffffffff) throw {state:'invalid'};
      aliases[id] = ('00000000'+serial.toString(16)).slice(-8);
    }
    return aliases[id];
  }
  var view, expectedScope, uid, busy, closed, labels, resume, invalid, epoch=0;
  function cursor(anchor) {
    if (!view) return resume;
    var selected = view.selection(), row = anchor && view.target(anchor);
    // A watch-local highlight is presentation only, never write authority.
    if (row) selected[row.cart ? 'cart' : 'item'] = row.id;
    return selected;
  }
  function interrupt(anchor) {
    // Only an unfinished pair can have an invalid result still to report.
    var pendingInvalid = busy && invalid;
    epoch++;
    resume = cursor(anchor);
    busy = false;
    labels = view = null;
    return pendingInvalid;
  }
  function close() {
    busy = false;
    closed = true;
    uid = expectedScope = labels = view = null;
    port.close();
  }
  function run(op,reply,selection,editing,anchor) {
    if (busy) return reply({State:'busy'});
    if (closed) return reply({State:op === 'sync' ? 'setup' : 'stale'});
    if (op !== 'sync') {
      if (!view || ['review','list','prev','next'].indexOf(op) < 0) return reply({State:'stale'});
      try { return reply(view.card(op,anchor)); } catch (ignore) { return fail('invalid'); }
    }
    busy = true;
    invalid = false;
    var turn = epoch, previous = selection || cursor(anchor);
    resume = previous;
    view = null;
    if (!editing) labels = null;
    var paths = [identity,current], parts = [], scope;
    function fail(state) {
      view = null;
      busy = false;
      if (state === 'auth') close();
      if (state === 'closed' || state === 'replaced' || state === 'auth') expectedScope = null;
      reply({State:state || 'invalid'});
    }
    function checkScope(session) {
      if (session === null && (scope || expectedScope)) throw {state:'closed'};
      var observed = model.scope(session,uid);
      if (policy) policy.observe(session,uid,observed);
      if ((scope && observed !== scope) || (expectedScope && observed !== expectedScope)) throw {state:'replaced'};
      scope = observed;
    }
    function advance() {
      var page;
      try {
        if (parts.length === 2) {
          var session = parts[1];
          if (!editing) checkScope(session);
          if (editing) {
            if (!labels || labels.scope !== scope) return fail('replaced');
            parts.push(labels.stores,labels.categories);
          }
          var house = api + '/houses/' + session.houseId;
          var trip = house + '/shopping/sessions/' + session.id;
          paths.push(house+'/stores',house+'/categories',trip+'/items',trip+'/review',current,identity);
        }
        if (parts.length === paths.length) {
          if (!editing) checkScope(parts[6]);
          expectedScope = scope;
          if (nextScope && scopeKey !== scope) {
            prefix = nextScope(); scopeKey = scope; aliases = {}; serial = 0;
          }
          view = model.view(parts[1],parts[2],parts[3],parts[4],parts[5],previous,prefix,reference);
          if (policy) policy.capture(parts[1],parts[4],parts[5],parts[2],parts[3]);
          page = view.card();
          // Nothing that authorizes a change comes from the label cache.
          if (policy && !editing) labels = {scope:scope,stores:parts[2],categories:parts[3]};
        }
      } catch (e) { return fail(e.state); }
      if (!page) return next();
      if (port.overdue && port.overdue()) return;
      busy = false;
      reply(page);
    }
    function next() {
      // Index by request, never by arrival. A full sync remains serial;
      // only edit rechecks pair identity/current, items/review, current/identity.
      var start = parts.length, waiting = editing ? 2 : 1, failure, settled = false;
      function read(index) {
        port.get(paths[index],function(error,data) {
          if (closed || settled || turn !== epoch) return;
          if (!error && paths[index] === identity) {
            if (!data || typeof data.id !== 'string' || !data.id.trim() || (uid && data.id !== uid)) error = 'auth';
            else uid = data.id;
          }
          // EDIT already has the pinned canonical id. Check each current
          // response even if its concurrent identity lookup fails offline.
          if (!error && editing && paths[index] === current) {
            try { checkScope(data); } catch (e) { error = e.state || 'invalid'; }
          }
          // A valid envelope isn't necessarily a valid row set. Record an
          // invalid half immediately, but still let its peer report denial.
          if (!error && editing && (index === 4 || index === 5)) {
            try { model.checkPart(parts[1],data,index === 5); }
            catch (ignore) { error = 'invalid'; }
          }
          if (['auth','expired','blocked','solo','closed','replaced'].indexOf(error) >= 0) {
            settled = true;
            return fail(error);
          }
          // A transient error must not mask a denial from its sibling.
          if (error === 'invalid') invalid = true;
          if (error && failure !== 'invalid') failure = error;
          parts[index] = data;
          if (--waiting) return;
          settled = true;
          if (failure) return fail(failure);
          advance();
        });
      }
      read(start);
      if (!editing || closed || settled || turn !== epoch) return;
      if (failure) return fail(failure); // First GET failed synchronously.
      read(start+1);
    }

    next();
  }
  function recheck(reply,selection) { run('sync',reply,selection,true); }
  return {run:run,recheck:recheck,close:close,interrupt:interrupt,ref:function(id){return prefix+':'+reference(id);},
    target:function(ref) { return view && view.target(ref); },selection:function() { return view && view.selection(); }};
};
