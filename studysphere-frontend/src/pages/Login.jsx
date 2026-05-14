import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { auth } from '../services/api';
import { BookOpen, Lock, User } from 'lucide-react';

const Login = () => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  React.useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleLogin = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      // 1. Try to login
      const response = await auth.login(username, password);
      localStorage.setItem('token', response.data.access_token);
      localStorage.setItem('username', username);
      navigate('/dashboard');
    } catch (err) {
      // 2. If login fails with 401, try to register the user automatically for ease of testing
      if (err.response && err.response.status === 401) {
        try {
          await auth.register(username, `${username}@test.com`, password);
          // Try logging in again after successful registration
          const loginResponse = await auth.login(username, password);
          localStorage.setItem('token', loginResponse.data.access_token);
          localStorage.setItem('username', username);
          navigate('/dashboard');
        } catch (regErr) {
          setError(regErr.response?.data?.detail || 'Failed to authenticate');
        }
      } else {
        setError(err.response?.data?.detail || 'Failed to connect to server');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="app-container" style={{ 
      justifyContent: 'center', 
      alignItems: 'center', 
      background: 'radial-gradient(circle at top, #111 0%, #000 100%)', // Deep Black
      color: '#ececec',
      minHeight: '100vh',
      padding: '2rem'
    }}>
      <div style={{ 
        width: '100%', 
        maxWidth: '420px', 
        textAlign: 'center',
        padding: isMobile ? '2.5rem 1.5rem' : '3.5rem 2.5rem',
        background: 'rgba(255, 255, 255, 0.02)',
        backdropFilter: 'blur(24px)',
        borderRadius: '2.5rem',
        border: '1px solid rgba(255, 255, 255, 0.05)',
        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.8)'
      }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '2rem' }}>
          <div style={{ 
            background: 'linear-gradient(to right, #6366f1, #a855f7)',
            width: '72px', height: '72px', 
            borderRadius: '1.5rem', 
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 8px 32px rgba(99, 102, 241, 0.3)',
            transform: 'rotate(-4deg)'
          }}>
            <BookOpen color="white" size={36} />
          </div>
        </div>
        
        <h1 style={{ 
          fontSize: '2.25rem', 
          fontWeight: '800', 
          marginBottom: '0.75rem', 
          letterSpacing: '-0.03em',
          color: 'white'
        }}>StudySphere</h1>
        <p style={{ color: '#666', marginBottom: '3rem', fontSize: '1rem', fontWeight: '500' }}>Your Agentic Teaching Assistant</p>
        
        {error && (
          <div style={{ 
            color: '#ef4444', 
            marginBottom: '1.5rem', 
            fontSize: '0.85rem',
            padding: '1rem',
            background: 'rgba(239, 68, 68, 0.05)',
            borderRadius: '1rem',
            border: '1px solid rgba(239, 68, 68, 0.1)'
          }}>
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          <div style={{ position: 'relative' }}>
            <User size={18} style={{ position: 'absolute', left: '1.25rem', top: '50%', transform: 'translateY(-50%)', color: '#444' }} />
            <input 
              type="text" 
              placeholder="Username" 
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              style={{ 
                width: '100%',
                padding: '1.1rem 1.1rem 1.1rem 3.5rem', 
                backgroundColor: 'rgba(0, 0, 0, 0.3)', 
                border: '1px solid rgba(255, 255, 255, 0.05)', 
                color: 'white',
                borderRadius: '1.25rem',
                fontSize: '1rem',
                outline: 'none',
                transition: 'all 0.2s'
              }}
              required 
            />
          </div>
          <div style={{ position: 'relative' }}>
            <Lock size={18} style={{ position: 'absolute', left: '1.25rem', top: '50%', transform: 'translateY(-50%)', color: '#444' }} />
            <input 
              type="password" 
              placeholder="Password" 
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{ 
                width: '100%',
                padding: '1.1rem 1.1rem 1.1rem 3.5rem', 
                backgroundColor: 'rgba(0, 0, 0, 0.3)', 
                border: '1px solid rgba(255, 255, 255, 0.05)', 
                color: 'white',
                borderRadius: '1.25rem',
                fontSize: '1rem',
                outline: 'none',
                transition: 'all 0.2s'
              }}
              required 
            />
          </div>
          
          <button 
            type="submit" 
            disabled={loading} 
            style={{ 
              marginTop: '1.5rem',
              padding: '1.1rem',
              background: 'linear-gradient(to right, #6366f1, #a855f7)',
              color: 'white',
              border: 'none',
              borderRadius: '1.25rem',
              fontWeight: '700',
              fontSize: '1rem',
              cursor: loading ? 'default' : 'pointer',
              transition: 'all 0.2s',
              boxShadow: '0 10px 30px rgba(99, 102, 241, 0.3)'
            }}
            onMouseOver={(e) => { if(!loading) e.target.style.transform = 'translateY(-2px)'; }}
            onMouseOut={(e) => { if(!loading) e.target.style.transform = 'translateY(0)'; }}
          >
            {loading ? 'Authenticating...' : 'Enter Workspace'}
          </button>
        </form>
        
        <div style={{ marginTop: '3.5rem', paddingTop: '2rem', borderTop: '1px solid rgba(255, 255, 255, 0.03)' }}>
          <p style={{ fontSize: '0.85rem', color: '#444', lineHeight: '1.6' }}>
            New to StudySphere? <br/>
            <span style={{ color: '#555' }}>Simply enter a username & password to create an account.</span>
          </p>
        </div>
      </div>
    </div>
  );
};

export default Login;
