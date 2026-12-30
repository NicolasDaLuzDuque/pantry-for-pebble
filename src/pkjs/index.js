// SPDX-License-Identifier: GPL-3.0-only
"use strict";
var env = typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : {});
function report(page) {
  try { Pebble.sendAppMessage(page); } catch (ignore) {}
}
var app = require('./controller')(env,report);
Pebble.addEventListener('ready',function(){ report({State:'ready'}); });
Pebble.addEventListener('configmessage',function(event){
  if (!event || typeof event.respond !== 'function') return;
  // A dismissed page may reject its final response synchronously. Do not
  // let that interrupt cancellation or echo a bridge exception into logs.
  app.config(event.data,function(status){
    try { event.respond(status); } catch (ignore) { return false; }
  });
});
Pebble.addEventListener('appmessage',function(event){
  var msg = event.payload;
  if (!msg || typeof msg.Seq !== 'number' || msg.Seq < 1 || msg.Seq > 2147483647 || msg.Seq%1 !== 0) return;
  if (msg.Op === 'sync' && msg.Token !== undefined && msg.Token !== 'recover') return;
  if (msg.Op === 'sync' && msg.Token === 'recover') {
    if (typeof msg.Launch !== 'number' || msg.Launch<1 || msg.Launch>2147483647 || msg.Launch%1 !== 0 ||
        (msg.Ref !== undefined && (typeof msg.Ref !== 'string' || !/^[a-z0-9-]{1,48}:[0-9a-f]{8}$/.test(msg.Ref))) ||
        Object.keys(msg).some(function(k){return ['Op','Seq','Token','Ref','Launch'].indexOf(k)<0;})) return;
  } else if (Object.prototype.hasOwnProperty.call(msg,'Launch')) return;
  if (msg.Op === 'article') {
    if (Object.keys(msg).length !== 4 || typeof msg.Ref !== 'string' ||
        !/^[a-z0-9-]{1,48}:[0-9a-f]{8}$/.test(msg.Ref) || typeof msg.DetailPage !== 'number' ||
        msg.DetailPage < 0 || msg.DetailPage > 2147483647 || msg.DetailPage%1 !== 0) return;
    return app.article(msg.Ref,msg.DetailPage,function(page){ page.Seq=msg.Seq; report(page); });
  }
  if (msg.Op === 'retryCheck' && (Object.keys(msg).length !== 4 ||
      typeof msg.Token !== 'string' || !/^[0-9a-f]{32}$/.test(msg.Token) ||
      typeof msg.Ref !== 'string' || !/^[a-z0-9-]{1,48}:[0-9a-f]{8}$/.test(msg.Ref))) return;
  // Saved access is a native operation, never a configmessage. Reject
  // additional payload fields rather than silently dropping their meaning.
  if (['launch','shop','rememberShop','stores','storePrev','storeNext','storeBack','switchStore',
       'switchNext','allowShared','sharedBack','returnPick','returnYes','returnBack','retryCheck'].indexOf(msg.Op) >= 0 &&
      Object.keys(msg).some(function(k){
    return k !== 'Seq' && k !== 'Op' && k !== 'Token' && k !== 'Ref';
  })) return;
  app.watch(msg.Op,function(page){
    page.Seq = msg.Seq;
    report(page);
  },msg.Token,msg.Ref,msg.Seq,msg.Launch);
});