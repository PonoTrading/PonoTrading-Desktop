"""Assemble a clean, editable PonoTrading development tree from verified upstream source."""
import argparse
import hashlib
from pathlib import Path
import shutil
import tarfile
import urllib.request

ROOT = Path(__file__).resolve().parent
URL = 'https://codeload.github.com/NousResearch/hermes-agent/tar.gz/refs/tags/v1.0.0'
SHA = 'e3f586ad2fa3fb701b945c900c15c2d78db439b18492da530fc31dff209e4098'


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


def assemble(archive, output):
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
    configure_renderer_sources(output)
    configure_gateway_presentation(output)
    print('Development tree ready at', output)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--archive', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT/'build'/'desktop')
    args = parser.parse_args()
    source = args.archive or ROOT/'build'/'v1.0.0.tar.gz'
    if not args.archive and not source.exists():
        source.parent.mkdir(exist_ok=True)
        urllib.request.urlretrieve(URL, source)
    assemble(source, args.output)
