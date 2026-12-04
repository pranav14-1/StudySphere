import { useState } from 'react';
import { Outlet, useNavigate } from 'react-router-dom';
import Sidebar from '../components/Sidebar';
import WorkspaceFormModal from '../components/modals/WorkspaceFormModal';
import JoinModal from '../components/modals/JoinModal';
import { api } from '../lib/api';
import { useToast } from '../lib/toast';
import { useWorkspaces } from '../lib/workspaces';

export default function AppShell() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [modal, setModal] = useState(null); // 'create' | 'join'
  const { upsert, refresh } = useWorkspaces();
  const navigate = useNavigate();
  const toast = useToast();

  const create = async ({ title, description }) => {
    const ws = await api.workspaces.create(title, description);
    upsert(ws);
    navigate(`/w/${ws.id}`);
    toast.success(`Created “${ws.title}”`);
  };

  const onJoined = async ({ workspace_id, already_member }) => {
    await refresh().catch(() => {});
    navigate(`/w/${workspace_id}`);
    toast.success(already_member ? 'You’re already a member of that workspace' : 'Joined workspace');
  };

  const outletContext = {
    openSidebar: () => setSidebarOpen(true),
    openCreate: () => setModal('create'),
  };

  return (
    <div className="shell">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onCreate={() => {
          setSidebarOpen(false);
          setModal('create');
        }}
        onJoin={() => {
          setSidebarOpen(false);
          setModal('join');
        }}
      />
      <main className="shell__main">
        <Outlet context={outletContext} />
      </main>
      {modal === 'create' && <WorkspaceFormModal open onClose={() => setModal(null)} onSubmit={create} />}
      <JoinModal open={modal === 'join'} onClose={() => setModal(null)} onJoined={onJoined} />
    </div>
  );
}
