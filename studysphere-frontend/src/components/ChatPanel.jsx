import React, { useState, useEffect, useRef } from 'react';
import { Send, Bot, User, Loader, Layout } from 'lucide-react';
import { workspaces } from '../services/api';
import { wsService } from '../services/websocket';
import CitationCard from './CitationCard';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';

const ChatPanel = ({ workspaceId, username }) => {
  const [messages, setMessages] = useState([]);
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [thinkingStep, setThinkingStep] = useState('Analyzing...');
  const [isConnected, setIsConnected] = useState(false);
  const messagesEndRef = useRef(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isTyping]);

  useEffect(() => {
    // Fetch chat history on load
    workspaces.getChatHistory(workspaceId)
      .then(res => {
        const history = res.data.map(msg => ({
          text: msg.message,
          sender: msg.sender_name,
          isAI: msg.role === 'ai'
        }));
        setMessages(history);
      })
      .catch(err => console.error("Failed to load chat history", err));
  }, [workspaceId]);

  useEffect(() => {
    const handleNewMessage = (data) => {
      setMessages(prev => {
        // Prevent duplicate messages if we already optimistically added it
        const isDuplicate = prev.length > 0 && 
                            prev[prev.length - 1].text === data.message && 
                            prev[prev.length - 1].sender === data.sender;
        if (isDuplicate) return prev;
        
        return [...prev, { text: data.message, sender: data.sender, isAI: data.sender === 'StudySphere AI' }];
      });
      
      // Only turn off the typing indicator if the AI responds (or a system error)
      if (data.sender === 'StudySphere AI' || data.sender === 'System') {
        setIsTyping(false);
        setThinkingStep('Analyzing...');
      }
    };

    const handleAgentThinking = (data) => {
      setIsTyping(true);
      setThinkingStep(data.step);
    };

    const updateStatus = () => {
      setIsConnected(wsService.ws?.readyState === WebSocket.OPEN);
    };

    wsService.on('new_message', handleNewMessage);
    wsService.on('agent_thinking', handleAgentThinking);
    
    // Check status periodically
    const interval = setInterval(updateStatus, 2000);
    updateStatus();

    return () => {
      wsService.off('new_message', handleNewMessage);
      wsService.off('agent_thinking', handleAgentThinking);
      clearInterval(interval);
    };
  }, []);

  const handleSend = async (e) => {
    e.preventDefault();
    if (!inputValue.trim()) return;

    const messageText = inputValue;
    setInputValue('');
    setIsTyping(true);
    setThinkingStep('Consulting agent...');
    
    // Optimistic UI update
    setMessages(prev => [...prev, { text: messageText, sender: username, isAI: false }]);

    try {
      // Call the FastAPI LangGraph Endpoint
      await workspaces.chat(workspaceId, messageText);
      // Ensure typing is off even if WS was missed (backup)
      setIsTyping(false);
    } catch (err) {
      console.error("Chat error", err);
      setIsTyping(false);
      setThinkingStep('Analyzing...');
      setMessages(prev => [...prev, { 
        text: "Error: Could not connect to AI Agent. " + (err.response?.data?.detail || "Rate limit exceeded or server down."), 
        sender: "System", 
        isAI: true,
        isError: true
      }]);
    }
  };

  // Pre-process text to convert our custom citations into a stable format for ReactMarkdown
  const preprocessText = (text) => {
    if (!text) return "";
    // Match both [Source: X, Page Y] and [[CIT:X|Y]] formats
    return text.replace(/\[Source:\s*([^,]+),\s*([^\]]+)\]|\[\[CIT:(.*?)\|(.*?)\]\]/g, (match, s1, p1, s2, p2) => {
      const source = (s1 || s2 || "").trim();
      const page = (p1 || p2 || "").trim();
      return `\`CIT:${source}|${page}\``;
    });
  };

  return (
    <div style={{ 
      display: 'flex', 
      flexDirection: 'column', 
      height: '100%', 
      position: 'relative',
      backgroundColor: '#0a0a0a', // Deep Black
      color: '#ececec'
    }}>
      
      {/* Message History */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '2rem', paddingBottom: '120px', display: 'flex', flexDirection: 'column' }}>
        <div style={{ maxWidth: '850px', width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '2.5rem' }}>
          {messages.length === 0 ? (
            <div style={{ margin: 'auto', textAlign: 'center', color: '#888', marginTop: '20vh' }}>
              <div style={{ 
                width: '64px', height: '64px', borderRadius: '1.25rem', 
                background: 'var(--gradient-primary)', display: 'flex', alignItems: 'center', 
                justifyContent: 'center', margin: '0 auto 2rem',
                boxShadow: '0 8px 32px rgba(99, 102, 241, 0.2)'
              }}>
                <Bot size={32} color="white" />
              </div>
              <h1 style={{ fontSize: '1.75rem', fontWeight: '700', marginBottom: '1rem', color: 'white' }}>How can I assist your studies?</h1>
              <p style={{ fontSize: '1rem', opacity: 0.7 }}>Ask anything about your uploaded materials or the web.</p>
            </div>
          ) : (
            messages.map((msg, idx) => (
              <div key={idx} style={{ 
                display: 'flex', 
                flexDirection: 'column',
                alignItems: msg.isAI || msg.sender === 'System' ? 'flex-start' : 'flex-end',
                gap: '0.5rem'
              }}>
                {/* Message Content */}
                <div style={{ 
                  backgroundColor: msg.isAI ? 'transparent' : 'rgba(30, 31, 46, 1)', // Dark Blue/Purple for User
                  color: '#e5e7eb',
                  padding: msg.isAI ? '0' : '1rem 1.5rem',
                  borderRadius: msg.isAI ? '0' : '1.5rem',
                  maxWidth: '85%',
                  lineHeight: '1.7',
                  fontSize: '1rem',
                  position: 'relative'
                }}>
                  {msg.isAI ? (
                    <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
                      <div style={{ marginTop: '0.25rem', opacity: 0.5 }}>
                        <Bot size={20} />
                      </div>
                      <div style={{ flex: 1 }}>
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            code({node, inline, className, children, ...props}) {
                              const match = /language-(\w+)/.exec(className || '');
                              const content = String(children);
                              if (inline && content.startsWith('CIT:')) {
                                const citData = content.replace('CIT:', '');
                                const [source, page] = citData.split('|');
                                return <CitationCard source={source} page={page} />;
                              }
                              return !inline && match ? (
                                <SyntaxHighlighter
                                  style={vscDarkPlus}
                                  language={match[1]}
                                  PreTag="div"
                                  customStyle={{ borderRadius: '1rem', margin: '1.5rem 0', background: '#000', border: '1px solid rgba(255,255,255,0.05)' }}
                                  {...props}
                                >
                                  {String(children).replace(/\n$/, '')}
                                </SyntaxHighlighter>
                              ) : (
                                <code className={className} style={{ backgroundColor: 'rgba(255,255,255,0.05)', padding: '0.2rem 0.4rem', borderRadius: '4.5rem', fontFamily: 'monospace', fontSize: '0.9em' }} {...props}>
                                  {children}
                                </code>
                              )
                            },
                            h1: ({node, ...props}) => <h1 style={{ fontSize: '1.5rem', fontWeight: '700', margin: '2rem 0 1rem' }} {...props} />,
                            h2: ({node, ...props}) => <h2 style={{ fontSize: '1.25rem', fontWeight: '700', margin: '1.75rem 0 0.75rem' }} {...props} />,
                            h3: ({node, ...props}) => <h3 style={{ fontSize: '1.1rem', fontWeight: '700', margin: '1.5rem 0 0.5rem' }} {...props} />,
                            strong: ({node, ...props}) => <strong style={{ color: 'white', fontWeight: '600' }} {...props} />,
                            p: ({node, ...props}) => <p style={{ marginBottom: '1.25rem', color: '#d1d5db' }} {...props} />,
                            ul: ({node, ...props}) => <ul style={{ marginBottom: '1.5rem', paddingLeft: '1.5rem', listStyleType: 'disc' }} {...props} />,
                            li: ({node, ...props}) => <li style={{ marginBottom: '0.75rem', color: '#d1d5db' }} {...props} />,
                          }}
                        >
                          {preprocessText(msg.text)}
                        </ReactMarkdown>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                      <span style={{ fontSize: '0.95rem' }}>{msg.text}</span>
                      <div style={{ width: '20px', height: '20px', borderRadius: '50%', backgroundColor: 'rgba(255,255,255,0.1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <User size={12} color="#888" />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
          
          {/* Typing Indicator */}
          {isTyping && (
            <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', opacity: 0.6, marginTop: '1rem' }}>
              <div style={{ width: '24px', height: '24px', position: 'relative' }}>
                <Loader size={20} className="spin" style={{ color: '#6366f1' }} />
              </div>
              <span style={{ fontSize: '0.85rem', fontWeight: '500', letterSpacing: '0.02em' }}>{thinkingStep}...</span>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Input Area (Pill Shape) */}
      <div style={{ 
        position: 'absolute', 
        bottom: 0, 
        left: 0, 
        right: 0, 
        padding: '2rem',
        background: 'linear-gradient(to top, #0a0a0a 60%, transparent)',
        display: 'flex',
        justifyContent: 'center'
      }}>
        <form onSubmit={handleSend} style={{ 
          display: 'flex', 
          maxWidth: '850px', 
          width: '100%', 
          position: 'relative',
          backgroundColor: '#1a1a1a', // Dark Input
          borderRadius: '4rem',
          border: '1px solid rgba(255,255,255,0.08)',
          padding: '0.5rem',
          boxShadow: '0 10px 30px rgba(0,0,0,0.4)'
        }}>
          <input
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Ask anything about your study materials..."
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              padding: '0.75rem 1.5rem',
              color: 'white',
              fontSize: '1rem',
              outline: 'none'
            }}
            disabled={isTyping}
          />
          <button 
            type="submit" 
            disabled={isTyping || !inputValue.trim()} 
            style={{ 
              backgroundColor: inputValue.trim() ? '#2d2d2d' : 'transparent',
              color: inputValue.trim() ? 'white' : '#444',
              border: 'none',
              borderRadius: '50%',
              width: '40px',
              height: '40px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: inputValue.trim() ? 'pointer' : 'default',
              transition: 'all 0.2s',
              marginRight: '0.25rem'
            }}
          >
            <Send size={18} />
          </button>
        </form>
      </div>
    </div>
  );
};

export default ChatPanel;
