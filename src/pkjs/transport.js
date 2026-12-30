// SPDX-License-Identifier: GPL-3.0-only
"use strict";
function valid(base) {
  if (typeof base !== 'string' || base.length > 384 || base.slice(0,8) !== 'https://') return false;
  var parts = base.slice(8).split('/'), host = parts.shift();
  if (host.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) return false;
  if (/\.(?:localhost|local|internal|home\.arpa)$/.test(host)) return false;
  return parts.every(function(segment) { return /^[a-zA-Z0-9_-]{1,64}$/.test(segment); });
}
function credentials(input) {
  return typeof input.login === 'string' && typeof input.pass === 'string' &&
    /^[\x21-\x7e]{1,128}$/.test(input.login) && input.login.indexOf(':') < 0 &&
    /^[\x21-\x7e]{1,256}$/.test(input.pass);
}
var caps = '/ocs/v2.php/cloud/capabilities';
function supportedVersion(version) {
  if (typeof version !== 'string') return false;
  var parts = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/.exec(version);
  // 0.39.0 is the first release to defer checklist and stock changes to trip finish.
  return parts !== null && (Number(parts[1]) > 0 || Number(parts[2]) >= 39);
}
function compatible(data) {
  var pantry = data && data.capabilities && data.capabilities.pantry;
  return pantry && pantry.version && supportedVersion(pantry.version.string) &&
    Array.isArray(pantry.features) && ['shopping','stores','categories'].every(function(key) {
      return pantry.features.indexOf(key) >= 0;
    });
}
module.exports = function transport(env, base, editMode) {
  var editable = false, closed = false, active = [], verified = false, auth;
  function authorize(input) {
    if (!verified || !input || auth || closed || active.length || input.consent !== true || input.base !== base) return false;
    if (!credentials(input)) return false;
    try { auth = 'Basic ' + env.btoa(input.login + ':' + input.pass); }
    catch (ignore) { return false; }
    editable = editMode === true && input.editConsent === true && input.returns === true;
    return true;
  }
  function privateGet(path, done) {
    var allowed = /^\/ocs\/v2\.php\/(?:cloud\/user|apps\/pantry\/api\/(?:shopping\/sessions\/current|houses\/[1-9]\d*\/(?:stores|categories|shopping\/sessions\/[1-9]\d*\/(?:items|review))))$/;
    if (!auth || typeof path !== 'string' || !allowed.test(path)) return done('blocked');
    requestOCS('GET',path, done);
  }
  function id(n) { return typeof n === 'number' && n>0 && n<=9007199254740991 && n%1===0; }
  function change(house, session, item, op, done) {
    if (!id(item) || (op !== 'check' && op !== 'uncheck')) return done('blocked');
    post(house,session,'/items/'+item+'/'+op,done);
  }
  function advance(house,session,store,done) {
    if (!id(store)) return done('blocked');
    post(house,session,'/advance',done,JSON.stringify({storeId:store}));
  }
  function post(house,session,suffix,done,body) {
    if (!editable || !auth || !id(house) || !id(session)) return done('blocked');
    var path = '/ocs/v2.php/apps/pantry/api/houses/'+house+'/shopping/sessions/'+session+suffix;
    requestOCS('POST',path,done,body);
  }
  // Abort in-flight requests without destroying an unexpired authorization.
  // Each detached slot is marked ended before aborting: its late body is inert.
  function interrupt() {
    var ok = true;
    while (active.length) if (!active.pop().cancel()) ok = false;
    return ok;
  }
  function viewOnly() {
    editable = false;
    return interrupt();
  }
  function close() {
    auth = null;
    closed = true;
    interrupt();
  }
  function requestOCS(method,path, reply,body) {
    // Only two private EDIT reads can coexist. POST is always exclusive.
    if (closed || active.length >= 2 || (active.length &&
        (!editable || method !== 'GET' || active[0].method !== 'GET'))) return reply('blocked');
    var ended = false, timer, slot = {method:method,cancel:cancel};
    active.push(slot);
    function done(error, data, transient) {
      if (ended || closed) return;
      ended = true;
      active.splice(active.indexOf(slot),1);
      if (timer !== undefined) env.clearTimeout(timer);
      reply(error, data, transient);
    }
    var url = base + path + '?format=json';
    var controller;
    try { controller = new env.AbortController(); }
    catch (ignore) { return done('blocked'); }
    var options = {
      method: method, mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: controller.signal,
      headers: {'OCS-APIRequest': 'true', Accept: 'application/json'}
    };
    if (path !== caps) options.headers.Authorization = auth;
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = body;
    }
    try {
      var request = new env.Request(url,options);
      if (typeof env.fetch !== 'function' || typeof controller.abort !== 'function' || !request.signal ||
          request.url !== url || request.method !== method || request.redirect !== 'error' || request.mode !== 'cors' ||
          request.credentials !== 'omit' || request.cache !== 'no-store' || request.referrerPolicy !== 'no-referrer' ||
          request.headers.get('Authorization') !== (path === caps ? null : auth) ||
          request.headers.get('OCS-APIRequest') !== 'true' || (body !== undefined &&
            (request.headers.get('Content-Type') !== 'application/json' || !request.body))) return done('blocked');
    } catch (ignore) { return done('blocked'); }
    function abort() {
      try { controller.abort(); return true; } catch (ignore) { return false; }
    }
    function cancel() {
      ended = true;
      if (timer !== undefined) env.clearTimeout(timer);
      return abort();
    }
    try {
      timer = env.setTimeout(function() {
        if (ended) return;
        done(abort() ? 'timeout' : 'blocked');
      }, 8000);
    } catch (ignore) { return done('blocked'); }
    function denied(code) { return code === 401 || code === 403; }
    function refusal(code) { return method === 'POST' && [400,404,409,422].indexOf(code) >= 0; }
    function parse(text,status) {
      var ocs;
      try { ocs = JSON.parse(text).ocs; } catch (ignore) { return done('invalid'); }
      if (!ocs || !ocs.meta) return done('invalid');
      if (denied(ocs.meta.statuscode)) return done('auth');
      if (ocs.meta.status === 'failure' && refusal(ocs.meta.statuscode) &&
          (status === 200 || status === ocs.meta.statuscode)) return done('rejected');
      if (status !== 200 || ocs.meta.status !== 'ok' || ocs.meta.statuscode !== 200 || !('data' in ocs)) return done('invalid');
      done(null,ocs.data);
    }
    function inspect(response) {
      if (ended) return;
      if (response.redirected !== false || response.url !== url ||
          (response.status >= 300 && response.status < 400)) return done('blocked');
      if (denied(response.status)) return done('auth');
      // Only a trusted, positive HTTP observation is an automatic retry
      // candidate. Generic fetch failures may be TLS, CORS or local policy.
      if (method === 'POST' && [408,502,503,504].indexOf(response.status) >= 0)
        return done('offline',null,true);
      if (response.status !== 200 && !refusal(response.status)) return done('offline');
      return response.text().then(function(text){ parse(text,response.status); });
    }
    try { env.fetch(url, options).then(inspect).catch(function() { done('offline'); }); }
    catch (ignore) { done('offline'); }
  }
  function open(done) {
    if (auth || closed || active.length) return done('blocked');
    if (!valid(base)) return done('invalid');
    requestOCS('GET', caps, function(error, data) {
      verified = !error && compatible(data);
      done(error || (verified ? 'verified' : 'unsupported'));
    });
  }
  return {open:open, close:close, interrupt:interrupt, viewOnly:viewOnly, authorize:authorize, get:privateGet,
    change:change, advance:advance};
};
module.exports.valid = valid;
module.exports.credentials = credentials;