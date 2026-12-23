import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from prepare import KLINECHARTS_INTEGRITY, configure_klinecharts

DESKTOP = b'''{
  "dependencies": {
    "katex": "0.19.0",
    "lucide-react": "0.577.0"
  }
}
'''
LOCK = b'''importers:
  apps/desktop:
    dependencies:
      js-yaml:
        specifier: 4.3.2
        version: 4.3.2
      katex:
        specifier: 0.19.0
        version: 0.19.0
      lucide-react:
        specifier: 0.577.0
        version: 0.577.0(react@19.3.0)

packages:

  keyv@5.6.0:
    resolution: {integrity: sha512-CYDD3SOtsHtyXeEORYRx2qBtpDJFjRTGXUtmNEMGyzYOKj1TE3tycdlho7kA1Ufx9OYWZzg52QFBGALTirzDSw==}

snapshots:

  keyv@5.6.0:
    dependencies:
      '@keyv/serialize': 1.1.1

'''
NOTICES = Path(__file__).resolve().parents[1] / 'overlay/apps/desktop/public/third-party-notices/klinecharts'


class KLineChartsAssembly(unittest.TestCase):
    def test_only_expected_bytes_added_and_duplicate_refused(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)
            manifest = path / 'apps/desktop/package.json'
            manifest.parent.mkdir(parents=True)
            manifest.write_bytes(DESKTOP)
            lock = path / 'pnpm-lock.yaml'
            lock.write_bytes(LOCK)
            configure_klinecharts(path)
            self.assertEqual(json.loads(manifest.read_bytes())['dependencies']['klinecharts'], '10.1.1')
            self.assertEqual(manifest.read_bytes().replace(b'    "klinecharts": "10.1.1",\n', b''), DESKTOP)
            result = lock.read_bytes()
            for addition in (
                b'      klinecharts:\n        specifier: 10.1.1\n        version: 10.1.1\n',
                (f'  klinecharts@10.1.1:\n    resolution: {{integrity: {KLINECHARTS_INTEGRITY}}}\n\n').encode(),
                b'  klinecharts@10.1.1: {}\n\n',
            ):
                self.assertEqual(result.count(addition), 1)
                result = result.replace(addition, b'')
            self.assertEqual(result, LOCK)
            with self.assertRaises(ValueError):
                configure_klinecharts(path)
            manifest.write_bytes(DESKTOP)
            drift = LOCK.replace(b"'@keyv/serialize': 1.1.1", b"'@keyv/serialize': 2.9.9")
            lock.write_bytes(drift)
            with self.assertRaises(ValueError):
                configure_klinecharts(path)
            self.assertEqual(manifest.read_bytes(), DESKTOP)
            self.assertEqual(lock.read_bytes(), drift)

    def test_windows_manifest_crlf_with_upstream_lf_lockfile(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp)
            manifest = path / 'apps/desktop/package.json'
            manifest.parent.mkdir(parents=True)
            original = DESKTOP.replace(b'\n', b'\r\n')
            manifest.write_bytes(original)
            lock = path / 'pnpm-lock.yaml'
            lock.write_bytes(LOCK)
            configure_klinecharts(path)
            self.assertEqual(
                manifest.read_bytes().replace(b'    "klinecharts": "10.1.1",\r\n', b''),
                original,
            )
            self.assertIn(b'klinecharts@10.1.1', lock.read_bytes())
            self.assertNotIn(b'\r\n', lock.read_bytes())

    def test_notices_are_exact_release_bytes(self):
        for name, sha in {
            'LICENSE': 'ff8311d55ca5766d3888c688b0ecc0f292289a659e45bfee4dfc0870ab74e4ca',
            'NOTICE': 'e2a48226872b013c897676c3ae1b65dbebcbdd8d3fdcc29fed5073c3d6e5e231',
            'licenses/LICENSE-lightweight-charts': '53c3bce42b068bd4c9a7831e18d4d7e7eab1b9cd00b8a3faac0aa96793c99bc5',
        }.items():
            self.assertEqual(hashlib.sha256((NOTICES / name).read_bytes()).hexdigest(), sha)
