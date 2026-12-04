import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, errorMessage } from '../lib/api';
import { useToast } from '../lib/toast';
import { useWorkspaces } from '../lib/workspaces';

export default function JoinPage() {
  const { code } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { refresh } = useWorkspaces();
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api.workspaces
      .join(code)
      .then(async (res) => {
        await refresh().catch(() => {});
        toast.success(res.already_member ? 'You’re already a member' : 'Joined workspace');
        navigate(`/w/${res.workspace_id}`, { replace: true });
      })
      .catch((e) => setError(errorMessage(e)));
  }, [code, navigate, refresh, toast]);

  return (
    <div className="center-state">
      {error ? (
        <>
          <h1 className="center-state__title">Couldn’t join</h1>
          <p className="muted">{error}</p>
          <Link className="btn btn--primary" to="/">
            Go to my workspaces
          </Link>
        </>
      ) : (
        <>
          <span className="spinner" aria-hidden />
          <p className="muted">Joining workspace…</p>
        </>
      )}
    </div>
  );
}
