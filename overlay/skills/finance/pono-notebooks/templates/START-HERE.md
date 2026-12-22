# Start your local research

Open `market-research.ipynb` in a local Jupyter or VS Code notebook environment you already use. Run the cells from top to bottom. The bundled CSV contains synthetic price bars, not live market data.

If you need Jupyter, open a terminal in this folder, create an isolated environment with `python -m venv .venv`, then use your platform's commands below.

Windows (PowerShell):

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe workbench.py preview synthetic.csv --rows 3
.\.venv\Scripts\python.exe -m jupyterlab --ip=127.0.0.1 --no-browser
```

macOS and Linux:

```sh
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python workbench.py preview synthetic.csv --rows 3
.venv/bin/python -m jupyterlab --ip=127.0.0.1 --no-browser
```

Install packages only if you want this separate notebook environment. Open the printed local URL yourself, keep default authentication enabled, never share its token, and shut down the server when done. The terminal preview needs only Python for CSV. Pandas and PyArrow are optional for tables and Parquet. These commands do not use an AI model or upload data.

Replace the synthetic path and metadata with your own authorized export. A bounded preview is not full-session coverage; use PonoTrading Desktop Price History for that check. Keep real data and notebook outputs private unless you choose to share them.
