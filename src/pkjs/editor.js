// SPDX-License-Identifier: GPL-3.0-only
"use strict";
var client = require('./client');
var canReturn = require('./model').canReturn;
// Only the approved edit path installs this policy. Pin the first observed
// active trip even if the remaining GETs fail. A null trip before it is OK.
module.exports = function editor(port,nonce,nextScope,pinned) {
  var action, snapshot, last, uncertain, changed;
  function observe(session,uid,scope) {
    if (session.userId !== uid || session.memberIds.length !== 1 || session.memberIds[0] !== uid ||
        (!session.allStores && session.stores.length > 1)) throw {state:'solo'};
    if (pinned && pinned !== scope) throw {state:'replaced'};
    pinned = scope;
  }
  // /items and /review expose different restock projections. Compare the
  // underlying row and its store assignments, not the stock preview.
  function capture(s,items,review,stores,categories) {
    if (review.uncheckedCount < items.length) throw {state:'invalid'};
    var rows = {}, order = [], cart = [];
    function add(item,checked,store) {
      var content = JSON.stringify([item.id,item.listId,item.updatedAt,item.name,item.quantity,
        item.categoryId,item.description,item.createdAt,item.done,item.doneBy,item.doneAt,
        item.archivedAt,item.deletedAt,item.storeIds]);
      rows[item.id] = {list:item.listId,content:content,checked:checked,store:store,checker:item.checkedBy,
        assigned:s.activeStoreId===null || !item.storeIds.length || item.storeIds.indexOf(s.activeStoreId)>=0,
        eligible:checked && canReturn(s,item,store)};
      if (checked) cart.push(item.id);
    }
    items.forEach(function(row){add(row,false,null);order.push(row.id);});
    review.stores.forEach(function(bucket){
      bucket.items.forEach(function(row){add(row,true,bucket.storeId);});
    });
    var prior = snapshot;
    snapshot = {owner:s.userId,house:s.houseId,trip:s.id,store:s.activeStoreId,rows:rows,order:order,cart:cart,count:review.uncheckedCount};
    function label(row) { return [row.id,row.name]; }
    snapshot.labels = JSON.stringify([stores.map(label),categories.map(label)]);
    changed = prior && !equal(prior,snapshot);
    if (changed) last = null;
  }
  var reader = client(port,{observe:observe,capture:capture},nextScope);
  function equal(a,b,moved) {
    function stable(id) { return id !== moved; }
    // Only the intended row may leave or enter either ordered sequence.
    if (a.labels !== b.labels || a.order.filter(stable).join() !== b.order.filter(stable).join() ||
        a.cart.filter(stable).join() !== b.cart.filter(stable).join()) return false;
    var keys = Object.keys(a.rows);
    return a.count === b.count && keys.length === Object.keys(b.rows).length && keys.every(function(k){
      var x = a.rows[k], y = b.rows[k];
      return y && x.checked === y.checked && x.store === y.store && x.content === y.content && x.checker === y.checker;
    });
  }
  // Observing a move is not proof of authorship. Restore shopping only
  // for the original target in its expected list, bucket and solo scope.
  function observed() {
    var row = snapshot.rows[uncertain.id];
    return row && row.list === uncertain.list && row.checked === uncertain.check &&
      row.assigned && (!row.checked || row.eligible) &&
      (row.checker == null || row.checker === snapshot.owner);
  }
  function run(op,reply,token,ref) {
    function display(page) {
      if (page.Title && !uncertain) {
        page.Hint = 'EDIT';
        if (last) page.Undo = last.title;
        if (page.State === 'item' || page.State === 'cart' || last || page.Buzz) {
          try { page.Action = action = nonce(); }
          catch (ignore) { return reply({State:'blocked'}); }
        }
      }
      reply(page);
    }
    var returning = op === 'return', undo = op === 'undo', removing = undo || returning;
    if (op !== 'check' && !removing) {
      action = null;
      return reader.run(op,function(page) {
        if (op === 'sync' && page.Title) {
          if (uncertain) {
            if (observed()) { uncertain = null; page.Notice = 'reconciled'; }
          } else if (changed) page.Notice = 'changed';
        }
        display(page);
      },null,false,ref);
    }
    var target = undo ? last : reader.target(ref);
    if (!action || token !== action || !target || !reader.selection() ||
        (!undo && (target.cart !== returning || target.blocked))) return reply({State:'stale'});
    var original = snapshot.rows[target.id];
    if (!original || original.checked !== removing || (removing && !original.eligible))
      return reply({State:'stale'});
    // A delayed write for an older card must not consume the displayed card.
    action = null;
    var id = target.id, before = snapshot, name = target.title, selection = reader.selection();
    if (!undo) selection[returning ? 'cart' : 'item'] = id;
    reader.recheck(function(fresh) {
      if (!fresh.Title) { last = null; return reply(fresh); }
      if (changed) { fresh.Notice = 'unsent'; return display(fresh); }
      var next = undo ? id : snapshot.order[snapshot.order.indexOf(id)+1] || snapshot.order[0];
      var prior = last;
      last = null;
      uncertain = {id:id,list:original.list,check:!removing};
      port.change(before.house,before.trip,id,removing?'uncheck':'check',function(error,data){
        if (error === 'expired' || error === 'auth' || error === 'blocked') return reply({State:error});
        reader.recheck(function(after){
          if (!after.Title) return reply(after);
          if (!observed()) return reply({State:'unknown'});
          uncertain = null;
          var row = snapshot.rows[id];
          before.rows[id] = row;
          before.count += removing ? 1 : -1;
          if (error || !data || data.success !== true || row.content !== original.content ||
              !equal(before,snapshot,id)) {
            after.Notice = 'reconciled';
            return display(after);
          }
          if (returning) last = prior && prior.id !== id ? prior : null;
          else if (!undo) last = {id:id,title:name};
          if (!undo) { after.Buzz = 1; after.Ref = target.ref; }
          display(after);
        },returning ? {reviewing:true,cart:target.next,item:id,first:target.first} : {item:next,first:target.first});
      });
    },selection);
  }
  function interrupt(anchor,unsent) {
    // The final wall-clock guard can fire after staging the target but
    // before submitting it. Never clear a prior, actually submitted write.
    if (unsent) uncertain = null;
    action = last = null;
    return reader.interrupt(anchor); // Keep the scope pin and any unresolved POST target.
  }
  // A watch restart can reuse the still-authorized phone transport, never
  // the old view, row aliases, action or Undo. Do not lose an unresolved POST.
  function reopen() {
    if (interrupt() || uncertain) return null;
    return editor(port,nonce,nextScope,pinned);
  }
  return {run:run,close:reader.close,interrupt:interrupt,reopen:reopen};
};