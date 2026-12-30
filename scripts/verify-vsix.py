"""Verify exactly what will be installed, without running code from the archive."""
from hashlib import sha256
import json
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

root = Path(__file__).resolve().parent.parent
pkg = json.loads((root / "package.json").read_text())
file = root / "dist" / f"{pkg['name']}-{pkg['version']}.vsix"
checksum = file.with_suffix(".vsix.sha256").read_text().split()[0]
assert checksum == sha256(file.read_bytes()).hexdigest()
fixed = {
    "extension.vsixmanifest", "[Content_Types].xml", "extension/package.json",
    "extension/package.nls.json", "extension/package.nls.zh-cn.json",
    "extension/readme.md", "extension/README.zh-CN.md", "extension/LICENSE.txt",
    "extension/PRIVACY.md", "extension/changelog.md", "extension/resources/icon.png",
}
built = {f"extension/{f.relative_to(root).as_posix()}": f for f in (root / 'out').rglob('*') if f.is_file()}
with ZipFile(file) as archive:
    names = archive.namelist()
    assert len(set(names)) == len(names)
    assert archive.testzip() is None
    unexpected = set(names).symmetric_difference(fixed.union(built))
    assert not unexpected, unexpected
    for name in names:
        path = PurePosixPath(name)
        assert '..' not in path.parts and not path.is_absolute()
        data = archive.read(name)
        if name in built:
            assert data == built[name].read_bytes(), name
        if name.endswith('.wasm'):
            assert data.startswith(b'\x00asm')
        if name.endswith(('.js', '.json', '.md', '.txt')):
            assert str(root).encode() not in data, name
    installed = json.loads(archive.read('extension/package.json'))
    assert installed['version'] == pkg['version'] and installed['publisher'] == pkg['publisher']
    assert 'extension/' + installed['main'].removeprefix('./') in names
    assert 'extension/' + installed['icon'] in names
    assert 'extension/out/runtime/ThirdPartyNotices.txt' in names
print(f"Verified {file.name} · {len(names)} files · {file.stat().st_size:,} bytes · SHA-256 {checksum}")
