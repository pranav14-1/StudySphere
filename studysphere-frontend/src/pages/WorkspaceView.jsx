import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { Eraser, FileText, LogOut, Menu as MenuIcon, MoreHorizontal, Settings, Trash2, Users } from 'lucide-react';
import ChatPanel from '../components/chat/ChatPanel';
import DocumentsPanel from '../components/DocumentsPanel';
import Menu from '../components/ui/Menu';
import ConfirmModal from '../components/modals/ConfirmModal';
import PeopleModal from '../components/modals/PeopleModal';
import WorkspaceFormModal from '../components/modals/WorkspaceFormModal';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import { RealtimeProvider, useRealtime, useRealtimeStatus } from '../lib/realtime';
import { useToast } from '../lib/toast';
import { useDocuments } from '../lib/useDocuments';
import { lastWorkspace, useWorkspaces } from '../lib/workspaces';

const STATUS_LABEL = {
  open: 'Live',
  connecting: 'Connecting…',
  reconnecting: 'Reconnecting…',
  closed: 'Offline',
};

function ConnectionPill() {
  const status = useRealtimeStatus();
  return (
    <span className={`conn conn--${status}`} title={status === 'open' ? 'Realtime updates are on' : STATUS_LABEL[status]}>
      <span className="conn__dot" aria-hidden />
      <span className="conn__label">{STATUS_LABEL[status]}</span>
    </span>
  );
}

