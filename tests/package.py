"""Verify the archive matches what we tested, without extracting it."""

from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path
import re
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
    assert info['versionLabel'] == '0.8.5', f"Expected 0.8.5 PBW, got {info['versionLabel']}"
    binary = archive.read('emery/pebble-app.bin')
    assert all(t in binary for t in (b'Refreshing...', b'Checking access...'))
    assert all(text in binary for text in [b'approve',b'cancel',b'Compare code',b'Back: cancel',b'approveCart',b'Add, return and undo',b'Select: approve',b'Adding...',b'Undoing...',b'Verify cart'])
    assert all(text in binary for text in [b'launch',b'Update sign-in?',b'No saved login',b'Saved login invalid',b'Storage unavailable'])
    assert all(t in binary for t in (b'rememberShop', b'SHOP', b'Up: allow cart', b'Back: view only', b'Now and on future'))
    assert all(t not in binary for t in (b'Enable cart', b'Remember shopping access', b'Select: remember'))
    assets = binary + archive.read('pebble-js-app.js') + archive.read('pebble-js-app.js.map') + archive.read('settings.html')
    assert all(term not in assets.lower() for term in [b'demo',b'notrip',b'fixture.js',b'avocado',b'lemons'])
    assert not any(text in binary for text in [b'READ ONLY', b'EDIT CART', b'EDIT: ADD + RETURN'])
    assert all(text in binary for text in [b'View only', b'Trip changed or locked', b'Check phone; reconnect', b'Solo trip only', b'Trip changed'])
    page = archive.read('settings.html')
    assert all(label in page and label in binary for label in [b'Cart access', b'Compare code'])
    assert not any(label in page for label in [b'checkbox', b'.checked', b'Allow cart edits', b'READ ONLY'])
    assert b'Future solo trips open ready to shop' in page
    assert all(term not in page for term in (b'Remember shopping access', b'View trip', b'Enable cart'))
    assert all(term in page and term in archive.read('pebble-js-app.js') for term in (b'saveShop', b'shop-v2'))
    assert b'I approved on my watch' in page and b'Sign-in sent' in page
    assert b'Nextcloud Pantry 0.39.0 or later' in page
    assert all(text in page for text in [b'Check session', b'Session unknown', b'Temporary session', b'No temporary session', b'Setup in progress'])
    assert b'For a new sign-in, disconnect first' not in page
    assert b'localStorage' not in page + binary
    script = archive.read('pebble-js-app.js')
    assert script.count(b'var SAVED_SIGN_IN = true;') == 1 and b'SAVED_SIGN_IN = false' not in script
    assert not re.search(rb'\bpilot\b|not verified on Android|not production[- ]ready', page, re.I), 'Obsolete pilot warning in bundled settings'
    privacy = re.search(rb'<p\b[^>]*\bid="privacy"[^>]*>(.*?)</p>', page, re.S)
    disclosure = re.sub(rb'<[^>]+>', b'', privacy[1]) if privacy else b''
    assert all(text in disclosure for text in (
        b'Remember sign-in is optional', b'limited account', b'dedicated, revocable app password',
        b'readable, not a vault', b'backup or transfer', b'same UUID', b'Install only trusted updates',
    )), 'Missing Remember sign-in guidance in bundled settings'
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
    assert all(text in page for text in [b'Remember sign-in', b'Use saved sign-in', b'Forget and disconnect'])
    assert script.count(b'env.__localStorageShimmed !== true') == 1 and b'compileSaved' not in script
    assert set(archive.namelist()) == {'appinfo.json', 'pebble-js-app.js', 'pebble-js-app.js.map', 'settings.html',
                                      'emery/pebble-app.bin', 'emery/app_resources.pbpack', 'emery/manifest.json'}
    assert all(text in binary for text in [b'Cart rechecked', b'Queue cleared', b'Trip updated', b'Changed: not sent'])
    assert all(text in binary and text in archive.read('pebble-js-app.js') for text in [b'recover', b'reconciled', b'unsent', b'skipped'])
    assert b'Offline samples' not in page and b'Edit my test cart' not in page
    assert b'approveEdit' not in binary
    assert not any(text in binary for text in [b'Newest addition', b'Select: confirm', b'Back: dismiss'])
    assert all(text in binary for text in [b'Wait\0', b'Cart review', b'Refresh', b'Disconnect', b'Exit', b'Undo %s',
                                           b'Undo requested', b'Undo uncertain', b'Canceled %s', b'Undone %s'])
    assert all(text in binary for text in [b'Returning %s',b'Returned %s',b'Select to return',b'Cannot return'])
    assert b'cart-v2' in archive.read('pebble-js-app.js') and b'cart-v2' in archive.read('settings.html')
    assert b'reviewed =' not in archive.read('pebble-js-app.js')
    keys = 'Op Seq Token State Store Group Title Qty Progress Hint Buzz Undo Action Rows Ref Notice'.split()
    assert info['messageKeys'] == info['appKeys'] == {key: i for i, key in enumerate(keys, 10000)}
    assert all(text in binary for text in [b'Queue stopped',b'Finishing...',b'Adding %s',b'Select to add'])
    assert json.loads(archive.read('emery/manifest.json'))['application']['size'] > 0
    assert archive.read(info['configPage']) == Path('settings.html').read_bytes()
    assert archive.read('pebble-js-app.js') == Path('build/pebble-js-app.js').read_bytes()
print('PBW metadata, settings, JS and Emery binary checked')
