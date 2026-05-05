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
      backgroundColor: '#212121', // ChatGPT Dark
      color: '#ececec'
    }}>
      <div style={{ width: '100%', maxWidth: '320px', textAlign: 'center' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '2rem' }}>
          <div style={{ 
            backgroundColor: 'white', 
            width: '48px', height: '48px', 
            borderRadius: '50%', 
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 0 20px rgba(255,255,255,0.1)'
          }}>
            <BookOpen color="black" size={24} />
          </div>
        </div>
        
        <h1 style={{ fontSize: '1.75rem', fontWeight: '700', marginBottom: '1.5rem', letterSpacing: '-0.02em' }}>Welcome back</h1>
        
        {error && (
          <div style={{ color: 'var(--danger-color)', marginBottom: '1rem', fontSize: '0.85rem' }}>
            {error}
          </div>
        )}

        <form onSubmit={handleLogin} style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
          <input 
            type="text" 
            className="input-field" 
            placeholder="Username" 
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            style={{ 
              padding: '0.85rem 1rem', 
              backgroundColor: '#2f2f2f', 
              border: '1px solid rgba(255,255,255,0.1)', 
              color: 'white',
              borderRadius: '0.5rem',
              fontSize: '1rem'
            }}
            required 
          />
          <input 
            type="password" 
            className="input-field" 
            placeholder="Password" 
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={{ 
              padding: '0.85rem 1rem', 
              backgroundColor: '#2f2f2f', 
              border: '1px solid rgba(255,255,255,0.1)', 
              color: 'white',
              borderRadius: '0.5rem',
              fontSize: '1rem'
            }}
            required 
          />
          
          <button 
            type="submit" 
            disabled={loading} 
            style={{ 
              marginTop: '0.5rem',
              padding: '0.85rem',
              backgroundColor: '#10a37f', // ChatGPT Green
              color: 'white',
              border: 'none',
              borderRadius: '0.5rem',
              fontWeight: '600',
              fontSize: '1rem',
              cursor: loading ? 'default' : 'pointer',
              transition: 'background-color 0.2s'
            }}
            onMouseOver={(e) => { if(!loading) e.target.style.backgroundColor = '#1a7f64'; }}
            onMouseOut={(e) => { if(!loading) e.target.style.backgroundColor = '#10a37f'; }}
          >
            {loading ? 'Processing...' : 'Continue'}
          </button>
        </form>
        
        <p style={{ marginTop: '2rem', fontSize: '0.85rem', color: '#a3a3a3' }}>
          New to StudySphere? Use any username to get started.
        </p>
      </div>
    </div>
  );
};

export default Login;
