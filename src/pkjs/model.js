// SPDX-License-Identifier: GPL-3.0-only
'use strict';
function stop(state) { throw {state:state}; }
function validate(ok) { if (!ok) stop('invalid'); }
function integer(n) { return typeof n === 'number' && n >= 0 && n <= 9007199254740991 && n % 1 === 0; }
function id(n) { return integer(n) && n > 0; }
function text(s) { return typeof s === 'string' && /\S/.test(s); }
function rows(a) { validate(Array.isArray(a)); return a; }
function checkSession(s, account) {
  if (s === null) stop('none');
  validate(s && id(s.houseId) && id(s.id) && typeof s.live === 'boolean');
  if (!s.live || s.closedAt !== null) stop('closed');
  validate(typeof s.allStores === 'boolean' && rows(s.listIds).length && s.listIds.every(id));
  var seen = {};
  var stores = rows(s.stores).map(function(x) {
    validate(x && id(x.storeId) && !seen[x.storeId]);
    seen[x.storeId] = true;
    return x.storeId;
  });
  validate(s.allStores || !stores.length ? s.activeStoreId === null : stores.indexOf(s.activeStoreId) >= 0);
  if (!text(account) || rows(s.memberIds).indexOf(account) < 0) stop('auth');
  return s;
}
function label(entries, id, fallback) {
  for (var i = 0; i < entries.length; i++) {
    if (entries[i].id === id) return entries[i].name;
  }
  return fallback;
}

// Reserve room for a visible marker. Never split UTF-8 or pass embedded NUL.
function clip(value, limit) {
  var s = (value || '').replace(/[\x00-\x1f\x7f\s]+/g, ' ').trim();
  var bytes = 0, cut = 0;
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdfff) {
      var low = s.charCodeAt(++i);
      validate(c <= 0xdbff && low >= 0xdc00 && low <= 0xdfff);
      bytes += 4;
    } else bytes += c < 128 ? 1 : (c < 2048 ? 2 : 3);
    if (bytes <= limit - 3) cut = i + 1;
    if (bytes > limit) return s.slice(0, cut) + '...';
  }
  return s;
}
function indexOfId(items, key) {
  for (var i = 0; i < items.length; i++) if (items[i].id === key) return i;
  return -1;
}

