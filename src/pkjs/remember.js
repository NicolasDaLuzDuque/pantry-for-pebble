'use strict'; // SPDX-License-Identifier: GPL-3.0-only
var transport = require('./transport');
var key = 'pantry.saved.v1';
// A single readable preferences record, NOT a vault. Never serialize a
// message, grant or client state. Reject unknown versions and extra fields.
function encode(input, uid) {
  if (!input || !transport.valid(input.base) || !transport.credentials(input) ||
      typeof uid !== 'string' || !uid.trim() || uid.length > 256 || /[\x00-\x1f\x7f]/.test(uid)) return null;
  return JSON.stringify({v:1,base:input.base,login:input.login,pass:input.pass,uid:uid});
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
        if (r && encode(r,r.uid) === raw) return {state:'saved',record:r};
      } catch (ignore) {}
    }
    return {state:'invalid'};
  }
  function save(draft) {
    var raw = encode(draft,draft.uid);
    if (!raw || read().state !== 'empty') return 'blocked';
    try {
      store().setItem(key,raw);
      if (store().getItem(key) === raw) return 'saved';
    } catch (ignore) {}
    return 'saveUnknown';
  }
  function snapshot() {
    try {
      var raw = store().getItem(key);
      if (typeof raw === 'string') return raw;
    } catch (ignore) {}
    return null;
  }
  function remove(raw) {
    try {
      if (raw !== store().getItem(key)) return 'blocked';
      store().removeItem(key);
      if (store().getItem(key) === null) return 'forgotten';
    } catch (ignore) {}
    return 'forgetUnknown';
  }
  return {read:read,save:save,snapshot:snapshot,remove:remove};
};
