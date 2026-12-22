import { useState } from 'react'

type Project = { name: string; notebook: string }
type NotebookBridge = {
  ponoNotebookCreate?: () => Promise<
    { ok: true; project: Project } | { ok: false; error: { code: string; message: string } }
  >
  ponoNotebookOpen?: () => Promise<boolean>
}

export function NativeNotebook() {
  const bridge = window.hermesDesktop as (typeof window.hermesDesktop & NotebookBridge) | undefined
  const [busy, setBusy] = useState(false)
  const [project, setProject] = useState<Project | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  if (!bridge?.ponoNotebookCreate) {
    return null
  }

  const create = async () => {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const response = await bridge.ponoNotebookCreate!()
      if (response.ok) {
        setProject(response.project)
        setNotice('Notebook starter created.')
      } else if (response.error.code.toLowerCase() !== 'cancelled') {
        setError(response.error.message)
      }
    } catch {
      setError('Could not create the notebook starter.')
    } finally {
      setBusy(false)
    }
  }

  const open = async () => {
    setError('')
    try {
      if (!(await bridge.ponoNotebookOpen?.())) {
        setError('Could not open the project folder. Open the selected location in your file manager.')
      }
    } catch {
      setError('Could not open the project folder.')
    }
  }

  return (
    <div className="pono-workbench-notebook">
      <p>
        Pick a local parent folder. This creates a new <strong>Pono Market Research</strong> folder with a notebook and
        sample data. Existing files will not be replaced.
      </p>
      <div className="pono-workbench-actions">
        <button
          className="pono-workbench-action pono-workbench-primary"
          type="button"
          onClick={() => void create()}
          disabled={busy}
        >
          Create starter notebook
        </button>
        {project && bridge.ponoNotebookOpen && (
          <button className="pono-workbench-action" type="button" onClick={() => void open()} disabled={busy}>
            Show notebook folder
          </button>
        )}
      </div>
      {(busy || notice) && <p role="status">{busy ? 'Choose a local folder…' : notice}</p>}
      {project && (
        <p data-testid="pono-notebook-result">
          <strong>
            {project.name}/{project.notebook}
          </strong>
          . Open it with an existing Jupyter or VS Code setup, or use the generated setup guide. Nothing is installed or
          started automatically.
        </p>
      )}
      {error && (
        <p role="alert" className="pono-workbench-error">
          {error}
        </p>
      )}
    </div>
  )
}
