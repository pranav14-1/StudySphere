import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { workspaces } from '../services/api';
import { wsService } from '../services/websocket';
import { LogOut, Layout, Edit2, Trash2, Check, X, Menu } from 'lucide-react';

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
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [wsToEdit, setWsToEdit] = useState(null);
  const [wsToDelete, setWsToDelete] = useState(null);
  const [newWsTitle, setNewWsTitle] = useState('');
  const [newWsDesc, setNewWsDesc] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  
  // UI states
  const [editTitle, setEditTitle] = useState('');
  const [hoveredWsId, setHoveredWsId] = useState(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(window.innerWidth > 768);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth <= 768;
      setIsMobile(mobile);
      if (!mobile) setIsSidebarOpen(true);
      else setIsSidebarOpen(false);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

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
    setWsToEdit(ws);
    setEditTitle(ws.title);
    setShowEditModal(true);
  };

  const handleUpdateWorkspace = async (e) => {
    e.preventDefault();
    if (!editTitle.trim() || !wsToEdit) return;
    try {
      await workspaces.update(wsToEdit.id, editTitle);
      setAllWorkspaces(allWorkspaces.map(w => w.id === wsToEdit.id ? { ...w, title: editTitle } : w));
      if (workspace && workspace.id === wsToEdit.id) {
        setWorkspace({ ...workspace, title: editTitle });
      }
      setShowEditModal(false);
      setWsToEdit(null);
    } catch (err) {
      alert("Failed to update workspace");
    }
  };

  const handleDelete = (e, ws) => {
    e.stopPropagation();
    setWsToDelete(ws);
    setShowDeleteModal(true);
  };

  const confirmDelete = async () => {
    if (!wsToDelete) return;
    try {
      const id = wsToDelete.id;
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
      setShowDeleteModal(false);
      setWsToDelete(null);
    } catch (err) {
      alert("Failed to delete workspace: " + (err.response?.data?.detail || err.message));
    }
  };

  if (loading) {
    return <div className="app-container" style={{ justifyContent: 'center', alignItems: 'center' }}>Loading StudySphere...</div>;
  }

  return (
    <div style={{ display: 'flex', height: '100vh', width: '100%', overflow: 'hidden', backgroundColor: '#0a0a0a', position: 'relative' }}>
      {/* Mobile Overlay */}
      {isMobile && isSidebarOpen && (
        <div 
          onClick={() => setIsSidebarOpen(false)}
          style={{ 
            position: 'absolute', 
            top: 0, left: 0, right: 0, bottom: 0, 
            backgroundColor: 'rgba(0,0,0,0.6)', 
            zIndex: 90,
            backdropFilter: 'blur(4px)'
          }} 
        />
      )}

      {/* Sidebar */}
      <div style={{ 
        width: isMobile ? 'min(280px, 80vw)' : '280px', 
        backgroundColor: '#171717', 
        borderRight: '1px solid rgba(255,255,255,0.05)',
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        flexShrink: 0,
        color: '#ececec',
        position: isMobile ? 'absolute' : 'relative',
        left: isSidebarOpen ? 0 : (isMobile ? '-100%' : '-280px'),
        zIndex: 100,
        transition: 'left 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
        boxShadow: isMobile && isSidebarOpen ? '20px 0 50px rgba(0,0,0,0.5)' : 'none'
      }}>
        
        {/* Sidebar Header */}
        <div style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <div style={{ 
                width: '32px', height: '32px', borderRadius: '8px', 
                background: 'var(--gradient-primary)', display: 'flex', 
                alignItems: 'center', justifyContent: 'center', color: 'white' 
              }}>
                <Layout size={18} />
              </div>
              <h2 style={{ fontSize: '1.25rem', margin: 0, fontWeight: '700', letterSpacing: '-0.02em' }}>StudySphere</h2>
            </div>
            {isMobile && (
              <button 
                onClick={() => setIsSidebarOpen(false)}
                style={{ backgroundColor: 'transparent', border: 'none', color: '#666', cursor: 'pointer' }}
              >
                <X size={20} />
              </button>
            )}
          </div>
          
          <button 
            onClick={() => setShowCreateModal(true)} 
            style={{ 
              background: 'linear-gradient(to right, #6366f1, #a855f7)', 
              border: 'none', 
              padding: '0.85rem', 
              borderRadius: '1rem', 
              color: 'white', 
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: '600',
              fontSize: '0.95rem',
              gap: '0.5rem',
              boxShadow: '0 4px 15px rgba(99, 102, 241, 0.3)',
              transition: 'transform 0.2s'
            }}
            onMouseOver={(e) => e.target.style.transform = 'scale(1.02)'}
            onMouseOut={(e) => e.target.style.transform = 'scale(1)'}
          >
            <span style={{ fontSize: '1.2rem', lineHeight: 1 }}>+</span> New Workspace
          </button>

          <button 
            onClick={() => setShowJoinModal(true)} 
            style={{ 
              backgroundColor: '#262626', 
              border: '1px solid rgba(255,255,255,0.05)', 
              padding: '0.75rem', 
              borderRadius: '1rem', 
              color: '#a3a3a3', 
              cursor: 'pointer',
              fontSize: '0.9rem',
              transition: 'background-color 0.2s'
            }}
            onMouseOver={(e) => e.target.style.backgroundColor = '#333'}
            onMouseOut={(e) => e.target.style.backgroundColor = '#262626'}
          >
            Join with Code
          </button>
        </div>

        {/* Workspace Selection / List */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '0 1rem' }}>
          {allWorkspaces.length > 0 && (
            <div style={{ marginBottom: '2rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                {allWorkspaces.map(ws => (
                  <div 
                    key={ws.id} 
                    onClick={() => switchWorkspace(ws)}
                    style={{ 
                      padding: '0.75rem 1rem', 
                      borderRadius: '1rem', 
                      cursor: 'pointer',
                      backgroundColor: workspace?.id === ws.id ? '#262626' : 'transparent',
                      color: workspace?.id === ws.id ? 'white' : '#888',
                      fontSize: '0.95rem',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      border: workspace?.id === ws.id ? '1px solid rgba(255,255,255,0.05)' : '1px solid transparent',
                      transition: 'all 0.2s'
                    }}
                    onMouseEnter={() => setHoveredWsId(ws.id)}
                    onMouseLeave={() => setHoveredWsId(null)}
                  >
                    <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>
                      {ws.title}
                    </div>
                    {hoveredWsId === ws.id && (
                      <div style={{ display: 'flex', gap: '0.5rem', flexShrink: 0 }}>
                        <Edit2 size={14} onClick={(e) => startEditing(e, ws)} />
                        <Trash2 size={14} onClick={(e) => handleDelete(e, ws)} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          
          {workspace && (
            <div style={{ marginTop: '1rem' }}>
              <div style={{ fontSize: '0.7rem', color: '#666', marginBottom: '1rem', fontWeight: '700', paddingLeft: '0.5rem', letterSpacing: '0.1em' }}>
                DOCUMENTS
              </div>
              <FileUploadPanel workspaceId={workspace.id} />
            </div>
          )}
        </div>

        {/* Sidebar Footer */}
        <div style={{ padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          {workspace && (
            <button 
              onClick={handleGenerateInvite} 
              style={{ 
                backgroundColor: '#262626', 
                border: 'none', 
                color: '#a3a3a3', 
                padding: '0.85rem', 
                borderRadius: '1rem',
                cursor: 'pointer',
                fontSize: '0.9rem',
                fontWeight: '500',
                transition: 'background-color 0.2s'
              }}
              onMouseOver={(e) => e.target.style.backgroundColor = '#333'}
              onMouseOut={(e) => e.target.style.backgroundColor = '#262626'}
            >
              Share Invite Code
            </button>
          )}
          
          <div style={{ 
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'space-between', 
            padding: '0.75rem 1rem',
            backgroundColor: 'rgba(255,255,255,0.02)',
            borderRadius: '1rem',
            border: '1px solid rgba(255,255,255,0.05)'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
              <div style={{ width: '24px', height: '24px', borderRadius: '50%', background: '#333', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.7rem' }}>
                {username.charAt(0).toUpperCase()}
              </div>
              <span style={{ fontSize: '0.9rem', fontWeight: '600' }}>{username}</span>
            </div>
            <button 
              onClick={handleLogout} 
              style={{ backgroundColor: 'transparent', border: 'none', color: '#666', cursor: 'pointer' }}
              title="Log out"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* Main Chat Area */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', height: '100%', position: 'relative', width: '100%' }}>
        {/* Mobile Header */}
        {isMobile && (
          <div style={{ 
            height: '64px', 
            display: 'flex', 
            alignItems: 'center', 
            padding: '0 1.25rem', 
            borderBottom: '1px solid rgba(255,255,255,0.05)',
            backgroundColor: 'rgba(10,10,10,0.8)',
            backdropFilter: 'blur(12px)',
            gap: '1rem'
          }}>
            <button 
              onClick={() => setIsSidebarOpen(true)}
              style={{ 
                backgroundColor: 'rgba(255,255,255,0.03)', 
                border: '1px solid rgba(255,255,255,0.05)', 
                color: 'white', 
                cursor: 'pointer', 
                display: 'flex', 
                alignItems: 'center',
                justifyContent: 'center',
                width: '40px',
                height: '40px',
                borderRadius: '10px'
              }}
            >
              <Menu size={20} />
            </button>
            <div style={{ fontWeight: '700', fontSize: '1.1rem', letterSpacing: '-0.02em', color: 'white' }}>
              {workspace?.title || 'StudySphere'}
            </div>
          </div>
        )}
        {workspace ? <ChatPanel workspaceId={workspace.id} username={username} /> : <div style={{ margin: 'auto', color: '#a3a3a3' }}>Select a workspace to start</div>}
      </div>

      {/* Premium Modals */}
      {showCreateModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(12px)' }}>
          <div style={{ 
            background: 'rgba(255, 255, 255, 0.02)', 
            backdropFilter: 'blur(24px)',
            width: '100%', 
            maxWidth: '440px', 
            borderRadius: '2.5rem', 
            padding: '3rem 2.5rem',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.8)',
            border: '1px solid rgba(255,255,255,0.05)'
          }}>
            <h2 style={{ fontSize: '1.75rem', fontWeight: '800', marginBottom: '1.5rem', color: 'white', letterSpacing: '-0.03em' }}>New Workspace</h2>
            <form onSubmit={handleCreateWorkspace} style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <label style={{ fontSize: '0.7rem', color: '#666', fontWeight: '700', letterSpacing: '0.1em' }}>WORKSPACE NAME</label>
                <input 
                  autoFocus
                  style={{ 
                    padding: '1.1rem', 
                    backgroundColor: 'rgba(0,0,0,0.3)', 
                    border: '1px solid rgba(255,255,255,0.05)', 
                    color: 'white',
                    borderRadius: '1.25rem',
                    fontSize: '1rem',
                    outline: 'none'
                  }} 
                  placeholder="e.g. Quantum Physics" 
                  value={newWsTitle} 
                  onChange={e => setNewWsTitle(e.target.value)} 
                  required 
                />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <label style={{ fontSize: '0.7rem', color: '#666', fontWeight: '700', letterSpacing: '0.1em' }}>DESCRIPTION (OPTIONAL)</label>
                <input 
                  style={{ 
                    padding: '1.1rem', 
                    backgroundColor: 'rgba(0,0,0,0.3)', 
                    border: '1px solid rgba(255,255,255,0.05)', 
                    color: 'white',
                    borderRadius: '1.25rem',
                    fontSize: '1rem',
                    outline: 'none'
                  }} 
                  placeholder="What's the focus?" 
                  value={newWsDesc} 
                  onChange={e => setNewWsDesc(e.target.value)} 
                />
              </div>
              <div style={{ display: 'flex', gap: '1rem', marginTop: '0.5rem' }}>
                <button type="button" onClick={() => setShowCreateModal(false)} style={{ flex: 1, padding: '1rem', backgroundColor: 'transparent', border: '1px solid rgba(255,255,255,0.05)', color: '#666', borderRadius: '1.25rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: '600' }}>Cancel</button>
                <button type="submit" style={{ flex: 1, padding: '1rem', background: 'linear-gradient(to right, #6366f1, #a855f7)', border: 'none', color: 'white', borderRadius: '1.25rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: '700', boxShadow: '0 8px 24px rgba(99, 102, 241, 0.3)' }}>Create</button>
              </div>
            </form>
          </div>
        </div>
      )}
      
      {showJoinModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(12px)' }}>
          <div style={{ 
            background: 'rgba(255, 255, 255, 0.02)', 
            backdropFilter: 'blur(24px)',
            width: '100%', 
            maxWidth: '440px', 
            borderRadius: '2.5rem', 
            padding: '3rem 2.5rem',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.8)',
            border: '1px solid rgba(255,255,255,0.05)'
          }}>
            <h2 style={{ fontSize: '1.75rem', fontWeight: '800', marginBottom: '1.5rem', color: 'white', letterSpacing: '-0.03em' }}>Join Workspace</h2>
            <form onSubmit={handleJoinWorkspace} style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <label style={{ fontSize: '0.7rem', color: '#666', fontWeight: '700', letterSpacing: '0.1em' }}>INVITE CODE</label>
                <input 
                  autoFocus
                  style={{ 
                    padding: '1.1rem', 
                    backgroundColor: 'rgba(0,0,0,0.3)', 
                    border: '1px solid rgba(255,255,255,0.05)', 
                    color: 'white',
                    borderRadius: '1.25rem',
                    fontSize: '1.25rem',
                    outline: 'none',
                    textAlign: 'center',
                    letterSpacing: '0.25em',
                    fontWeight: '700'
                  }} 
                  placeholder="ABC-123" 
                  value={inviteCode} 
                  onChange={e => setInviteCode(e.target.value)} 
                  required 
                />
              </div>
              <div style={{ display: 'flex', gap: '1rem', marginTop: '0.5rem' }}>
                <button type="button" onClick={() => setShowJoinModal(false)} style={{ flex: 1, padding: '1rem', backgroundColor: 'transparent', border: '1px solid rgba(255,255,255,0.05)', color: '#666', borderRadius: '1.25rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: '600' }}>Cancel</button>
                <button type="submit" style={{ flex: 1, padding: '1rem', background: 'linear-gradient(to right, #6366f1, #a855f7)', border: 'none', color: 'white', borderRadius: '1.25rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: '700', boxShadow: '0 8px 24px rgba(99, 102, 241, 0.3)' }}>Join Now</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showEditModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(12px)' }}>
          <div style={{ 
            background: 'rgba(255, 255, 255, 0.02)', 
            backdropFilter: 'blur(24px)',
            width: '100%', 
            maxWidth: '440px', 
            borderRadius: '2.5rem', 
            padding: '3rem 2.5rem',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.8)',
            border: '1px solid rgba(255,255,255,0.05)'
          }}>
            <h2 style={{ fontSize: '1.75rem', fontWeight: '800', marginBottom: '1.5rem', color: 'white', letterSpacing: '-0.03em' }}>Edit Workspace</h2>
            <form onSubmit={handleUpdateWorkspace} style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <label style={{ fontSize: '0.7rem', color: '#666', fontWeight: '700', letterSpacing: '0.1em' }}>NEW NAME</label>
                <input 
                  autoFocus
                  style={{ 
                    padding: '1.1rem', 
                    backgroundColor: 'rgba(0,0,0,0.3)', 
                    border: '1px solid rgba(255,255,255,0.05)', 
                    color: 'white',
                    borderRadius: '1.25rem',
                    fontSize: '1rem',
                    outline: 'none'
                  }} 
                  placeholder="Workspace Title" 
                  value={editTitle} 
                  onChange={e => setEditTitle(e.target.value)} 
                  required 
                />
              </div>
              <div style={{ display: 'flex', gap: '1rem', marginTop: '0.5rem' }}>
                <button type="button" onClick={() => { setShowEditModal(false); setWsToEdit(null); }} style={{ flex: 1, padding: '1rem', backgroundColor: 'transparent', border: '1px solid rgba(255,255,255,0.05)', color: '#666', borderRadius: '1.25rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: '600' }}>Cancel</button>
                <button type="submit" style={{ flex: 1, padding: '1rem', background: 'linear-gradient(to right, #6366f1, #a855f7)', border: 'none', color: 'white', borderRadius: '1.25rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: '700', boxShadow: '0 8px 24px rgba(99, 102, 241, 0.3)' }}>Update</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showDeleteModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(12px)' }}>
          <div style={{ 
            background: 'rgba(255, 255, 255, 0.02)', 
            backdropFilter: 'blur(24px)',
            width: '100%', 
            maxWidth: '420px', 
            borderRadius: '2.5rem', 
            padding: '3.5rem 2.5rem',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.8)',
            border: '1px solid rgba(255,255,255,0.05)',
            textAlign: 'center'
          }}>
            <div style={{ 
              width: '72px', height: '72px', borderRadius: '1.5rem', 
              background: 'rgba(239, 68, 68, 0.05)', display: 'flex', 
              alignItems: 'center', justifyContent: 'center', margin: '0 auto 2rem',
              color: '#ef4444'
            }}>
              <Trash2 size={32} />
            </div>
            <h2 style={{ fontSize: '1.5rem', fontWeight: '700', marginBottom: '1rem', color: 'white', letterSpacing: '-0.02em' }}>Delete Workspace?</h2>
            <p style={{ color: '#a3a3a3', marginBottom: '2rem', fontSize: '0.95rem', lineHeight: '1.5' }}>
              Are you sure you want to delete <strong style={{ color: 'white' }}>{wsToDelete?.title}</strong>? <br/>
              This action cannot be undone and all study context will be lost.
            </p>
            <div style={{ display: 'flex', gap: '1rem' }}>
              <button onClick={() => setShowDeleteModal(false)} style={{ flex: 1, padding: '1rem', backgroundColor: 'transparent', border: '1px solid rgba(255,255,255,0.1)', color: 'white', borderRadius: '1rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: '600' }}>Cancel</button>
              <button onClick={confirmDelete} style={{ flex: 1, padding: '1rem', backgroundColor: '#ef4444', border: 'none', color: 'white', borderRadius: '1rem', cursor: 'pointer', fontSize: '0.95rem', fontWeight: '600', boxShadow: '0 4px 12px rgba(239, 68, 68, 0.3)' }}>Delete</button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

export default Dashboard;
