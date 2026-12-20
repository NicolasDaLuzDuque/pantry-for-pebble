'use strict'; // SPDX-License-Identifier: GPL-3.0-only
var transport = require('./transport');
var key = 'pantry.saved.v1';
// A single readable preferences record, NOT a vault. Never serialize a
// message, grant or client state. Reject unknown versions and extra fields.
function encode(input, uid, shopping) {
  if (!input || !transport.valid(input.base) || !transport.credentials(input) ||
      typeof uid !== 'string' || !uid.trim() || uid.length > 256 || /[\x00-\x1f\x7f]/.test(uid)) return null;
  var record = {v:shopping ? 2 : 1,base:input.base,login:input.login,pass:input.pass,uid:uid};
  if (shopping) record.shopping = true;
  return JSON.stringify(record);
}
module.exports = function preferences(env) {
  // Capability check for the stock Android PKJS bridge, not an attestation.
  // If absent/denied, never fall back to origin-shared Web Storage.
  function store() {
    if (env.__localStorageShimmed !== true) throw new Error('unavailable');
    return env.localStorage;
  }
  function read() {
    var raw;
    try { raw = store().getItem(key); }
    catch (ignore) { return {state:'unavailable'}; }
    if (raw === null) return {state:'empty'};
    if (typeof raw !== 'string') return {state:'unavailable'};
    if (raw.length <= 3072) {
      try {
        var r = JSON.parse(raw);
        if (r && encode(r,r.uid,r.v === 2 && r.shopping === true) === raw) return {state:'saved',record:r};
      } catch (ignore) {}
    }
    return {state:'invalid'};
  }
  function save(draft) {
    var raw = encode(draft,draft.uid,draft.shopping === true);
    if (!raw || raw.length > 3072 || read().state !== 'empty') return {state:'blocked'};
    return write(raw) ? {state:'saved',raw:raw} : {state:'saveUnknown'};
  }
  function write(raw) {
    try {
      store().setItem(key,raw);
      return store().getItem(key) === raw;
    } catch (ignore) { return false; }
  }
  function snapshot() {
    try {
      var raw = store().getItem(key);
      if (typeof raw === 'string') return raw;
    } catch (ignore) {}
    return null;
  }
  // Upgrade only the exact validated view-only record, never a later login.
  // Synchronous stock bridge: compare immediately before one write, then
  // verify. Never retry or roll back over another writer on ambiguity.
  function rememberShopping(expected) {
    var current = read(), r = current.record;
    if (!r || r.v !== 1 || JSON.stringify(r) !== expected) return null;
    var raw = encode(r,r.uid,true);
    if (!raw || raw.length > 3072) return null;
    return write(raw) ? raw : null;
  }
  function remove(raw) {
    try {
      if (raw !== store().getItem(key)) return 'blocked';
      store().removeItem(key);
      if (store().getItem(key) === null) return 'forgotten';
    } catch (ignore) {}
    return 'forgetUnknown';
  }
  return {read:read,save:save,rememberShopping:rememberShopping,snapshot:snapshot,remove:remove};
};
