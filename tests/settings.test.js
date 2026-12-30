const test = require('node:test');
const assert = require('node:assert/strict');
const html = require('node:fs').readFileSync('settings.html','utf8');
const css = html.split('<style>')[1].split('</style>')[0];
test('one-tap settings: one disclosed Sign in and save action sets up a new login',()=>{
  const credentials=html.match(/<section hidden id="credentials">([\s\S]*?)<\/section>/)[1];
  assert.deepEqual([...credentials.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(m=>m[1]),['Sign in and save']);
  assert.match(credentials,/dedicated, revocable app password/i);
  assert.match(credentials,/official Pebble app.*private phone preferences.*not a vault/i);
  assert.doesNotMatch(html,/Sign in, then ask to remember|Keep temporary|id="(?:save|skip|optIn)"/i);
});

// WCAG relative luminance, sRGB. Require opaque colors: the WebView host
// behind this page can be charcoal even when it reports light mode.
function luminance(hex) {
  assert.match(hex, /^#[0-9a-f]{6}$/i);
  const [r,g,b] = hex.slice(1).match(/../g).map(pair=>{
    const c=parseInt(pair,16)/255;
    return c<=0.04045 ? c/12.92 : ((c+0.055)/1.055)**2.4;
  });
  return .2126*r + .7152*g + .0722*b;
}
function ratio(a,b) {
  const [lo,hi]=[luminance(a),luminance(b)].sort((x,y)=>x-y);
  return (hi+.05)/(lo+.05);
}
test('settings contrast: opaque canvas, form, notice and disabled text in both schemes',t=>{
  const themes = css.split(/@media\s*\(prefers-color-scheme:\s*dark\)/);
  assert.equal(themes.length,2,'provide both light and dark palettes');
  for(const [i,name] of ['light','dark'].entries()) {
    const root=themes[i].match(/:root\s*\{([^}]+)\}/)[1];
    const colors=Object.fromEntries([...root.matchAll(/--([\w-]+):\s*(#[\da-f]+)\s*;/gi)].map(m=>[m[1],m[2]]));
    assert.equal(luminance(colors.canvas)<.5,i===1);
    const pairs=[['ink','canvas'],['muted','canvas'],['ink','field'],['muted','field'],
      ['ink','notice'],['on-primary','primary'],['primary','canvas'],['muted','disabled']];
    const values=pairs.map(([fg,bg])=>{
      const value=ratio(colors[fg],colors[bg]);
      assert.ok(value>=4.5,`${name} ${fg}/${bg}: ${value}`);return value;
    });
    for (const fg of ['line','focus']) for(const bg of ['canvas','field'])
      assert.ok(ratio(colors[fg],colors[bg])>=3,`${name} ${fg}/${bg}`);
    t.diagnostic(`${name}: minimum text contrast ${Math.min(...values).toFixed(2)}:1`);
  }
  assert.match(css,/html,\s*body\s*\{[^}]*color:\s*var\(--ink\);[^}]*background:\s*var\(--canvas\)/);
  assert.match(css,/#status\s*\{[^}]*background:\s*var\(--notice\)/);
  assert.match(css,/button:disabled[^{}]*\{[^}]*background:\s*var\(--disabled\)/);
  assert.doesNotMatch(css,/opacity:\s*0?\./);
});
test('settings omit obsolete pilot warnings at every step',()=>{
  const markup=html.split('<body>')[1].split('<script>')[0];
  assert.doesNotMatch(markup,/\bpilot\b|not verified on Android|not production[- ]ready/i);
});
test('new sign-in discloses storage, future solo cart access and Forget before consent',()=>{
  const privacy=html.match(/<p\b[^>]*\bid="privacy"[^>]*>(.*?)<\/p>/s)?.[1].replace(/<[^>]+>/g,'');
  for(const caveat of [/dedicated, revocable app password/i,/plain text, not a vault/i,/backups/i,
    /same app ID.*read/i,/install only trusted updates/i,/use Forget/i])assert.match(privacy,caveat);
  const notice=html.split('id="privacy"')[1].split('id="connect"')[0];
  assert.match(notice,/future solo trips.*ready to shop/i);assert.match(notice,/add.*return.*undo/i);
  assert.match(notice,/never changes the cart/i);
  assert.doesNotMatch(html,/Remember shopping access|Enable cart|View trip|choose viewing|viewScope|id="use"|Sign in to view/i);
  assert.match(html,/Disconnect.*keeps.*saved sign-in/i);assert.match(html,/Forget.*removes.*saved sign-in/i);
});
test('saved sign-in is part of the same app, not an installer or a diagnostic',()=>{
  const pkg = JSON.parse(require('node:fs').readFileSync('package.json','utf8'));
  assert.equal(pkg.pebble.uuid,'a4ad7e26-caac-44ff-82b5-6115509b0424');
  assert.equal(pkg.pebble.displayName,'Pantry for Pebble');
  assert.deepEqual(pkg.pebble.usesPermissions,['Internet']);
  assert.equal(pkg.pebble.configPage,'settings.html');
  const markup=html.split('<body>')[1].split('<script>')[0];
  for(const id of ['forget','savedOptions','forgetting','returning'])
    assert.match(markup,new RegExp('<[^>]*id="'+id+'"[^>]*hidden|<[^>]*hidden[^>]*id="'+id+'"'));
  for(const label of ['Sign in and save','Use saved sign-in','Forget and disconnect'])assert.ok(markup.includes(label));
});
test('Pantry keeps its identity and appends detail keys after the shared protocol',()=>{
  const {version,pebble}=require('../package.json');
  assert.equal(version,'0.11.0');
  assert.equal(pebble.uuid,'a4ad7e26-caac-44ff-82b5-6115509b0424');
  assert.deepEqual(pebble.messageKeys,['Op','Seq','Token','State','Store','Group','Title','Qty','Progress',
    'Hint','Buzz','Undo','Action','Rows','Ref','Notice','Route','Shared','DetailPage','Article','Launch']);
});
test('settings explain store switching and separate on-watch consent for shared trips',()=>{
  assert.match(html,/switch (?:planned )?stores in Pantry/i);
  assert.match(html,/shared trip.*everyone/i);
  assert.match(html,/approve shared shopping on (?:the|your) watch/i);
});
test('setup and save receipt disclose the four-hour maximum without implying a saved session',()=>{
  assert.equal((html.match(/Access lasts up to 4 hours/g)||[]).length,4);
  assert.doesNotMatch(html,/10 minutes/);
  assert.match(html,/Sign-in saved\..*4 hours per session/);
});
test('one shopping setup, cart scope before approval and at deliberate sign-in',()=>{
  const markup=html.split('<body>')[1].split('<script>')[0];
  const first=markup.split('id="verify"')[0];
  assert.ok(first.includes('id="disconnect"'),'disconnect reachable at top');
  assert.match(first,/Nextcloud address/);
  assert.doesNotMatch(html,/checkbox|\.checked|type="hidden"|<select\b|type="radio"|READ ONLY|\bEDIT:|Allow cart edits/i);
  assert.equal((markup.match(/<input\b/g)||[]).length,3);
  assert.match(first,/2 minutes.*Check address/i);
  const approval=markup.split('id="approval"')[1].split('id="proceed"')[0];
  assert.match(approval,/Select.*Back/);assert.match(approval,/code/i);
  const signing=markup.split('id="pass"')[1].split('id="connect"')[0];
  for(const copy of [approval,signing]) assert.match(copy,/read.*account ID.*trip.*add.*return selected cart items.*undo/i);
  assert.match(signing,/signing in/i);assert.match(signing,/plain text, not a vault/i);
  assert.doesNotMatch(markup,/\b(test|testing|demo|simulate|sample|offline|debug|anonymous|capabilities)\b/i);
  assert.doesNotMatch(markup,/<input[^>]*\bchecked\b/i);
  assert.doesNotMatch(html,/\b(?:preset|sample|noTrip)\b/);
  for(const id of ['approval','credentials','finish'])assert.match(markup,new RegExp('<section hidden id="'+id+'"'));
  const note=markup.split('id="access" disabled')[1].split('id="login"')[0];
  for(const phrase of [/separate account/i,/no private data/i,/dedicated/i,/revocable app password/i,/main password/i,
    /item labels/i,/diagnostics/i,/4 hours/,/open or join/i])assert.match(note,phrase);
  assert.match(signing,/avoid.*same time as another shopper/i);
  assert.match(signing,/stores on your phone between watch actions.*refresh the watch/i);
  assert.match(markup,/role="status"/);
  const digest=require('node:crypto').createHash('sha256').update(html.split('<script>')[1].split('</script>')[0]).digest('base64');
  assert.ok(html.includes(`script-src 'sha256-${digest}'`),'settings script must be hash-pinned');
  assert.match(html,/\[hidden\]\s*\{\s*display:\s*none\s*!important/);
  assert.deepEqual([...markup.matchAll(/\bid="(\w+)"/g)].map(m=>m[1]).sort(),
    'disconnect step title status server base savedOptions shop verify destination bound approval code cartScope proceed credentials access login pass connect privacy returning restoreScope restore finish temporary forgetting confirmForget keep retained forget check'.split(' ').sort());
});
test('setup puts preparation before the timer, then distinguishes approval and sign-in',()=>{
  const markup=html.split('<body>')[1].split('<script>')[0];
  const first=markup.split('id="server"')[1].split('id="verify"')[0].replace(/<[^>]+>/g,'');
  assert.match(first,/start or join.*Pantry.*keep Pantry open on your watch/is);
  assert.match(first,/limited account.*dedicated, revocable app password.*2 minutes.*Check address/is);
  assert.match(first,/https:\/\/cloud\.example\.org\/nextcloud/);
  assert.match(markup,/<p class="hint scope">Use the full HTTPS installation address/);
  assert.match(markup,/<p class="safety scope">Stay on this page/);
  const approval=markup.split('id="approval"')[1].split('id="proceed"')[0].replace(/<[^>]+>/g,'');
  assert.match(approval,/full HTTPS address.*eight-character code/is);
  assert.match(approval,/watch must say Cart access/i);
  assert.match(approval,/stay on this page.*sign-in.*leaving.*clear the approval/is);
  assert.match(approval,/separate.*approve shared shopping/is);
  const sign=markup.split('id="credentials"')[1].split('id="connect"')[0].replace(/<[^>]+>/g,'');
  assert.match(sign,/revoke.*app password.*Nextcloud/is);
});
test('session check is distinct from Check address and explains temporary access',()=>{
  assert.match(html,/<button id="check" hidden disabled>Check session<\/button>/);
  assert.match(html,/4 hours.*restart or update.*isn’t saved/i);
  assert.ok(/#check:enabled\s*\{[^}]*background:var\(--canvas\)/.test(css),'secondary button distinct from Check address');
  assert.ok(/#check\s*\{[^}]*margin-top:/.test(css),'space between the two controls');
});
test('phone form supports scaled text, visible focus and thumb-sized controls',()=>{
  assert.match(html,/<html lang="en">/);
  assert.doesNotMatch(html,/maximum-scale|user-scalable|text-size-adjust:\s*none/i);
  assert.ok(/button,\s*input\s*\{[^}]*min-height:48px/.test(css),
    'give each interactive row a minimum touch target, not a fixed height');
  assert.ok(/:focus\s*\{[^}]*outline:3px solid var\(--focus\)/.test(css));
  assert.ok(/fieldset\s*\{[^}]*min-width:0/.test(css),'remove implicit minimum fieldset width');
  assert.ok(/body\s*\{[^}]*overflow-wrap:anywhere/.test(css));
  assert.ok(/button\s*\{[^}]*white-space:normal/.test(css));

  assert.ok(/header\s*\{[^}]*flex-wrap:wrap/.test(css));
  for(const id of ['base','login','pass']) assert.ok(html.includes(`label for="${id}"`));
});
