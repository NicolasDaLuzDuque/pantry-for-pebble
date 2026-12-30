"""Verify the archive matches what we tested, without extracting it."""

from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import re
from struct import unpack_from
from zipfile import ZipFile

pbw = Path('build') / (Path.cwd().name + '.pbw')
assert pbw.is_file(), 'Build the native Emery watchapp'
with ZipFile(pbw) as archive:
    assert archive.testzip() is None
    info = json.loads(archive.read('appinfo.json'))
    assert info['uuid'] == 'a4ad7e26-caac-44ff-82b5-6115509b0424'
    assert info['manifestVersion'] == 2
    assert info['usesPermissions'] == ['Internet']
    assert info['targetPlatforms'] == ['emery']
    assert info['watchapp']['watchface'] is False
    assert info['displayName'] == 'Pantry for Pebble'
    assert b'rememberShop' in archive.read('pebble-js-app.js')
    binary = archive.read('emery/pebble-app.bin')
    # SDK PebbleProcessInfo and app pbpack layouts. A Store icon does not
    # set the native header's resource ID (DEFAULT_MENU_ICON is zero).
    assert binary[:8] == b'PBLAPP\0\0'
    icon_id, = unpack_from('<I', binary, 88)
    pack = archive.read('emery/app_resources.pbpack')
    count, pack_crc, _ = unpack_from('<III', pack)
    assert 0 < icon_id <= count <= 256, 'No native menu icon in the Emery app header/resource pack'
    emery = json.loads(archive.read('emery/manifest.json'))
    assert unpack_from('<II', binary, 120) == (pack_crc, emery['resources']['timestamp'])
    entry_id, offset, size, _ = unpack_from('<IIII', pack, 12 + (icon_id - 1) * 16)
    start = 12 + 256 * 16 + offset
    icon = pack[start:start + size]
    assert entry_id == icon_id and len(icon) == size
    png = b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR'
    assert icon.startswith(png) and unpack_from('>II', icon, 16) == (25, 25)
    # The SDK generates appinfo from the same manifest that sets the header.
    menu = [r for r in info['resources']['media'] if r.get('menuIcon')]
    assert len(menu) == 1 and menu[0]['type'] == 'bitmap'
    source_icon = (Path('resources') / menu[0]['file']).read_bytes()
    assert source_icon.startswith(png) and unpack_from('>II', source_icon, 16) == (25, 25)
    assert info['versionLabel'] == '0.11.0', f"Expected 0.11.0 PBW, got {info['versionLabel']}"
    assert all(t in binary for t in (b'Refreshing...', b'Checking access...', b'Change rejected'))
    assert all(text in binary for text in [b'approve',b'cancel',b'Compare code',b'Back: cancel',b'approveCart',b'Add, return and undo',b'Select: approve',b'Adding...',b'Undoing...',b'Verify cart'])
    assert all(text in binary for text in [b'launch',b'Update sign-in?',b'No saved login',b'Saved login invalid',b'Storage unavailable'])
    assert all(t in binary for t in (b'rememberShop', b'SHOP', b'Up: allow cart', b'Back: view only', b'Now and on future trips',
                                     b'Switch planned stores', b'Shared trips ask again'))
    assert all(t not in binary for t in (b'Enable cart', b'Remember shopping access', b'Select: remember'))
    assets = binary + archive.read('pebble-js-app.js') + archive.read('pebble-js-app.js.map') + archive.read('settings.html')
    assert all(term not in assets.lower() for term in [b'demo',b'notrip',b'fixture.js',b'avocado',b'lemons'])
    assert not any(text in binary for text in [b'READ ONLY', b'EDIT CART', b'EDIT: ADD + RETURN'])
    assert all(text in binary for text in [b'View only', b'Trip changed or locked', b'Check phone; reconnect', b'Solo trip only', b'Trip changed'])
    page = archive.read('settings.html')
    assert all(label in page and label in binary for label in [b'Cart access', b'Compare code'])
    assert not any(label in page for label in [b'checkbox', b'.checked', b'Allow cart edits', b'READ ONLY'])
    assert b'Future solo trips open ready to shop' in page
    assert b'switch planned stores in Pantry' in page
    assert b'Approve shared shopping on your watch' in page
    assert all(term not in page for term in (b'Remember shopping access', b'View trip', b'Enable cart'))
    script = archive.read('pebble-js-app.js')
    lines = [line.strip() for line in script.splitlines()]
    assert [line for line in lines if re.search(rb"(['\"`])POST\1", line, re.I)] == [
        b"requestOCS('POST',path,done,body);",
        b"function refusal(code) { return method === 'POST' && [400,404,409,422].indexOf(code) >= 0; }",
        b"if (method === 'POST' && [408,502,503,504].indexOf(response.status) >= 0)",
    ]
    assert [line for line in lines if re.search(rb'\bpost\(',line)] == [
        b"post(house,session,'/items/'+item+'/'+op,done);",
        b"post(house,session,'/advance',done,JSON.stringify({storeId:store}));",
        b'function post(house,session,suffix,done,body) {',
    ]
    assert all(t in binary and t in script for t in (b'stores',b'storePrev',b'storeNext',b'storeBack',b'switchStore'))
    assert all(t in binary for t in (b'Switch store',b'Current store',b'Select: change Pantry',b'Store rechecked'))
    assert all(t in binary and t in script for t in (b'allowShared',b'sharedBack',b'returnPick',b'returnYes',b'returnBack',b'switchNext'))
    assert all(t in binary for t in (b'Shared trip', b'Up: allow shared', b'Return to shared list?', b'Select: return\0',
                                     b'Select: switch store\0', b'Select: choose store\0'))
    for text in (b'Switch everyone to', b'Switch to', b'0 left', b'Other items remain', b'Back: menu (Undo)'):
        assert text + b'\0' in binary, f'Missing completion label: {text!r}'
    for text in (b'Switch for everyone to', b'Other store'):
        assert text + b'\0' not in binary, f'Obsolete completion label: {text!r}'
    assert all(term in page and term in script for term in (b'connectSave', b'phone-v1', b'saveStatus'))
    assert all(term not in page + script for term in (b"'saveShop'", b"'shop-v2'", b'stageSave'))
    assert b'saveFailed' in script and b'saveFailed' in binary
    assert b'I approved on my watch' in page and b'Sign-in sent' in page
    assert b'Nextcloud Pantry 0.39.0 or later' in page
    assert all(text in page for text in [b'Check session', b'Session unknown', b'Temporary session', b'No sign-in on this phone', b'Setup in progress'])
    assert b'For a new sign-in, disconnect first' not in page
    assert b'localStorage' not in page + binary
    assert script.count(b'var SAVED_SIGN_IN = true;') == 1 and b'SAVED_SIGN_IN = false' not in script
    assert not re.search(rb'\bpilot\b|not verified on Android|not production[- ]ready', page, re.I), 'Obsolete pilot warning in bundled settings'
    privacy = re.search(rb'<p\b[^>]*\bid="privacy"[^>]*>(.*?)</p>', page, re.S)
    disclosure = re.sub(rb'<[^>]+>', b'', privacy[1]) if privacy else b''
    assert all(text in disclosure for text in (
        b'dedicated, revocable app password', b'official Pebble app', b'private phone preferences',
        b'plain text, not a vault', b'Backups', b'same app ID', b'Install only trusted updates',
    )), 'Missing storage disclosure in bundled settings'
    inline_hashes = {}
    for tag in (b'script', b'style'):
        blocks = re.findall(rb'<' + tag + rb'>(.*?)</' + tag + rb'>', page, re.S)
        assert len(blocks) == 1
        inline_hashes[tag] = b64encode(sha256(blocks[0]).digest())
    policies = re.findall(rb'<meta http-equiv="Content-Security-Policy" content="([^"]+)">', page)
    assert policies == [b"default-src 'none'; script-src 'sha256-%s'; style-src 'sha256-%s'; "
                        b"base-uri 'none'; form-action 'none'; frame-src 'none'; connect-src 'none'" %
                        (inline_hashes[b'script'], inline_hashes[b'style'])], 'Bundled settings CSP changed or does not match inline assets'
    assert b"redirect: 'error'" in script and b"request.redirect !== 'error'" in script
    assert b'XMLHttpRequest' not in script + page and b'compileDisabled' not in script
    # Webpack rewrites require() and prefixes each line with a tab.
    prefs = Path('src/pkjs/remember.js').read_bytes().split(b'\n', 2)[2].strip()
    normalized = script.replace(b'\n\t', b'\n')
    assert normalized.count(prefs) == 1 and b'localStorage' not in normalized.replace(prefs, b'')
    assert all(text in page for text in [b'Sign in and save', b'Use saved sign-in', b'Forget and disconnect'])
    assert script.count(b'env.__localStorageShimmed !== true') == 1 and b'compileSaved' not in script
    assert set(archive.namelist()) == {'appinfo.json', 'pebble-js-app.js', 'pebble-js-app.js.map', 'settings.html',
                                      'emery/pebble-app.bin', 'emery/app_resources.pbpack', 'emery/manifest.json'}
    assert all(text in binary for text in [b'Cart rechecked', b'Queue cleared', b'Trip updated', b'Changed: not sent'])
    assert all(text in binary and text in archive.read('pebble-js-app.js') for text in [b'recover', b'reconciled', b'unsent', b'skipped'])
    assert all(term + b'\0' in binary and b"'" + term + b"'" in script
               for term in (b'checkingCart', b'retryCheck', b'retryOffer'))
    assert all(text + b'\0' in binary for text in (b'Checking cart...', b'Add not confirmed', b'Verifying item...',
                                                  b'Select: retry', b'Back: refresh'))
    assert b'Offline samples' not in page and b'Edit my test cart' not in page
    assert b'approveEdit' not in binary
    assert not any(text in binary for text in [b'Newest addition', b'Select: confirm', b'Back: dismiss'])
    assert all(text in binary for text in [b'Wait\0', b'Cart review', b'Refresh', b'Disconnect', b'Exit', b'Undo %s',
                                           b'Undo requested', b'Undo uncertain', b'Canceled %s', b'Undone %s'])
    assert all(text in binary for text in [b'Returning %s',b'Returned %s',b'Select to return',b'Cannot return'])
    assert b'cart-v2' in archive.read('pebble-js-app.js') and b'cart-v2' in archive.read('settings.html')
    assert b'reviewed =' not in archive.read('pebble-js-app.js')
    keys = 'Op Seq Token State Store Group Title Qty Progress Hint Buzz Undo Action Rows Ref Notice Route Shared DetailPage Article Launch'.split()
    assert info['messageKeys'] == info['appKeys'] == {key: i for i, key in enumerate(keys, 10000)}
    assert all(text in binary for text in [b'Queue stopped',b'Finishing...',b'Adding %s',b'Queued %s',b'More after saves',
                                          b'Select to add',b'Select: review return',b'Loading more...',b'CART\0',b'%lu left',
                                          b'Now at %s',b'Selection changed',b'Cached details only',
                                          b'Up/Down: more',b'Select: view cart',b'Finish on phone'])
    assert b'Back: list\0' in binary, 'Missing details footer'
    assert b'ARTICLE\0' not in binary, 'Obsolete details heading'
    assert b'article\0' in binary and all(text in script for text in (b'article', b'DetailPage', b'Article', b'Launch'))
    assert emery['application']['size'] == len(binary)
    assert emery['resources']['size'] == len(pack)
    assert archive.read(info['configPage']) == Path('settings.html').read_bytes()
    assert archive.read('pebble-js-app.js') == Path('build/pebble-js-app.js').read_bytes()
print(f'PBW metadata, settings, JS and Emery binary checked; native menu icon ID {icon_id}, 25×25 PNG, {size} bytes')
