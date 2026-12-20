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
  app.config(event.data,function(status){ event.respond(status); });
});
Pebble.addEventListener('appmessage',function(event){
  var msg = event.payload;
  if (!msg || typeof msg.Seq !== 'number' || msg.Seq < 1 || msg.Seq > 2147483647 || msg.Seq%1 !== 0) return;
  app.watch(msg.Op,function(page){
    page.Seq = msg.Seq;
    report(page);
  },msg.Token,msg.Ref);
});