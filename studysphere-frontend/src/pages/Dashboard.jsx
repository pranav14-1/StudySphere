import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { workspaces } from '../services/api';
import { wsService } from '../services/websocket';
import { LogOut, Layout, Edit2, Trash2, Check, X } from 'lucide-react';

// Components
import ChatPanel from '../components/ChatPanel';
import FileUploadPanel from '../components/FileUploadPanel';
import ActivityFeed from '../components/ActivityFeed';

const Dashboard = () => {
  const navigate = useNavigate();
  const [workspace, setWorkspace] = useState(null);
  const [allWorkspaces, setAllWorkspaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState('');
  
  // Modal states
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [newWsTitle, setNewWsTitle] = useState('');
  const [newWsDesc, setNewWsDesc] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  
  // Chat management states
  const [editingId, setEditingId] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [hoveredWsId, setHoveredWsId] = useState(null);

  const fetchWorkspaces = async (token) => {
    try {
      const response = await workspaces.getAll();
      setAllWorkspaces(response.data);
      return response.data;
    } catch (err) {
      console.error("Failed to load workspaces", err);
      if (err.response && err.response.status === 401) {
        handleLogout();
      }
      return [];
    }
  };

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      navigate('/');
      return;
    }
    
    setUsername(localStorage.getItem('username') || 'User');

    const initializeWorkspace = async () => {
      const userWorkspaces = await fetchWorkspaces(token);
        
      if (userWorkspaces.length > 0) {
        setWorkspace(userWorkspaces[0]);
        wsService.connect(userWorkspaces[0].id, token);
      } else {
        try {
          const newWsResponse = await workspaces.create("My First Workspace", "Auto-generated workspace");
          setWorkspace(newWsResponse.data);
          setAllWorkspaces([newWsResponse.data]);
          wsService.connect(newWsResponse.data.id, token);
        } catch(e) {}
      }
      setLoading(false);
    };

    initializeWorkspace();

    return () => {
      wsService.disconnect();
    };
  }, [navigate]);

  const switchWorkspace = (ws) => {
    const token = localStorage.getItem('token');
    setWorkspace(ws);
    wsService.connect(ws.id, token);
  };

  const handleCreateWorkspace = async (e) => {
    e.preventDefault();
    if (!newWsTitle.trim()) return;
    try {
      const res = await workspaces.create(newWsTitle, newWsDesc);
      const newWs = res.data;
      setAllWorkspaces([...allWorkspaces, newWs]);
      switchWorkspace(newWs);
      setShowCreateModal(false);
      setNewWsTitle('');
      setNewWsDesc('');
    } catch (err) {
      alert("Failed to create workspace: " + (err.response?.data?.detail || err.message));
    }
  };

  const handleGenerateInvite = async () => {
    try {
      const res = await workspaces.generateInvite(workspace.id);
      const inviteHash = res.data.invite_hash;
      await navigator.clipboard.writeText(inviteHash);
      alert("Invite code copied to clipboard! Share this code with your team.");
    } catch (err) {
      alert("Failed to generate invite: " + (err.response?.data?.detail || err.message));
    }
  };

  const handleJoinWorkspace = async (e) => {
    e.preventDefault();
    if (!inviteCode.trim()) return;
    try {
      await workspaces.join(inviteCode);
      const token = localStorage.getItem('token');
      await fetchWorkspaces(token);
      setShowJoinModal(false);
      setInviteCode('');
      alert("Successfully joined workspace! Please select it from the dropdown.");
    } catch (err) {
      alert("Failed to join workspace: " + (err.response?.data?.detail || err.message));
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('username');
    wsService.disconnect();
    navigate('/');
  };

  const startEditing = (e, ws) => {
    e.stopPropagation();
    setEditingId(ws.id);
    setEditTitle(ws.title);
  };

  const handleRename = async (e, id) => {
    e.stopPropagation();
    if (!editTitle.trim()) {
      setEditingId(null);
      return;
    }
    try {
      await workspaces.update(id, editTitle);
      setAllWorkspaces(allWorkspaces.map(w => w.id === id ? { ...w, title: editTitle } : w));
      if (workspace && workspace.id === id) {
        setWorkspace({ ...workspace, title: editTitle });
      }
      setEditingId(null);
    } catch (err) {
      alert("Failed to rename workspace");
    }
  };

  const handleDelete = async (e, id) => {
    e.stopPropagation();
    if (window.confirm("Are you sure you want to delete this workspace? This cannot be undone.")) {
      try {
        await workspaces.delete(id);
        const updatedWorkspaces = allWorkspaces.filter(w => w.id !== id);
        setAllWorkspaces(updatedWorkspaces);
        if (workspace && workspace.id === id) {
          if (updatedWorkspaces.length > 0) {
            switchWorkspace(updatedWorkspaces[0]);
          } else {
            setWorkspace(null);
            wsService.disconnect();
          }
        }
      } catch (err) {
        alert("Failed to delete workspace: " + (err.response?.data?.detail || err.message));
      }
    }
  };

  if (loading) {
    return <div className="app-container" style={{ justifyContent: 'center', alignItems: 'center' }}>Loading StudySphere...</div>;
  }

  return (
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden', backgroundColor: 'var(--bg-color)' }}>
      {/* Left Sidebar (Darker theme usually) */}
      <div style={{ 
        width: '260px', 
        backgroundColor: '#171717', // ChatGPT style dark sidebar
        borderRight: '1px solid var(--border-color)',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        flexShrink: 0,
        color: '#ececec'
      }}>
        
        {/* Sidebar Header: Brand & New Chat */}
        <div style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
            <Layout size={20} color="var(--primary-brand)" />
            <h2 style={{ fontSize: '1.1rem', margin: 0, fontWeight: '600' }}>StudySphere</h2>
          </div>
          
          <button 
            onClick={() => setShowCreateModal(true)} 
            style={{ 
              backgroundColor: 'transparent', 
              border: '1px solid rgba(255,255,255,0.2)', 
              padding: '0.75rem', 
              borderRadius: 'var(--radius-md)', 
              color: 'white', 
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              transition: 'background-color 0.2s'
            }}
            onMouseOver={(e) => e.target.style.backgroundColor = 'rgba(255,255,255,0.1)'}
            onMouseOut={(e) => e.target.style.backgroundColor = 'transparent'}
          >
            <span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span style={{ fontSize: '1.2rem', lineHeight: 1 }}>+</span> New Workspace
            </span>
          </button>

          <button 
            onClick={() => setShowJoinModal(true)} 
            style={{ 
              backgroundColor: 'transparent', 
              border: 'none', 
              padding: '0.5rem', 
              borderRadius: 'var(--radius-md)', 
              color: '#a3a3a3', 
              cursor: 'pointer',
              textAlign: 'left',
              fontSize: '0.9rem'
            }}
            onMouseOver={(e) => e.target.style.backgroundColor = 'rgba(255,255,255,0.05)'}
            onMouseOut={(e) => e.target.style.backgroundColor = 'transparent'}
          >
            Join with Code
          </button>
        </div>

        {/* Workspace List (Chat History Equivalent) */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '0 1rem' }}>
          <div style={{ fontSize: '0.75rem', color: '#a3a3a3', marginTop: '1rem', marginBottom: '0.5rem', fontWeight: '500', paddingLeft: '0.5rem' }}>
            Workspaces
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            {allWorkspaces.map(ws => (
              <div 
                key={ws.id} 
                onClick={() => { if(editingId !== ws.id) switchWorkspace(ws); }}
                style={{ 
                  padding: '0.6rem 0.75rem', 
                  borderRadius: 'var(--radius-md)', 
                  cursor: 'pointer',
                  backgroundColor: workspace?.id === ws.id ? 'rgba(255,255,255,0.1)' : 'transparent',
                  color: workspace?.id === ws.id ? 'white' : '#ececec',
                  fontSize: '0.9rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.5rem'
                }}
                onMouseEnter={() => setHoveredWsId(ws.id)}
                onMouseLeave={() => setHoveredWsId(null)}
              >
                {editingId === ws.id ? (
                  <div style={{ display: 'flex', alignItems: 'center', width: '100%', gap: '0.5rem' }} onClick={e => e.stopPropagation()}>
                    <input 
                      autoFocus
                      value={editTitle}
                      onChange={e => setEditTitle(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleRename(e, ws.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      style={{ 
                        flex: 1, 
                        background: '#2f2f2f', 
                        border: '1px solid var(--primary-brand)', 
                        color: 'white', 
                        padding: '0.2rem 0.5rem', 
                        borderRadius: '4px',
                        fontSize: '0.9rem',
                        outline: 'none'
                      }} 
                    />
                    <Check size={16} onClick={(e) => handleRename(e, ws.id)} style={{ color: 'var(--success-color)', cursor: 'pointer' }} />
                    <X size={16} onClick={(e) => { e.stopPropagation(); setEditingId(null); }} style={{ color: '#a3a3a3', cursor: 'pointer' }} />
                  </div>
                ) : (
                  <>
                    <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>
                      {ws.title}
                    </div>
                    {hoveredWsId === ws.id && (
                      <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0 }}>
                        <Edit2 size={14} color="#a3a3a3" style={{ cursor: 'pointer' }} onClick={(e) => startEditing(e, ws)} />
                        <Trash2 size={14} color="#a3a3a3" style={{ cursor: 'pointer' }} onClick={(e) => handleDelete(e, ws.id)} />
                      </div>
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
          
          {workspace && (
            <div style={{ marginTop: '2rem', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '1.5rem' }}>
              <div style={{ fontSize: '0.75rem', color: '#a3a3a3', marginBottom: '0.8rem', fontWeight: '600', paddingLeft: '0.5rem', letterSpacing: '0.05em' }}>
                DOCUMENTS
              </div>
              <FileUploadPanel workspaceId={workspace.id} />
            </div>
          )}
        </div>

        {/* User Profile / Footer */}
        <div style={{ padding: '1rem', borderTop: '1px solid rgba(255,255,255,0.1)', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          {workspace && (
            <button 
              onClick={handleGenerateInvite} 
              style={{ 
                backgroundColor: 'transparent', 
                border: 'none', 
                color: '#a3a3a3', 
                padding: '0.5rem', 
                cursor: 'pointer',
                textAlign: 'left',
                fontSize: '0.85rem'
              }}
            >
              Share Invite Code
            </button>
          )}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.5rem' }}>
            <span style={{ fontSize: '0.9rem', fontWeight: '500' }}>{username}</span>
            <button 
              onClick={handleLogout} 
              style={{ 
                backgroundColor: 'transparent', 
                border: 'none', 
                color: '#a3a3a3', 
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center'
              }}
              title="Log out"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* Main Chat Area */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', position: 'relative', backgroundColor: '#212121', color: '#ececec' }}>
        {workspace ? <ChatPanel workspaceId={workspace.id} username={username} /> : <div style={{ margin: 'auto', color: '#a3a3a3' }}>Select a workspace to start</div>}
      </div>

      {/* ChatGPT Style Modals */}
      {showCreateModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
          <div style={{ 
            backgroundColor: '#2f2f2f', 
            width: '100%', 
            maxWidth: '440px', 
            borderRadius: '1rem', 
            padding: '2rem',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
            border: '1px solid rgba(255,255,255,0.1)'
          }}>
            <h2 style={{ fontSize: '1.25rem', fontWeight: '600', marginBottom: '1.5rem', color: 'white' }}>Create new workspace</h2>
            <form onSubmit={handleCreateWorkspace} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <label style={{ fontSize: '0.8rem', color: '#a3a3a3', fontWeight: '500' }}>WORKSPACE NAME</label>
                <input 
                  autoFocus
                  style={{ 
                    padding: '0.75rem 1rem', 
                    backgroundColor: '#212121', 
                    border: '1px solid rgba(255,255,255,0.1)', 
                    color: 'white',
                    borderRadius: '0.5rem',
                    fontSize: '0.95rem',
                    outline: 'none'
                  }} 
                  placeholder="e.g. Physics Exam Prep" 
                  value={newWsTitle} 
                  onChange={e => setNewWsTitle(e.target.value)} 
                  required 
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <label style={{ fontSize: '0.8rem', color: '#a3a3a3', fontWeight: '500' }}>DESCRIPTION (OPTIONAL)</label>
                <input 
                  style={{ 
                    padding: '0.75rem 1rem', 
                    backgroundColor: '#212121', 
                    border: '1px solid rgba(255,255,255,0.1)', 
                    color: 'white',
                    borderRadius: '0.5rem',
                    fontSize: '0.95rem',
                    outline: 'none'
                  }} 
                  placeholder="What is this workspace for?" 
                  value={newWsDesc} 
                  onChange={e => setNewWsDesc(e.target.value)} 
                />
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem' }}>
                <button type="button" onClick={() => setShowCreateModal(false)} style={{ flex: 1, padding: '0.75rem', backgroundColor: 'transparent', border: '1px solid rgba(255,255,255,0.1)', color: 'white', borderRadius: '0.5rem', cursor: 'pointer', fontSize: '0.95rem' }}>Cancel</button>
                <button type="submit" style={{ flex: 1, padding: '0.75rem', backgroundColor: '#10a37f', border: 'none', color: 'white', borderRadius: '0.5rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: '600' }}>Create</button>
              </div>
            </form>
          </div>
        </div>
      )}
      
      {showJoinModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
          <div style={{ 
            backgroundColor: '#2f2f2f', 
            width: '100%', 
            maxWidth: '440px', 
            borderRadius: '1rem', 
            padding: '2rem',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.5)',
            border: '1px solid rgba(255,255,255,0.1)'
          }}>
            <h2 style={{ fontSize: '1.25rem', fontWeight: '600', marginBottom: '1.5rem', color: 'white' }}>Join workspace</h2>
            <form onSubmit={handleJoinWorkspace} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <label style={{ fontSize: '0.8rem', color: '#a3a3a3', fontWeight: '500' }}>INVITE CODE</label>
                <input 
                  autoFocus
                  style={{ 
                    padding: '0.75rem 1rem', 
                    backgroundColor: '#212121', 
                    border: '1px solid rgba(255,255,255,0.1)', 
                    color: 'white',
                    borderRadius: '0.5rem',
                    fontSize: '0.95rem',
                    outline: 'none'
                  }} 
                  placeholder="Paste code here..." 
                  value={inviteCode} 
                  onChange={e => setInviteCode(e.target.value)} 
                  required 
                />
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.5rem' }}>
                <button type="button" onClick={() => setShowJoinModal(false)} style={{ flex: 1, padding: '0.75rem', backgroundColor: 'transparent', border: '1px solid rgba(255,255,255,0.1)', color: 'white', borderRadius: '0.5rem', cursor: 'pointer', fontSize: '0.95rem' }}>Cancel</button>
                <button type="submit" style={{ flex: 1, padding: '0.75rem', backgroundColor: '#10a37f', border: 'none', color: 'white', borderRadius: '0.5rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: '600' }}>Join</button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
};

export default Dashboard;
