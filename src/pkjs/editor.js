// SPDX-License-Identifier: GPL-3.0-only
"use strict";
var client = require('./client');
var model = require('./model');
var canReturn = model.canReturn;
var SEQ_MAX = 2147483647;
function newer(seq,old) {
  var distance=(seq-old+SEQ_MAX)%SEQ_MAX;
  return distance>0 && distance<=SEQ_MAX/2;
}
// Only the approved edit path installs this policy. Pin the first observed
// active trip even if the remaining GETs fail. A null trip before it is OK.
module.exports = function editor(port,nonce,nextScope,pinned,approvedStore,sharing) {
  var action, actionSeq, session, signature, changed, changedStore, changedMembers, last, pending, caller;
  sharing = sharing || {known:false, allowed:false};
  function needsShared() { return sharing.known && !sharing.allowed; }
  var storeLabels, picker, returnRef, fingerprints, unchecked, checkedIds, retryOffer, direct;
  var recoverySeq;
  var knownOrder = [];
  function activeStop() { return session.stores.map(function(stop){return stop.storeId;}).indexOf(session.activeStoreId); }
  function observe(s,uid,scope) {
    if (pinned && pinned !== scope) throw {state:'replaced'};
    if (!session && approvedStore !== undefined && s.activeStoreId !== approvedStore) throw {state:'replaced'};
    var peers = model.members(s);
    if (s.memberIds.length > 1) sharing.known = true;
    pinned = scope;
    caller = uid;
    return peers;
  }
  function row(i) {
    return [i.id,i.listId,i.updatedAt,i.name,i.quantity,i.categoryId,i.description,
      i.createdAt,i.done,i.doneBy,i.doneAt,i.archivedAt,i.deletedAt,i.storeIds];
  }
  function detailFingerprint(item) { return JSON.stringify(row(item).concat([item.notes])); }
  function capture(s,items,review,stores,categories) {
    if (review.uncheckedCount < items.length || items.some(function(item){
      return s.activeStoreId !== null && item.storeIds.length && item.storeIds.indexOf(s.activeStoreId) < 0;
    })) throw {state:'invalid'};
    // Compare row contents and cart membership, not display order or
    // differing stock projections. The view still uses Pantry's order.
    function label(i) { return [i.id,i.name]; }
    var checked = {}, rows = items.map(row);
    unchecked = {}; checkedIds=checked;
    items.forEach(function(i){ unchecked[i.id]=i; });
    fingerprints = {};
    review.stores.forEach(function(bucket){
      bucket.items.forEach(function(i){
        checked[i.id] = i.listId;
        var content = row(i);
        content.push(bucket.storeId,i.checkedBy == null || i.checkedBy === caller ? null : i.checkedBy);
        if (bucket.storeId === s.activeStoreId && model.assignedHere(i,bucket.storeId) &&
            (i.checkedBy == null || i.checkedBy === caller)) fingerprints[i.id] = JSON.stringify(content);
        rows.push(content);
      });
    });
    rows.sort(function(a,b){return a[0]-b[0];});
    var current = JSON.stringify([stores.map(label),categories.map(label),review.uncheckedCount,rows]);
    changedStore = !!session && session.activeStoreId !== s.activeStoreId;
    changedMembers = !!session && model.members(session) !== model.members(s);
    changed = signature !== undefined && signature !== current;
    signature = current;
    if (changedStore || changedMembers || (changed && (!sharing.known || !last ||
        last.fingerprint !== fingerprints[last.id]))) last = null;
    if (changedStore) knownOrder = [];
    session = s;
    storeLabels = stores;
    // New GET order wins for unchecked rows. Retain the former places of
    // checked rows relative to the next surviving list row, when known.
    var live = {}, before = {}, tail = [], next = tail, order = [];
    items.forEach(function(i){live[i.id] = true;});
    for (var j=knownOrder.length-1;j>=0;j--) {
      var id = knownOrder[j];
      if (live[id]) next = before[id] = [];
      else if (checked[id]) next.push(id);
    }
    items.forEach(function(i){
      var parked = before[i.id] || [];
      while (parked.length) order.push(parked.pop());
      order.push(i.id);
    });
    while (tail.length) order.push(tail.pop());
    knownOrder = order;
  }
  var reader = client(port,{observe:observe,capture:capture,sharedCart:function(){return sharing.known;},storeRace:function(){
    last = retryOffer = null; knownOrder = [];
  }},nextScope);
  function sameStop(proof) {
    return session.activeStoreId===proof.stop && model.members(session)===proof.members && !needsShared();
  }
  function exactOutstanding(proof) {
    var item=unchecked[proof.id], issued=reader.target(proof.ref);
    return sameStop(proof) && item && detailFingerprint(item)===proof.fingerprint && issued &&
      issued.id===proof.id && !issued.cart && !issued.blocked;
  }
  function run(op,reply,token,ref,seq) {
    function display(page) {
      direct = false;
      if (page.Title) {
        page.Hint = 'EDIT';
        if (sharing.known) page.Shared = needsShared() ? 'ask' : 'yes';
        if (model.route(session)) {
          page.Route = 'yes';
          if (page.State === 'clear') {
            direct = session.stores.length === 2;
            page.Route = direct ? 'direct' : 'pick';
            if (direct) page.Group = model.storeLabel(storeLabels,session.stores[1-activeStop()].storeId,40);
          }
        }
        if (last) page.Undo = last.title;
        if (page.State === 'item' || page.State === 'cart' || page.Route || last || page.Buzz || needsShared()) {
          try { page.Action = action = nonce(); actionSeq = seq; }
          catch (ignore) { return reply({State:'blocked'}); }
        }
        if (recoverySeq === undefined || newer(seq,recoverySeq)) recoverySeq=seq;
      }
      reply(page);
    }
    var currentAction = action && token === action && newer(seq,actionSeq);
    var manual=op==='retryCheck';
    if (manual) {
      var decision=retryOffer;
      if (!decision || token!==decision.token || ref!==decision.proof.ref || !newer(seq,decision.seq) ||
          !sameStop(decision.proof) || pending || picker || returnRef) return reply({State:'stale'});
      retryOffer = action = null; // Spend before the first GET, not after it.
      return reader.run('sync',function(page){
        if (!page.Title) return display(page);
        if (!exactOutstanding(decision.proof) || page.Store!==decision.store) {
          page.Notice=changedStore ? 'storeChanged' : changedMembers ? 'membersChanged' :
            sameStop(decision.proof) && checkedIds[decision.proof.id]===decision.proof.list ? 'inCart' : 'changed';
          return display(page);
        }
        if (!port.beginRetry()) return;
        submit(reader.target(ref),false,false,false,decision.proof,page.Progress);
      },decision.selection);
    }
    if (retryOffer && (op!=='sync' || token!==undefined || !newer(seq,retryOffer.seq))) return reply({State:'stale'});
    retryOffer=null;
    if (op === 'allowShared' || op === 'sharedBack') {
      if (!needsShared() || !currentAction || ref !== undefined) return reply({State:'stale'});
      action = null;
      if (op === 'sharedBack') return reply({State:'setup'});
      sharing.allowed = true;
      return reader.run('stay',display);
    }
    if (needsShared() && op !== 'sync') return reply({State:'stale'});
    if (op === 'returnPick' || op === 'returnBack' || op === 'returnYes') {
      var picked = reader.target(ref);
      if (!currentAction || !sharing.known || picker || !picked || !picked.cart || picked.blocked ||
          (op === 'returnPick' ? returnRef : returnRef !== ref)) return reply({State:'stale'});
      if (op === 'returnPick') {
        try { action = nonce(); } catch (ignore) { return reply({State:'blocked'}); }
        actionSeq = seq; returnRef = ref;
        return reply({State:'returnConfirm',Hint:'EDIT',Shared:'yes',Title:picked.title,Store:picked.store,
          Qty:picked.qty,Action:action,Ref:ref});
      }
      returnRef = null;
      if (op === 'returnBack') {
        action = null;
        return reader.run('stay',display,null,ref);
      }
    } else if (op !== 'sync' && (returnRef || (op === 'return' && sharing.known))) return reply({State:'stale'});
    if (['stores','storePrev','storeNext','storeBack','switchStore','switchNext'].indexOf(op) >= 0) {
      if (!currentAction || !model.route(session) || (op === 'switchNext' ? !direct || picker || ref !== undefined :
          op === 'stores' ? picker || (ref !== undefined && !reader.target(ref)) : !picker || ref !== picker.ref))
        return reply({State:'stale'});
      var stops = session.stores, count = stops.length, activeStore = session.activeStoreId;
      var current = activeStop();
      var pos = picker ? picker.pos : (current+1)%count;
      if (op === 'storeBack') {
        var anchor = picker.anchor;
        action = picker = null;
        return reader.run('stay',display,null,anchor);
      }
      var destination = stops[pos].storeId;
      if ((op === 'switchStore' || op === 'switchNext') && current !== pos) {
        action = picker = last = null;
        knownOrder = [];
        reader.rotate();
        pending = {switching:true, selection:{}};
        return port.advance(session.houseId,session.id,destination,function(error,data){
          if (['expired','auth','blocked','replaced'].indexOf(error) >= 0) return reply({State:error});
          if (error === 'rejected') pending.refusedAt = activeStore;
          if (!error) {
            try {
              var scope = model.scope(data,caller);
              if (observe(data,caller,scope) === model.members(session) && data.activeStoreId === destination)
                pending.destination = destination;
            } catch (e) {
              if (['auth','solo','replaced','closed'].indexOf(e.state) >= 0) return reply({State:e.state});
            }
          }
          // Acknowledgement isn't a cart snapshot. Every outcome here uses
          // the same bounded GET-only pass before offering a writable view.
          reply({refreshStore:true});
        });
      }
      pos = (pos+(op === 'storeNext' ? 1 : op === 'storePrev' ? -1 : 0)+count)%count;
      try {
        var selectedStore = stops[pos].storeId;
        picker = {pos:pos,ref:nonce(),anchor:picker ? picker.anchor : ref};
        action = nonce(); actionSeq = seq;
        var choice = {State:'stores',Title:model.storeLabel(storeLabels,selectedStore,48),
          Store:model.storeLabel(storeLabels,activeStore,40),Progress:(pos+1)+'/'+count,Hint:'EDIT',
          Route:pos === current ? 'current' : 'choose',Action:action,Ref:picker.ref};
        if (sharing.known) choice.Shared = 'yes';
        return reply(choice);
      } catch (ignore) { return reply({State:'blocked'}); }
    }
    if (picker && op !== 'sync') return reply({State:'stale'});
    var returning = op === 'return' || op === 'returnYes', undo = op === 'undo', removing = undo || returning;
    if (op !== 'check' && !removing) {
      action = picker = returnRef = null;
      return reader.run(op,function(page) {
        if (op === 'sync' && page.Title) {
          if (pending && pending.switching) {
            var active = session.activeStoreId;
            page.Notice = !changedMembers && active === pending.destination ? 'switched' :
              !changedMembers && active === pending.refusedAt ? 'switchRejected' : 'switchUncertain';
            pending = null;
          }
          else if (changedStore) { pending = null; page.Notice = 'storeChanged'; }
          else if (changedMembers) { pending = null; page.Notice = 'membersChanged'; }
          else if (pending) {
            var incident=pending;
            pending=null;page.Notice='reconciled';
            if (incident.recovery && incident.recovery.seq===seq && incident.proof && sameStop(incident.proof)) {
              var proof=incident.proof;
              if (checkedIds[proof.id]===proof.list) page.Notice='inCart';
              else if (incident.recovery.offer && exactOutstanding(proof) && page.State==='item') {
                try { retryOffer={seq:seq,token:nonce(),proof:proof,selection:incident.selection,
                  store:page.Store}; } catch (ignore) { return reply({State:'blocked'}); }
                var offer={State:'retryOffer',Title:proof.title,Qty:proof.qty,Store:page.Store,Progress:page.Progress,
                  Hint:'EDIT',Action:retryOffer.token,Ref:proof.ref};
                if (sharing.known) offer.Shared='yes';
                return reply(offer);
              }
            }
          }
          else if (changed && !last) page.Notice = 'changed';
        }
        if (!page.Title) last = null;
        display(page);
      },op === 'sync' && pending && (pending.switching || !ref) ? pending.selection : null,ref);
    }
    var target = undo ? last : reader.target(ref);
    if (!currentAction || !target ||
        (undo ? ref !== undefined : target.cart !== returning || target.blocked)) return reply({State:'stale'});
    var original=op==='check' && unchecked[target.id];
    var proof=original && {id:target.id,ref:target.ref,title:target.title,qty:target.qty,list:original.listId,
      fingerprint:detailFingerprint(original),stop:session.activeStoreId,members:model.members(session)};
    submit(target,undo,returning,removing,proof);
    function submit(target,undo,returning,removing,proof,beforeRetry) {
    var selection = reader.selection(), id = target.id;
    if (!undo) selection[returning ? 'cart' : 'item'] = id;
    action = null;
    var prior = last;
    last = null;
    pending = {selection:undo ? {item:id} : selection, proof:proof};
    port.change(session.houseId,session.id,id,removing?'uncheck':'check',function(error,data){
      if (['expired','auth','blocked','replaced'].indexOf(error) >= 0) return reply({State:error});
      if (error === 'rejected' || (!error && data && data.success === false)) {
        if (manual) return reply({State:'unknown'});
        pending = null;
        var restored = reader.project(selection);
        if (restored.Title) {
          // A definite refusal did not change the last confirmed check.
          last = prior;
          restored.Notice = 'rejected';
        }
        return display(restored);
      }
      if (error || !data || data.success !== true) return reply({State:'unknown'});
      var after = reader.project(returning ? {reviewing:true,cart:target.next,
        item:selection.parkedItem ? selection.item : id,parkedItem:selection.parkedItem,first:target.first} :
        {item:undo ? id : target.next,cart:selection.cart,parkedItem:selection.parkedItem,first:target.first},function(items,review){
        var bucket, i;
        for (i=0;i<review.stores.length;i++) if (review.stores[i].storeId === session.activeStoreId) {
          bucket = review.stores[i].items;
          break;
        }
        if (removing) {
          var at = bucket ? bucket.map(function(row){return row.id;}).indexOf(id) : -1;
          if (at < 0 || !canReturn(session,bucket[at],session.activeStoreId,sharing.known)) throw {state:'invalid'};
          var row = bucket.splice(at,1)[0];
          delete row.checkedBy;
          var ranks = {};
          knownOrder.forEach(function(key,index){ranks[key] = index;});
          for (i=0;i<items.length && !(ranks[items[i].id] > ranks[id]);i++) {}
          if (model.assignedHere(row,session.activeStoreId)) items.splice(i,0,row);
          review.uncheckedCount++;
        } else {
          var index = items.map(function(row){return row.id;}).indexOf(id);
          if (index < 0) throw {state:'invalid'};
          if (!bucket) {
            bucket = [];
            review.stores.push({storeId:session.activeStoreId,items:bucket});
          }
          var checked = items.splice(index,1)[0];
          checked.checkedBy = caller;
          bucket.push(checked);
          review.uncheckedCount--;
        }
      });
      if (!after.Title) return reply({State:'unknown'});
      pending = null;
      if (returning) last = prior && prior.id !== id ? prior : null;
      else if (!undo) last = {id:id,title:target.title,fingerprint:fingerprints[id]};
      if (!undo) { after.Buzz = 1; after.Ref = target.ref; }
      // Only a verified manual acknowledgement carries its fresh baseline.
      if (beforeRetry) after.Notice='retry:'+beforeRetry;
      display(after);
    });
    }
  }
  function interrupt(anchor,unsent,recovery) {
    if (unsent) pending = null;
    if (pending) pending.recovery=recovery;
    action = picker = returnRef = last = retryOffer = null;
    reader.interrupt(anchor);
  }
  function acceptsRecovery(seq,activeSeq) {
    return (recoverySeq === undefined || newer(seq,recoverySeq)) &&
      (actionSeq === undefined || newer(seq,actionSeq)) &&
      (!retryOffer || newer(seq,retryOffer.seq)) && (activeSeq === undefined || newer(seq,activeSeq));
  }
  function readRecovery(seq,anchor) {
    // Reserve the recovery Seq even if its read fails. A new editor on
    // launch or reset does not inherit this baseline.
    recoverySeq=seq;
    interrupt(anchor);
  }
  // Reopen on the pinned scope without old aliases, actions or receipts.
  function reopen() { return editor(port,nonce,nextScope,pinned,undefined,sharing); }
  return {run:run,close:reader.close,interrupt:interrupt,reopen:reopen,unresolved:function(){ return !!pending; },
    acceptsRecovery:acceptsRecovery,readRecovery:readRecovery,
    article:function(ref,index){ return !pending && !retryOffer && !picker && !returnRef && !needsShared() && reader.article(ref,index); },
    routing:function(){return model.route(session) || sharing.known;}};
};
