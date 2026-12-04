import { useEffect, useState } from 'react';
import { Check, Copy, Link2, RefreshCw, UserMinus } from 'lucide-react';
import Modal from '../ui/Modal';
import Avatar from '../ui/Avatar';
import { api, errorMessage } from '../../lib/api';
import { useToast } from '../../lib/toast';

function CopyField({ label, value, icon: Icon }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-field">
      <span className="field__label">{label}</span>
      <div className="copy-field__row">
        <code className="copy-field__value">{value || '…'}</code>
        <button
          className="btn btn--ghost btn--sm"
          disabled={!value}
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check size={14} aria-hidden /> : <Icon size={14} aria-hidden />} {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
}

export default function PeopleModal({ open, onClose, workspace, me, onMembersChanged }) {
  const toast = useToast();
  const isAdmin = workspace?.role === 'admin';
  const [members, setMembers] = useState([]);
  const [code, setCode] = useState('');
  const [rotating, setRotating] = useState(false);

  useEffect(() => {
    if (!open || !workspace) return;
    api.workspaces.members(workspace.id).then(setMembers).catch((e) => toast.error(errorMessage(e)));
    if (isAdmin) api.workspaces.invite(workspace.id).then((r) => setCode(r.code)).catch(() => {});
  }, [open, workspace, isAdmin, toast]);

  const rotate = async () => {
    setRotating(true);
    try {
      setCode((await api.workspaces.rotateInvite(workspace.id)).code);
      toast.success('New invite code created. The old one no longer works.');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setRotating(false);
    }
  };

  const removeMember = async (m) => {
    try {
      await api.workspaces.removeMember(workspace.id, m.user_id);
      setMembers((cur) => cur.filter((x) => x.user_id !== m.user_id));
      onMembersChanged?.();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const link = code ? `${window.location.origin}/join/${code}` : '';

  return (
    <Modal open={open} onClose={onClose} title="People" description={workspace?.title}>
      {isAdmin ? (
        <section className="invite">
          <CopyField label="Invite link" value={link} icon={Link2} />
          <CopyField label="Invite code" value={code} icon={Copy} />
          <button className="link-btn" onClick={rotate} disabled={rotating}>
            <RefreshCw size={12} className={rotating ? 'spin' : ''} aria-hidden /> Reset code (stops the old one working)
          </button>
        </section>
      ) : (
        <p className="muted">Only workspace admins can invite people.</p>
      )}

      <h3 className="section-title">Members · {members.length}</h3>
      <ul className="member-list">
        {members.map((m) => (
          <li key={m.user_id} className="member">
            <Avatar name={m.username} size={32} />
            <span className="member__name">
              {m.username}
              {m.user_id === me?.id && <span className="muted"> (you)</span>}
            </span>
            <span className={`role role--${m.role}`}>{m.role}</span>
            {isAdmin && m.user_id !== me?.id && (
              <button className="icon-btn icon-btn--sm" onClick={() => removeMember(m)} aria-label={`Remove ${m.username}`}>
                <UserMinus size={14} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </Modal>
  );
}
