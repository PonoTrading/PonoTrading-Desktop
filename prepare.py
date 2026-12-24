"""Assemble a clean, editable PonoTrading development tree from verified upstream source."""
import argparse
import base64
import binascii
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import tarfile
import urllib.request

from pono_privacy import configure_privacy
from pono_presentation import configure_presentation

ROOT = Path(__file__).resolve().parent
URL = 'https://codeload.github.com/NousResearch/hermes-agent/tar.gz/refs/tags/v1.0.0'
SHA = 'e3f586ad2fa3fb701b945c900c15c2d78db439b18492da530fc31dff209e4098'


KLINECHARTS_VERSION = '10.1.1'
KLINECHARTS_INTEGRITY = 'sha512-M0vlViOKTFaXfvKW1oOT+ZCt3LbVtIgmgJN6m+c7Fqf3vQdMD4lDtbxjZwAIrbAsU12C134ssBQyjwVx66jZ0g=='


def configure_klinecharts(output):
    """Apply only the three lock additions for a dependency with no runtime dependencies."""
    package = output / 'apps' / 'desktop' / 'package.json'
    lock = output / 'pnpm-lock.yaml'
    manifest = package.read_bytes()
    lockfile = lock.read_bytes()
    package_key = f'klinecharts@{KLINECHARTS_VERSION}'
    existing = json.loads(manifest)
    if any('klinecharts' in existing.get(key, {}) for key in ('dependencies', 'devDependencies', 'optionalDependencies')):
        raise ValueError('Unexpected existing KLineChart dependency in pinned upstream desktop package')
    if b'klinecharts' in lockfile:
        raise ValueError('Unexpected existing KLineChart entry in pinned upstream lockfile')

    def insert_unique(data, anchor, lines):
        # Git on Windows can check out the overlay manifest with CRLF while
        # the pinned upstream lockfile is extracted byte-for-byte with LF.
        # Match each file's uniform convention without changing other bytes.
        newline = b'\r\n' if b'\r\n' in data else b'\n'
        if newline == b'\r\n' and b'\n' in data.replace(b'\r\n', b''):
            raise ValueError('Mixed newline conventions in KLineChart assembly input')
        anchor, lines = (value.encode().replace(b'\n', newline) for value in (anchor, lines))
        if data.count(anchor) != 1:
            raise ValueError('Pinned upstream KLineChart assembly context changed; review the dependency pin')
        return data.replace(anchor, anchor + lines, 1)

    manifest = insert_unique(manifest, '    "katex": "0.19.0",\n', f'    "klinecharts": "{KLINECHARTS_VERSION}",\n')
    lockfile = insert_unique(
        lockfile,
        '      js-yaml:\n        specifier: 4.3.2\n        version: 4.3.2\n'
        '      katex:\n        specifier: 0.19.0\n        version: 0.19.0\n',
        f'      klinecharts:\n        specifier: {KLINECHARTS_VERSION}\n        version: {KLINECHARTS_VERSION}\n')
    lockfile = insert_unique(
        lockfile,
        '  keyv@5.6.0:\n    resolution: {integrity: sha512-CYDD3SOtsHtyXeEORYRx2qBtpDJFjRTGXUtmNEMGyzYOKj1TE3tycdlho7kA1Ufx9OYWZzg52QFBGALTirzDSw==}\n\n',
        f'  {package_key}:\n    resolution: {{integrity: {KLINECHARTS_INTEGRITY}}}\n\n')
    lockfile = insert_unique(lockfile, "  keyv@5.6.0:\n    dependencies:\n      '@keyv/serialize': 1.1.1\n\n",
                             f'  {package_key}: {{}}\n\n')
    if json.loads(manifest)['dependencies']['klinecharts'] != KLINECHARTS_VERSION:
        raise ValueError('KLineChart pin landed outside desktop runtime dependencies')
    package.write_bytes(manifest)
    lock.write_bytes(lockfile)


def configure_renderer_sources(output):
    # The assembled tree lives under /build/, which the outer repository
    # ignores. Tailwind automatic detection otherwise silently drops utility
    # CSS (including the fixed positioning of Windows caption controls).
    styles = output / 'apps' / 'desktop' / 'src' / 'styles.css'
    css = styles.read_bytes()
    anchor = b"@import 'tailwindcss';"
    if css.count(anchor) != 1:
        raise ValueError('Unexpected Tailwind entry in the upstream desktop stylesheet.')
    sources = b"\n@source './**/*.{tsx,ts,jsx,js,html}';\n@source '../index.html';"
    styles.write_bytes(css.replace(anchor, anchor + sources))



_GATEWAY_PRESENTATION_REPLACEMENTS = {
    'hermes_cli/gateway.py': (
        ('Hermes Gateway Starting...                 │', 'PonoTrading Gateway Starting...            │'),
    ),
    'hermes_cli/gateway_windows.py': (
        (
            'Hermes Agent Gateway - Messaging Platform Integration',
            'PonoTrading Gateway - Messaging Platform Integration',
        ),
        ('Launched elevated Hermes gateway install prompt.', 'Launched elevated PonoTrading Gateway install prompt.'),
        ('Launched elevated Hermes gateway uninstall prompt.', 'Launched elevated PonoTrading Gateway uninstall prompt.'),
    ),
}