// Review has no reliable per-item author. A contradictory checker or an
// explicit assignment excluding this store cannot be treated as eligible.
function canReturn(session,item,bucket,shared) {
  if (bucket !== session.activeStoreId) return false;
  if (shared) return true;
  if (item.checkedBy != null && item.checkedBy !== session.userId) return false;
  return assignedHere(item,bucket);
}
exports.canReturn = canReturn;
function assignedHere(item,store) { return store === null || !item.storeIds.length || item.storeIds.indexOf(store) >= 0; }
exports.assignedHere = assignedHere;
exports.route = function(s) { return s && !s.allStores && s.stores.length > 1; };
exports.storeLabel = function(stores,id,limit) { return clip(label(stores,id,'Store #'+id),limit); };
exports.scope = function(s, uid) {
  checkSession(s,uid);
  return JSON.stringify([uid,s.userId,s.id,s.houseId,s.allStores,s.listIds,s.stores.map(function(x){return x.storeId;})]);
};
exports.members = function(s) {
  validate(text(s.userId) && s.memberIds.indexOf(s.userId) >= 0 && s.memberIds.every(function(member,i){
    return text(member) && s.memberIds.indexOf(member) === i;
  }));
  return JSON.stringify(s.memberIds.slice().sort());
};
// Complete views share a seen set across both halves, including all buckets.
function checkPart(s,data,reviewing,seen) {
  function checkItem(item) {
    validate(item && id(item.id) && !seen[item.id] && s.listIds.indexOf(item.listId) >= 0 && text(item.name) &&
      (item.quantity === null || typeof item.quantity === 'string') &&
      (item.categoryId === null || id(item.categoryId)) && integer(item.updatedAt) && rows(item.storeIds).every(id));
    seen[item.id] = true;
  }
  if (!reviewing) return rows(data).forEach(checkItem);
  validate(data && integer(data.uncheckedCount));
  rows(data.stores).forEach(function(bucket) {
    validate(bucket && (bucket.storeId === null || id(bucket.storeId)));
    rows(bucket.items).forEach(checkItem);
  });
}
exports.view = function(s, stores, categories, items, review, previous, prefix, reference, shared) {
  var done = 0, seen = {}, cart = [], location = {};
  function storeName(key) {
    if (key === null) return s.allStores ? 'Combined' : 'Any store';
    return label(stores, key, 'Store #' + key);
  }
  rows(stores).concat(rows(categories)).forEach(function(x) { validate(id(x.id) && text(x.name)); });
  checkPart(s,items,false,seen);
  checkPart(s,review,true,seen);
  review.stores.forEach(function(bucket) {
    bucket.items.forEach(function(item) {
      cart.push(item);
      location[item.id] = bucket.storeId;
    });
    if (bucket.storeId === s.activeStoreId) done += bucket.items.length;
  });
  var reviewing = false, positions = [0,0], issued = [];
  var parkedItem = false;
  if (previous) {
    reviewing = previous.reviewing;
    positions = [Math.max(0,indexOfId(items,previous.item)), Math.max(0,indexOfId(cart,previous.cart))];
    parkedItem = !!previous.parkedItem && indexOfId(items,previous.item)>=0;
  }
  function selection() {
    var a = items[positions[0]], b = cart[positions[1]];
    return {item:a && a.id, cart:b && b.id, reviewing:reviewing, parkedItem:parkedItem};
  }
  function card(op,anchor) {
    var leaving = op === 'review' || op === 'list';
    if (anchor !== undefined && (leaving || op === 'next' || op === 'prev' || op === 'stay')) {
      // Resolve against the departing window, before swapping issued aliases.
      var origin = target(anchor);
      if (!origin || (leaving && origin.cart !== (op === 'list'))) return {State:'stale'};
      positions[reviewing?1:0] = indexOfId(reviewing?cart:items,origin.id);
      if (op === 'review') parkedItem=true;
    }
    issued = [];
    if (op === 'review') reviewing = true;
    if (op === 'list') reviewing = false;
    var list = reviewing ? cart : items, which = reviewing ? 1 : 0;
    var progress = done + '/' + (done+items.length) + ' here';
    if (!list.length) {
      if (reviewing) return {State:'empty',Title:'Cart empty'};
      return {State:review.uncheckedCount ? 'clear' : 'done', Store:clip(storeName(s.activeStoreId),40),
        Title:review.uncheckedCount ? 'Store clear' : 'All collected',Progress:progress};
    }
    var step = op === 'next' ? 1 : (op === 'prev' ? -1 : 0);
    var pos = (positions[which] + step + list.length) % list.length;
    positions[which] = pos;
    var item = list[pos];
    var page = {State:reviewing ? 'cart' : 'item', Store:clip(storeName(reviewing ? location[item.id] : s.activeStoreId),40),
      Group:clip(label(categories,item.categoryId,'Other'),40),Title:clip(item.name,48),
      Qty:clip(item.quantity,40), Progress:reviewing ? 'Cart '+(pos+1)+'/'+cart.length : progress};
    if (prefix) {
      // On a check keep the other seven issued rows in range even if the
      // user has moved to the opposite end while the POST was outstanding.
      var start = list.length <= 8 ? 0 : Math.max(0,pos-2);
      if (!op && previous && previous.first && list.length>8) {
        // The old first row is only a layout hint, never a target. A
        // concurrent reorder can move it outside the new selected window.
        var priorStart = indexOfId(list,previous.first);
        if (priorStart>=0 && (pos-priorStart+list.length)%list.length<8) start = priorStart;
      }
      var scope = reviewing ? prefix+'-c' : prefix;
      var lines = [[scope, (pos-start+list.length)%list.length, list.length].join('\t')];
      for (var i=0;i<Math.min(8,list.length);i++) {
        var j = (start+i)%list.length, row = list[j];
        var join = i && j && row.categoryId === list[j-1].categoryId &&
          (!reviewing || !exports.route(s) || location[row.id] === location[list[j-1].id]);
        var alias = reference(row.id), title = clip(row.name,48);
        var blocked = reviewing && !canReturn(s,row,location[row.id],shared);
        issued.push({ref:scope+':'+alias,id:row.id,title:title,cart:!!reviewing,blocked:blocked,
          qty:clip(row.quantity,40),store:reviewing && clip(storeName(location[row.id]),40),next:list[(j+1)%list.length].id,
          first:list[(start+(i===0?1:0))%list.length].id});
        var tag = join?'c':'b';
        var fields = [(blocked ? tag.toUpperCase() : tag)+alias,clip(label(categories,row.categoryId,'Other'),40),
          title,clip(row.quantity,40)];
        if (reviewing) fields.push(clip(storeName(location[row.id]),40));
        lines.push(fields.join('\t'));
      }
      page.Rows = lines.join('\n');
    }
    return page;
  }
  function target(ref) {
    for (var i=0;i<issued.length;i++) if (issued[i].ref === ref) return issued[i];
  }
  function article(ref,index) {
    var issuedRow=target(ref);
    if (!issuedRow) return;
    var list=issuedRow.cart ? cart : items, item=list[indexOfId(list,issuedRow.id)];
    function clean(s) { return typeof s === 'string' ? clip(s,Infinity) : ''; }
    var desc=clean(item.description), notes=clean(item.notes);
    var body=[clean(item.name),clean(item.quantity) || 'Quantity not listed',
      'Store: '+clean(storeName(issuedRow.cart ? location[item.id] : s.activeStoreId)),
      'Category: '+clean(label(categories,item.categoryId,'Other')),'',
      [desc,notes !== desc ? notes : ''].filter(Boolean).join('\n\n') || 'No description or notes'].join('\n');
    // At most 120 UTF-16 units (360 UTF-8 bytes), keeping pairs together.
    // A nearby word boundary makes the watch's next screen easier to read.
    function edge(at) {
      if (at >= body.length) return body.length;
      if (at < 1) return 0;
      var c=body.charCodeAt(at);
      if (c >= 0xdc00 && c <= 0xdfff) at--;
      var space=Math.max(body.lastIndexOf(' ',at-1),body.lastIndexOf('\n',at-1));
      return space >= at-12 ? space+1 : at;
    }
    var start=edge(index*108), end=edge((index+1)*108);
    if (start===end) return;
    return (end<body.length ? '+' : '=')+body.slice(start,end);
  }
  return {card:card, selection:selection, target:target, article:article};
};
