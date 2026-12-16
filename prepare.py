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
