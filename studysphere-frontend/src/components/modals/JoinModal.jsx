import { useState } from 'react';
import Modal from '../ui/Modal';
import { api, errorMessage } from '../../lib/api';

const formatCode = (v) => {
  const raw = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
};

export default function JoinModal({ open, onClose, onJoined }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.workspaces.join(code);
      setCode('');
      onJoined(res);
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Join a workspace" description="Enter the 8-character code a classmate shared with you.">
      <form onSubmit={submit} className="form">
        <label className="field">
          <span className="field__label">Invite code</span>
          <input
            className="input input--code"
            autoFocus
            autoComplete="off"
            spellCheck={false}
            placeholder="ABCD-2345"
            value={code}
            onChange={(e) => setCode(formatCode(e.target.value))}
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
          <button type="submit" className="btn btn--primary" disabled={busy || code.replace('-', '').length < 8}>
            {busy ? 'Joining…' : 'Join workspace'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
