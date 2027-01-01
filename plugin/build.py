#!/usr/bin/env python3
"""Pack the web interface into one VLC extension: dist/vlc-web-remote.lua"""
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INCLUDE = ['*.html', '*.lua', 'favicon.ico', 'manifest.json', 'sw.js', 'css/*', 'js/*', 'images/*', 'requests/*']


def lua_string(data):
    out = []
    for byte in data:
        if byte == 10:
            out.append('\\n')
        elif byte in b'"\\':
            out.append('\\' + chr(byte))
        elif 32 <= byte < 127:
            out.append(chr(byte))
        else:
            out.append(f'\\{byte:03d}')
    return '"' + ''.join(out) + '"'


paths = sorted({p.relative_to(ROOT).as_posix() for glob in INCLUDE for p in ROOT.glob(glob) if p.is_file()})
files = [(path, (ROOT / path).read_bytes()) for path in paths]
folders = sorted({Path(path).parent.as_posix() for path in paths} - {'.'})
source = (ROOT / 'plugin/extension.lua').read_text(encoding='utf-8')

digest = hashlib.sha256(source.encode())
for path, data in files:
    digest.update(f'{path}\0{len(data)}\0'.encode() + data)

for mark, lines in {
    '@BUILD@': digest.hexdigest()[:8],
    '--@FOLDERS@': ''.join(f'\n    "{folder}",' for folder in folders),
    '--@FILES@': ''.join(f'\n    {{ "{path}", {lua_string(data)} }},' for path, data in files),
}.items():
    assert source.count(mark) == 1, mark
    source = source.replace(mark, lines)

target = ROOT / 'dist/vlc-web-remote.lua'
target.parent.mkdir(exist_ok=True)
target.write_text(source, encoding='utf-8', newline='\n')
print(f'{target.relative_to(ROOT)}: {len(files)} files, {target.stat().st_size // 1024} KB')
