import { useState } from 'react';
import Modal from '../ui/Modal';
import { errorMessage } from '../../lib/api';

/** Create or edit a workspace. */
export default function WorkspaceFormModal({ open, onClose, initial, onSubmit, mode = 'create' }) {
  const [title, setTitle] = useState(initial?.title || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setError('');
    try {
      await onSubmit({ title: title.trim(), description: description.trim() });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'New workspace' : 'Workspace settings'}
      description={mode === 'create' ? 'A workspace holds one subject’s notes and its shared chat.' : undefined}
    >
      <form id="ws-form" onSubmit={submit} className="form">
        <label className="field">
          <span className="field__label">Name</span>
          <input
            className="input"
            autoFocus
            maxLength={80}
            placeholder="e.g. Thermodynamics, CS 101"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </label>
        <label className="field">
          <span className="field__label">
            Description <span className="field__optional">optional</span>
          </span>
          <input
            className="input"
            maxLength={280}
            placeholder="What’s this workspace for?"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal__actions">
          <button type="button" className="btn btn--ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy || !title.trim()}>
            {busy ? 'Saving…' : mode === 'create' ? 'Create workspace' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
