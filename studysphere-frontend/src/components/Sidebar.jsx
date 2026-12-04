import { NavLink } from 'react-router-dom';
import { LogIn, LogOut, Plus, X } from 'lucide-react';
import Logo from './ui/Logo';
import Avatar from './ui/Avatar';
import { useAuth } from '../lib/auth';
import { useWorkspaces } from '../lib/workspaces';

export default function Sidebar({ open, onClose, onCreate, onJoin }) {
  const { user, signOut } = useAuth();
  const { workspaces, status } = useWorkspaces();

  return (
    <>
      <div className={`scrim ${open ? 'is-open' : ''}`} onClick={onClose} aria-hidden />
      <nav className={`sidebar ${open ? 'is-open' : ''}`} aria-label="Workspaces">
        <div className="sidebar__top">
          <Logo size={28} />
          <button className="icon-btn hide-desktop" onClick={onClose} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>

        <div className="sidebar__actions">
          <button className="btn btn--primary btn--block" onClick={onCreate}>
            <Plus size={16} aria-hidden /> New workspace
          </button>
          <button className="btn btn--ghost btn--block" onClick={onJoin}>
            <LogIn size={16} aria-hidden /> Join with code
          </button>
        </div>

        <div className="sidebar__label">Workspaces</div>
        <ul className="ws-list">
          {status === 'loading' &&
            [0, 1, 2].map((i) => (
              <li key={i}>
                <div className="skeleton skeleton--line" />
              </li>
            ))}
          {workspaces.map((ws) => (
            <li key={ws.id}>
              <NavLink to={`/w/${ws.id}`} className={({ isActive }) => `ws-link ${isActive ? 'is-active' : ''}`} onClick={onClose}>
                <span className="ws-link__dot" style={{ '--hue': (ws.id * 67) % 360 }} aria-hidden />
                <span className="ws-link__title">{ws.title}</span>
                {ws.member_count > 1 && <span className="ws-link__meta">{ws.member_count}</span>}
              </NavLink>
            </li>
          ))}
        </ul>

        <div className="sidebar__user">
          <Avatar name={user?.username || '?'} size={32} />
          <div className="sidebar__user-text">
            <span className="sidebar__user-name">{user?.username}</span>
            <span className="sidebar__user-email">{user?.email}</span>
          </div>
          <button className="icon-btn" onClick={() => signOut()} aria-label="Sign out" title="Sign out">
            <LogOut size={16} />
          </button>
        </div>
      </nav>
    </>
  );
}