function Workspace({ workspace }) {
  const { user } = useAuth();
  const { openSidebar } = useOutletContext();
  const { upsert, removeLocal, refresh } = useWorkspaces();
  const toast = useToast();
  const navigate = useNavigate();
  const documents = useDocuments(workspace.id);
  const isAdmin = workspace.role === 'admin';

  const [docsOpen, setDocsOpen] = useState(() => window.matchMedia('(min-width: 1200px)').matches);
  const [modal, setModal] = useState(null); // settings | people | delete | leave | clear

  // Nudge new users toward uploading.
  useEffect(() => {
    if (documents.loaded && documents.docs.length === 0) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time UI nudge after load
      setDocsOpen(true);
    }
  }, [documents.loaded, documents.docs.length]);

  useRealtime((e) => {
    if (e.event === 'workspace_deleted') {
      toast.info(`“${workspace.title}” was deleted by an admin`);
      removeLocal(workspace.id);
      navigate('/', { replace: true });
    }
  });

  const goHomeAfterRemoval = () => {
    removeLocal(workspace.id);
    navigate('/', { replace: true });
  };

  const actions = [
    { label: 'People & invites', icon: Users, onClick: () => setModal('people') },
    { label: 'Workspace settings', icon: Settings, onClick: () => setModal('settings'), hidden: !isAdmin },
    { label: 'Clear chat history', icon: Eraser, onClick: () => setModal('clear'), hidden: !isAdmin },
    { label: 'Leave workspace', icon: LogOut, onClick: () => setModal('leave'), hidden: isAdmin, danger: true },
    { label: 'Delete workspace', icon: Trash2, onClick: () => setModal('delete'), hidden: !isAdmin, danger: true },
  ];

  const withToast = (fn, success) => async () => {
    try {
      await fn();
      if (success) toast.success(success);
    } catch (e) {
      toast.error(errorMessage(e));
      throw e;
    }
  };

  return (
    <div className={`workspace ${docsOpen ? 'has-docs' : ''}`}>
      <div className="workspace__center">
        <header className="topbar">
          <button className="icon-btn hide-desktop" onClick={openSidebar} aria-label="Open menu">
            <MenuIcon size={20} />
          </button>
          <div className="topbar__title">
            <h1 title={workspace.title}>{workspace.title}</h1>
            <span className="topbar__meta">
              {workspace.member_count} member{workspace.member_count === 1 ? '' : 's'}
              {' · '}
              {documents.readyCount} doc{documents.readyCount === 1 ? '' : 's'}
              {documents.processingCount > 0 && ` · ${documents.processingCount} processing`}
            </span>
          </div>
          <div className="topbar__actions">
            <ConnectionPill />
            <button className="btn btn--ghost btn--sm hide-mobile" onClick={() => setModal('people')}>
              <Users size={16} aria-hidden /> Invite
            </button>
            <button
              className={`btn btn--ghost btn--sm ${docsOpen ? 'is-active' : ''}`}
              onClick={() => setDocsOpen((o) => !o)}
              aria-pressed={docsOpen}
            >
              <FileText size={16} aria-hidden />
              <span className="hide-mobile">Documents</span>
              {documents.docs.length > 0 && <span className="count">{documents.docs.length}</span>}
            </button>
            <Menu
              items={actions}
              label="Workspace actions"
              trigger={({ toggle, ...aria }) => (
                <button className="icon-btn" onClick={toggle} {...aria}>
                  <MoreHorizontal size={18} />
                </button>
              )}
            />
          </div>
        </header>

        <ChatPanel
          key={workspace.id}
          workspaceId={workspace.id}
          me={user}
          hasDocs={documents.readyCount > 0}
          docsProcessing={documents.processingCount > 0}
          onOpenDocs={() => setDocsOpen(true)}
        />
      </div>

      {docsOpen && <div className="scrim scrim--docs is-open" onClick={() => setDocsOpen(false)} aria-hidden />}
      {docsOpen && (
        <DocumentsPanel
          workspaceId={workspace.id}
          documents={documents}
          me={user}
          isAdmin={isAdmin}
          onClose={() => setDocsOpen(false)}
        />
      )}

      {modal === 'settings' && (
        <WorkspaceFormModal
          open
          mode="edit"
          initial={workspace}
          onClose={() => setModal(null)}
          onSubmit={async (patch) => {
            upsert(await api.workspaces.update(workspace.id, patch));
            toast.success('Workspace updated');
          }}
        />
      )}
      <PeopleModal
        open={modal === 'people'}
        onClose={() => setModal(null)}
        workspace={workspace}
        me={user}
        onMembersChanged={() => refresh().catch(() => {})}
      />
      <ConfirmModal
        open={modal === 'clear'}
        title="Clear chat history?"
        confirmLabel="Clear history"
        danger
        onClose={() => setModal(null)}
        onConfirm={withToast(() => api.chat.clear(workspace.id), 'Chat cleared')}
      >
        All messages in this workspace will be deleted for everyone. Documents are kept.
      </ConfirmModal>
      <ConfirmModal
        open={modal === 'leave'}
        title="Leave workspace?"
        confirmLabel="Leave"
        danger
        onClose={() => setModal(null)}
        onConfirm={withToast(async () => {
          await api.workspaces.removeMember(workspace.id, user.id);
          goHomeAfterRemoval();
        }, `You left “${workspace.title}”`)}
      >
        You’ll lose access to <strong>{workspace.title}</strong> until someone invites you again.
      </ConfirmModal>
      <ConfirmModal
        open={modal === 'delete'}
        title="Delete workspace?"
        confirmLabel="Delete forever"
        danger
        onClose={() => setModal(null)}
        onConfirm={withToast(async () => {
          await api.workspaces.remove(workspace.id);
          goHomeAfterRemoval();
        }, 'Workspace deleted')}
      >
        <strong>{workspace.title}</strong>, its documents and its chat history will be permanently deleted for all{' '}
        {workspace.member_count} member{workspace.member_count === 1 ? '' : 's'}.
      </ConfirmModal>
    </div>
  );
}

export default function WorkspaceView() {
  const { workspaceId } = useParams();
  const id = Number(workspaceId);
  const { workspaces, status, refresh, removeLocal } = useWorkspaces();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const workspace = workspaces.find((w) => w.id === id);

  useEffect(() => {
    if (workspace) lastWorkspace.set(workspace.id);
  }, [workspace]);

  // Not in the cached list (e.g. just joined in another tab): refresh once.
  useEffect(() => {
    if (status === 'ready' && !workspace) {
      refresh()
        .then((list) => {
          if (!list.some((w) => w.id === id)) {
            toast.error('That workspace doesn’t exist or you no longer have access.');
            navigate('/', { replace: true });
          }
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, id]);

  const onFatal = useCallback(
    (code) => {
      if (code === 4401) {
        signOut(true);
      } else {
        toast.error('You no longer have access to this workspace.');
        removeLocal(id);
        navigate('/', { replace: true });
      }
    },
    [signOut, toast, removeLocal, id, navigate],
  );

  if (!workspace) {
    return (
      <div className="center-state">
        <span className="spinner" aria-label="Loading workspace" />
      </div>
    );
  }

  return (
    <RealtimeProvider key={id} workspaceId={id} onFatal={onFatal}>
      <Workspace key={id} workspace={workspace} />
    </RealtimeProvider>
  );
}
