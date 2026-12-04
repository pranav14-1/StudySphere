import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { lastWorkspace, useWorkspaces } from '../lib/workspaces';

/** Sends the user to their last workspace, or creates a first one. */
export default function HomeRedirect() {
  const { workspaces, status, upsert } = useWorkspaces();
  const navigate = useNavigate();
  const creating = useRef(false);

  useEffect(() => {
    if (status !== 'ready') return;
    if (workspaces.length) {
      const last = lastWorkspace.get();
      const target = workspaces.find((w) => w.id === last) || workspaces[0];
      navigate(`/w/${target.id}`, { replace: true });
    } else if (!creating.current) {
      creating.current = true;
      api.workspaces
        .create('My first workspace', 'Upload notes and start asking questions')
        .then((ws) => {
          upsert(ws);
          navigate(`/w/${ws.id}`, { replace: true });
        })
        .catch(() => {
          creating.current = false;
        });
    }
  }, [status, workspaces, navigate, upsert]);

  if (status === 'error') {
    return (
      <div className="center-state">
        <p>Couldn’t load your workspaces.</p>
        <button className="btn btn--primary" onClick={() => window.location.reload()}>
          Retry
        </button>
      </div>
    );
  }
  return (
    <div className="center-state">
      <span className="spinner" aria-label="Loading" />
    </div>
  );
}