def configure_gateway_presentation(output):
    # Change only four display strings in the verified upstream sources. Keep
    # all scheduled task names, Startup paths, service labels, and commands.
    prepared = []
    for relative, replacements in _GATEWAY_PRESENTATION_REPLACEMENTS.items():
        target = output / relative
        data = target.read_bytes()
        for old, new in replacements:
            original = old.encode('utf-8')
            if data.count(original) != 1:
                raise ValueError(f'Unexpected gateway display label in {relative}. Review pinned upstream.')
            data = data.replace(original, new.encode('utf-8'), 1)
        prepared.append((target, data))
    for target, data in prepared:
        target.write_bytes(data)


def configure_windows_mcp_env_precedence(output):
    """Keep explicit stdio env values authoritative for Windows ASCII aliases."""
    target = output / 'tools/mcp/transport.py'
    data = target.read_bytes()
    anchor = (b'            if not getattr(value, "unset_ref", False):\n'
              b'                env[key] = value\n')
    replacement = (b'            if not getattr(value, "unset_ref", False):\n'
                   b'                # Windows child environments are case-insensitive, but\n'
                   b'                # this dict may include differently cased source names.\n'
                   b'                # Remove ASCII aliases before the explicit assignment.\n'
                   b'                if sys.platform == "win32" and key.isascii():\n'
                   b'                    for alias in tuple(env):\n'
                   b'                        if alias != key and alias.isascii() and alias.upper() == key.upper():\n'
                   b'                            del env[alias]\n'
                   b'                env[key] = value\n')
    if data.count(anchor) != 1:
        raise ValueError('Unexpected pinned MCP stdio environment assembly; review Windows env precedence.')
    target.write_bytes(data.replace(anchor, replacement))


def official_public_config(env):
    project = env.get('PONO_OFFICIAL_PUBLIC_PROJECT_URL', '').strip()
    key = env.get('PONO_OFFICIAL_PUBLIC_PUBLISHABLE_KEY', '').strip()
    host = re.fullmatch(r'https://([a-z0-9-]+)[.]supabase[.]co', project)
    if host and re.fullmatch(r'sb_publishable_[A-Za-z0-9_-]+', key):
        return project, key
    if host and re.fullmatch(r'[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+', key):
        try:
            claims_part = key.split('.')[1]
            claims = json.loads(base64.b64decode(claims_part + '=' * (-len(claims_part) % 4), altchars=b'-_', validate=True))
            if isinstance(claims, dict) and claims.get('role') == 'anon' and claims.get('ref') == host.group(1):
                return project, key
        except (binascii.Error, ValueError):
            pass
    raise SystemExit('Official builds require a valid project URL and a publishable or matching legacy anonymous client key.')


def assemble(archive, output, official_config=None):
    if output.exists():
        raise SystemExit('Choose a new --output directory to preserve local changes.')
    with archive.open('rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != SHA:
            raise SystemExit('Upstream checksum mismatch. Review the version before building.')
        stream.seek(0)
        output.mkdir(parents=True)
        with tarfile.open(fileobj=stream, mode='r|gz') as bundle:
            for item in bundle:
                if not item.isfile():
                    continue
                name = item.name.split('/', 1)[1]
                if name.startswith(('.github/', 'optional-skills/security/unbroker/')):
                    continue
                dest = (output / name).resolve()
                if not dest.is_relative_to(output.resolve()):
                    raise ValueError(name)
                dest.parent.mkdir(parents=True,exist_ok=True)
                with bundle.extractfile(item) as src, dest.open('wb') as dst:
                    shutil.copyfileobj(src, dst)
                dest.chmod(0o755 if item.mode & 0o111 else 0o644)
    shutil.copytree(ROOT/'overlay', output, dirs_exist_ok=True, ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
    if official_config is not None:
        project, key = official_config
        (output / 'apps/desktop/electron/pono-distribution.ts').write_text(
            'export const ponoOfficialDistribution = true as boolean\n'
            f'export const officialPonoProject = {json.dumps(project)}\n'
            f'export const officialPonoPublishableKey = {json.dumps(key)}\n', encoding='utf-8')
    configure_klinecharts(output)
    configure_renderer_sources(output)
    configure_windows_mcp_env_precedence(output)
    configure_gateway_presentation(output)
    configure_privacy(output)
    configure_presentation(output)
    print('Development tree ready at', output)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--archive', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT/'build'/'desktop')
    parser.add_argument('--official', action='store_true', help='Require official PonoTrading Discord sign-in')
    args = parser.parse_args()
    official_config = official_public_config(os.environ) if args.official else None
    source = args.archive or ROOT/'build'/'v1.0.0.tar.gz'
    if not args.archive and not source.exists():
        source.parent.mkdir(exist_ok=True)
        urllib.request.urlretrieve(URL, source)
    assemble(source, args.output, official_config)
