# Local research notebook

Create a fresh folder using Python 3.11 or newer; it does not need extra packages for this step:

```sh
python scripts/workbench.py create "/path/to/new/research-folder"
```

Open that folder in your existing Jupyter or VS Code setup, or make a dedicated virtual environment. From the new folder:

```sh
python -m venv .venv
```

Windows PowerShell:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe workbench.py preview synthetic.csv --rows 3 --fingerprint
.\.venv\Scripts\python.exe -m jupyterlab --ip=127.0.0.1 --no-browser
```

macOS/Linux:

```sh
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python workbench.py preview synthetic.csv --rows 3 --fingerprint
.venv/bin/python -m jupyterlab --ip=127.0.0.1 --no-browser
```

Jupyter is optional, starts only when explicitly run, and binds to loopback. Open its printed local URL in your browser; keep default login enabled, don't share the URL with its token, and shut down the server when done. Run only notebooks you trust. Package installation requires access to your configured Python package index; no export or account credentials are needed. Do not install into the embedded Hermes backend environment. CSV preview CLI needs only Python; Parquet preview needs pandas and PyArrow. The notebook itself uses pandas for its table.

Open `market-research.ipynb` and run top to bottom. The synthetic example previews the first three source rows. For real data, replace the local path and fill source, exact series, time and adjustment conventions from the export metadata. Optional SHA-256 fingerprinting streams the file in 1 MiB chunks and can take time on large exports. A matching fingerprint identifies input bytes, not dataset accuracy. Preview is bounded and cannot verify missing rows, bar validity, session coverage or live freshness. Use `pono-bars` for window coverage and confirm exchange/session calendars separately.

Nothing is uploaded by this tool. Notebook output can retain market or account data: clear outputs and remove sensitive references before sharing. There is no brokerage connection or order feature. This starter is local tooling, not a published desktop installer or hosted Jupyter service.
