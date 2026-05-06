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
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', position: 'relative' }}>
      
      {/* Header with Connection Status */}
      <div style={{ 
        padding: '1rem 1.5rem', 
        borderBottom: '1px solid rgba(255,255,255,0.05)', 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'space-between',
        backgroundColor: 'rgba(255,255,255,0.02)'
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <div style={{ 
            width: '32px', height: '32px', borderRadius: '8px', 
            background: 'var(--gradient-primary)', display: 'flex', 
            alignItems: 'center', justifyContent: 'center', color: 'white' 
          }}>
            <Bot size={18} />
          </div>
          <div>
            <div style={{ fontSize: '0.9rem', fontWeight: '600' }}>StudySphere AI</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
              <div style={{ 
                width: '6px', height: '6px', borderRadius: '50%', 
                background: isConnected ? '#10b981' : '#ef4444',
                boxShadow: isConnected ? '0 0 6px #10b981' : 'none'
              }} />
              <span style={{ fontSize: '0.7rem', color: 'var(--text-secondary)' }}>
                {isConnected ? 'Agent Online' : 'Connecting...'}
              </span>
            </div>
          </div>
        </div>
      </div>
      
      {/* Message History */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '1.5rem', paddingBottom: '100px', display: 'flex', flexDirection: 'column' }}>
        <div style={{ maxWidth: '800px', width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '2rem' }}>
          {messages.length === 0 ? (
            <div style={{ margin: 'auto', textAlign: 'center', color: '#ececec', marginTop: '15vh', maxWidth: '600px' }}>
              <div style={{ 
                width: '50px', height: '50px', borderRadius: '50%', 
                backgroundColor: 'white', display: 'flex', alignItems: 'center', 
                justifyContent: 'center', margin: '0 auto 1.5rem',
                boxShadow: '0 0 20px rgba(255,255,255,0.1)'
              }}>
                <Layout size={30} color="#000" />
              </div>
              <h1 style={{ fontSize: '1.5rem', fontWeight: '600', marginBottom: '2rem' }}>How can I help you study today?</h1>
              
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                {[
                  "Summarize my latest PDF",
                  "Explain the key concepts",
                  "Generate 5 quiz questions",
                  "Find citations for my essay"
                ].map((text, i) => (
                  <button 
                    key={i}
                    onClick={() => { setInputValue(text); }}
                    style={{ 
                      background: 'transparent', 
                      border: '1px solid rgba(255,255,255,0.1)', 
                      borderRadius: '0.75rem', 
                      padding: '1rem', 
                      color: '#a3a3a3', 
                      textAlign: 'left',
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                    onMouseOver={(e) => { e.target.style.backgroundColor = 'rgba(255,255,255,0.05)'; e.target.style.borderColor = 'rgba(255,255,255,0.2)'; }}
                    onMouseOut={(e) => { e.target.style.backgroundColor = 'transparent'; e.target.style.borderColor = 'rgba(255,255,255,0.1)'; }}
                  >
                    {text}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg, idx) => (
              <div key={idx} style={{ 
                display: 'flex', 
                flexDirection: msg.isAI || msg.sender === 'System' ? 'row' : 'row-reverse',
                gap: '1rem',
                alignItems: 'flex-start'
              }}>
                {/* Avatar */}
                <div style={{ 
                  width: '24px', height: '24px', borderRadius: msg.isAI ? '50%' : '50%', 
                  backgroundColor: msg.isAI ? '#19c37d' : 'var(--border-color)', // ChatGPT Green for AI
                  display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  marginTop: '0.25rem'
                }}>
                  {msg.isAI ? <Bot size={14} color="white" /> : <User size={14} color="var(--text-secondary)" />}
                </div>
                
                {/* Message Content */}
                <div style={{ 
                  backgroundColor: msg.isAI ? 'transparent' : 'var(--surface-color)',
                  color: 'var(--text-primary)',
                  padding: msg.isAI ? '0.2rem 0' : '0.85rem 1.25rem',
                  borderRadius: msg.isAI ? '0' : '1.5rem',
                  borderBottomRightRadius: msg.isAI ? '0' : '0.25rem',
                  maxWidth: '85%',
                  boxShadow: msg.isAI ? 'none' : 'var(--shadow-sm)'
                }}>
                  <div style={{ fontSize: '0.8rem', marginBottom: '0.5rem', opacity: 0.6, fontWeight: '600' }}>
                    {msg.sender === 'StudySphere AI' ? 'StudySphere' : msg.sender}
                  </div>
                  <div style={{ whiteSpace: msg.isAI ? 'normal' : 'pre-wrap', lineHeight: '1.7', fontSize: '0.95rem', color: msg.isError ? 'var(--danger-color)' : 'inherit' }}>
                    {msg.isAI ? (
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          code({node, inline, className, children, ...props}) {
                            const match = /language-(\w+)/.exec(className || '');
                            const content = String(children);
                            
                            // Check if this is our custom citation marker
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
                                customStyle={{ borderRadius: '8px', margin: '1rem 0' }}
                                {...props}
                              >
                                {String(children).replace(/\n$/, '')}
                              </SyntaxHighlighter>
                            ) : (
                              <code className={className} style={{ backgroundColor: 'rgba(255,255,255,0.1)', padding: '0.2rem 0.4rem', borderRadius: '4px', fontFamily: 'monospace' }} {...props}>
                                {children}
                              </code>
                            )
                          },
                          table: ({node, ...props}) => <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%', marginBottom: '1rem' }} {...props} /></div>,
                          th: ({node, ...props}) => <th style={{ border: '1px solid rgba(255,255,255,0.2)', padding: '0.5rem', backgroundColor: 'rgba(255,255,255,0.05)', textAlign: 'left' }} {...props} />,
                          td: ({node, ...props}) => <td style={{ border: '1px solid rgba(255,255,255,0.2)', padding: '0.5rem' }} {...props} />,
                          p: ({node, ...props}) => <p style={{ marginBottom: '1rem' }} {...props} />,
                          ul: ({node, ...props}) => <ul style={{ marginBottom: '1rem', paddingLeft: '1.5rem' }} {...props} />,
                          ol: ({node, ...props}) => <ol style={{ marginBottom: '1rem', paddingLeft: '1.5rem' }} {...props} />,
                          li: ({node, ...props}) => <li style={{ marginBottom: '0.25rem' }} {...props} />,
                        }}
                      >
                        {preprocessText(msg.text)}
                      </ReactMarkdown>
                    ) : msg.text}
                  </div>
                </div>
              </div>
            ))
          )}
          
          {/* Typing Indicator */}
          {isTyping && (
            <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start' }}>
              <div style={{ width: '32px', height: '32px', borderRadius: '4px', backgroundColor: 'var(--primary-brand)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <Bot size={20} color="white" />
              </div>
              <div style={{ padding: '0.2rem 0', color: 'var(--text-secondary)' }}>
                <Loader size={16} className="spin" style={{ display: 'inline-block', marginRight: '0.5rem', verticalAlign: 'middle' }} />
                <span style={{ fontSize: '0.95rem' }}>{thinkingStep}</span>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Input Area (Floating ChatGPT Style) */}
      <div style={{ 
        position: 'absolute', 
        bottom: 0, 
        left: 0, 
        right: 0, 
        padding: '1.5rem',
        background: 'linear-gradient(180deg, transparent, #212121 40%)',
        display: 'flex',
        justifyContent: 'center'
      }}>
        <form onSubmit={handleSend} style={{ 
          display: 'flex', 
          maxWidth: '800px', 
          width: '100%', 
          position: 'relative',
          backgroundColor: '#2f2f2f',
          borderRadius: '1.5rem',
          boxShadow: '0 0 15px rgba(0,0,0,0.2)',
          border: '1px solid rgba(255,255,255,0.1)'
        }}>
          <input
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Ask a question about your uploaded documents..."
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              padding: '1rem 1.5rem',
              paddingRight: '3.5rem',
              color: 'var(--text-primary)',
              fontSize: '1rem',
              outline: 'none'
            }}
            disabled={isTyping}
          />
          <button 
            type="submit" 
            disabled={isTyping || !inputValue.trim()} 
            style={{ 
              position: 'absolute',
              right: '0.5rem',
              top: '50%',
              transform: 'translateY(-50%)',
              backgroundColor: inputValue.trim() ? 'var(--primary-brand)' : 'var(--border-color)',
              color: 'white',
              border: 'none',
              borderRadius: '50%',
              width: '36px',
              height: '36px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: inputValue.trim() ? 'pointer' : 'default',
              transition: 'all 0.2s'
            }}
          >
            <Send size={16} />
          </button>
        </form>
      </div>
    </div>
  );
};

export default ChatPanel;
