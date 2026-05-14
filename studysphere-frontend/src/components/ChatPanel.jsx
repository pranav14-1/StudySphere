import React, { useState, useEffect, useRef } from 'react';
import { Send, Bot, User, Loader, Layout, Plus } from 'lucide-react';
import { workspaces } from '../services/api';
import { wsService } from '../services/websocket';
import CitationCard from './CitationCard';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';

const preprocessText = (text) => {
  if (!text) return "";
  let processed = text.replace(/\[Source:\s*Web Search\]/gi, '`CIT:Web|Search`');
  processed = processed.replace(/\[Source:\s*([^,\]]+)(?:,\s*([^\]]+))?\]|\[\[CIT:(.*?)\|(.*?)\]\]/g, (match, s1, p1, s2, p2) => {
    const source = (s1 || s2 || "").trim();
    const page = (p1 || p2 || "").trim();
    return `\`CIT:${source}|${page}\``;
  });
  return processed;
};

const TypewriterMarkdown = ({ text, isStreaming }) => {
  const [displayedText, setDisplayedText] = useState("");

  useEffect(() => {
    if (!isStreaming) {
      setDisplayedText(text);
      return;
    }

    let currentIndex = displayedText.length;
    if (currentIndex >= text.length) return;

    const interval = setInterval(() => {
      setDisplayedText(current => {
        if (current.length < text.length) {
          const diff = text.length - current.length;
          const step = Math.max(1, Math.floor(diff / 5)); 
          return text.slice(0, current.length + step);
        } else {
          clearInterval(interval);
          return current;
        }
      });
    }, 16);

    return () => clearInterval(interval);
  }, [text, isStreaming]);

  const rawText = isStreaming ? displayedText + " ▍" : text;

  return (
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
      {preprocessText(rawText)}
    </ReactMarkdown>
  );
};

const ChatPanel = ({ workspaceId, username }) => {
  const [messages, setMessages] = useState([]);
  const [inputValue, setInputValue] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [thinkingStep, setThinkingStep] = useState('Analyzing...');
  const [isConnected, setIsConnected] = useState(false);
  const [hasDocuments, setHasDocuments] = useState(false);
  const [showActions, setShowActions] = useState(false);
  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  const messagesEndRef = useRef(null);
  const thoughtTraceRef = useRef([]);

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

    // Fetch initial document count
    workspaces.getDocuments(workspaceId)
      .then(res => setHasDocuments(res.data.length > 0))
      .catch(err => console.error("Failed to load documents", err));
  }, [workspaceId]);

  useEffect(() => {
    const handleNewMessage = (data) => {
      setMessages(prev => {
        // Prevent duplicate messages if we already optimistically added it
        const isDuplicate = prev.length > 0 && 
                            prev[prev.length - 1].text === data.message && 
                            prev[prev.length - 1].sender === data.sender;
        if (isDuplicate) return prev;
        
        if (data.sender === 'StudySphere AI' && prev.length > 0) {
            const lastMsg = prev[prev.length - 1];
            if (lastMsg.isAI && lastMsg.isStreaming) {
                // Finalize the streaming message with the complete text
                const newMessages = [...prev];
                newMessages[newMessages.length - 1] = { text: data.message, sender: data.sender, isAI: true, isStreaming: false, thoughtTrace: lastMsg.thoughtTrace || [...thoughtTraceRef.current] };
                return newMessages;
            }
        }
        
        return [...prev, { text: data.message, sender: data.sender, isAI: data.sender === 'StudySphere AI', isStreaming: false, thoughtTrace: data.sender === 'StudySphere AI' ? [...thoughtTraceRef.current] : [] }];
      });
      
      // Only turn off the typing indicator if the AI responds (or a system error)
      if (data.sender === 'StudySphere AI' || data.sender === 'System') {
        setIsTyping(false);
        setThinkingStep('Analyzing...');
      }
    };

    const handleStreamChunk = (data) => {
      setMessages(prev => {
        const newMessages = [...prev];
        const lastMsg = newMessages.length > 0 ? newMessages[newMessages.length - 1] : null;
        
        if (!lastMsg || !lastMsg.isAI || lastMsg.sender === 'System' || !lastMsg.isStreaming) {
          // Create new streaming message
          newMessages.push({ text: data.chunk, sender: 'StudySphere AI', isAI: true, isStreaming: true, thoughtTrace: [...thoughtTraceRef.current] });
        } else {
          // Append to current streaming message
          newMessages[newMessages.length - 1] = { ...lastMsg, text: lastMsg.text + data.chunk };
        }
        return newMessages;
      });
      // Turn off typing indicator since we are now actively streaming text
      setIsTyping(false);
    };

    const handleAgentThinking = (data) => {
      setIsTyping(true);
      setThinkingStep(data.step);
      if (!thoughtTraceRef.current.includes(data.step)) {
        thoughtTraceRef.current.push(data.step);
      }
    };

    const handleDocumentStatus = (data) => {
      setHasDocuments(true);
    };

    const updateStatus = () => {
      setIsConnected(wsService.ws?.readyState === WebSocket.OPEN);
    };

    wsService.on('new_message', handleNewMessage);
    wsService.on('stream_chunk', handleStreamChunk);
    wsService.on('agent_thinking', handleAgentThinking);
    wsService.on('document_status', handleDocumentStatus);
    
    // Check status periodically
    const interval = setInterval(updateStatus, 2000);
    updateStatus();

    return () => {
      wsService.off('new_message', handleNewMessage);
      wsService.off('stream_chunk', handleStreamChunk);
      wsService.off('agent_thinking', handleAgentThinking);
      wsService.off('document_status', handleDocumentStatus);
      clearInterval(interval);
    };
  }, []);

  const sendMessage = async (text) => {
    if (!text.trim() || isTyping) return;
    
    setIsTyping(true);
    setThinkingStep('Consulting agent...');
    thoughtTraceRef.current = [];
    
    // Optimistic UI update
    setMessages(prev => [...prev, { text, sender: username, isAI: false }]);

    try {
      // Call the FastAPI LangGraph Endpoint
      await workspaces.chat(workspaceId, text);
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

  const handleSend = async (e) => {
    e.preventDefault();
    if (!inputValue.trim()) return;
    const messageText = inputValue;
    setInputValue('');
    await sendMessage(messageText);
  };

  // Pre-process text function has been moved outside component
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
      <div style={{ flex: 1, overflowY: 'auto', padding: isMobile ? '1rem' : '2rem', paddingBottom: '120px', display: 'flex', flexDirection: 'column' }}>
        <div style={{ maxWidth: '850px', width: '100%', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: isMobile ? '1.5rem' : '2.5rem' }}>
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
                  padding: msg.isAI ? '0' : (isMobile ? '0.75rem 1rem' : '1rem 1.5rem'),
                  borderRadius: msg.isAI ? '0' : '1.5rem',
                  maxWidth: isMobile ? '95%' : '85%',
                  lineHeight: '1.7',
                  fontSize: '1rem',
                  position: 'relative'
                }}>
                  {msg.isAI ? (
                    <div style={{ display: 'flex', gap: '1rem', alignItems: 'flex-start', width: '100%' }}>
                      <div style={{ marginTop: '0.25rem', opacity: 0.5 }}>
                        <Bot size={20} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        {msg.thoughtTrace && msg.thoughtTrace.length > 0 && (
                          <details style={{ marginBottom: '1rem', border: '1px solid rgba(255,255,255,0.05)', borderRadius: '0.5rem', background: 'rgba(0,0,0,0.2)' }}>
                            <summary style={{ padding: '0.5rem 1rem', cursor: 'pointer', fontSize: '0.8rem', color: '#888', userSelect: 'none', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              <span style={{ fontSize: '0.8rem' }}>🧠</span> Agent Thought Process ({msg.thoughtTrace.length} steps)
                            </summary>
                            <div style={{ padding: '0.5rem 1rem 1rem', fontSize: '0.8rem', color: '#666', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
                              {msg.thoughtTrace.map((step, i) => (
                                <div key={i} style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.25rem' }}>
                                  <span style={{ opacity: 0.5 }}>{(i+1).toString().padStart(2, '0')}.</span>
                                  <span>{step}</span>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                        <TypewriterMarkdown text={msg.text} isStreaming={msg.isStreaming} />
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
        padding: isMobile ? '1rem' : '2rem',
        background: 'linear-gradient(to top, #0a0a0a 60%, transparent)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center'
      }}>
        
        {/* Quick Action Buttons have been moved inside the input box */}

        <form onSubmit={handleSend} style={{ 
          display: 'flex', 
          maxWidth: '850px', 
          width: '100%', 
          position: 'relative',
          backgroundColor: '#1a1a1a', // Dark Input
          borderRadius: isMobile ? '1.5rem' : '4rem',
          border: '1px solid rgba(255,255,255,0.08)',
          padding: isMobile ? '0.25rem' : '0.5rem',
          boxShadow: '0 10px 30px rgba(0,0,0,0.4)',
          alignItems: 'center'
        }}>
          {hasDocuments && (
            <div style={{ position: 'relative', marginLeft: '0.5rem' }}>
              <button 
                type="button"
                onClick={() => setShowActions(!showActions)}
                style={{ 
                  background: showActions ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.03)', 
                  border: '1px solid rgba(255,255,255,0.05)', 
                  borderRadius: '50%', 
                  width: '36px', 
                  height: '36px', 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center',
                  color: '#aaa',
                  cursor: 'pointer',
                  transition: 'all 0.2s'
                }}>
                <Plus size={18} style={{ transform: showActions ? 'rotate(45deg)' : 'none', transition: 'transform 0.2s' }} />
              </button>
              
              {showActions && (
                <div style={{ 
                  position: 'absolute', 
                  bottom: '130%', 
                  left: '0', 
                  background: '#1f1f1f', 
                  padding: isMobile ? '1rem' : '1.5rem',
                  maxWidth: isMobile ? '90%' : '80%',
                  borderRadius: '1.5rem',
                  boxShadow: '0 8px 30px rgba(0,0,0,0.3)',
                  border: '1px solid rgba(255,255,255,0.05)',
                  fontSize: isMobile ? '0.95rem' : '1rem',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '0.25rem',
                  minWidth: '220px',
                  zIndex: 10
                }}>
                  <div style={{ fontSize: '0.7rem', color: '#888', fontWeight: '700', padding: '0.25rem 0.5rem 0.5rem', letterSpacing: '0.05em' }}>QUICK ACTIONS</div>
                  <button type="button" onClick={() => { setShowActions(false); sendMessage("Generate a quiz with 5-10 multiple choice questions about my documents."); }} style={{ textAlign: 'left', padding: '0.6rem 0.75rem', borderRadius: '0.5rem', backgroundColor: 'transparent', color: '#ececec', border: 'none', cursor: 'pointer', fontSize: '0.85rem' }} onMouseOver={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.05)'} onMouseOut={e => e.currentTarget.style.backgroundColor = 'transparent'}>🎯 Quiz Me</button>
                  <button type="button" onClick={() => { setShowActions(false); sendMessage("Generate quick revision questions and answers from my notes."); }} style={{ textAlign: 'left', padding: '0.6rem 0.75rem', borderRadius: '0.5rem', backgroundColor: 'transparent', color: '#ececec', border: 'none', cursor: 'pointer', fontSize: '0.85rem' }} onMouseOver={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.05)'} onMouseOut={e => e.currentTarget.style.backgroundColor = 'transparent'}>⚡ Quick Revision</button>
                  <button type="button" onClick={() => { setShowActions(false); sendMessage("Create a detailed study plan based on these topics."); }} style={{ textAlign: 'left', padding: '0.6rem 0.75rem', borderRadius: '0.5rem', backgroundColor: 'transparent', color: '#ececec', border: 'none', cursor: 'pointer', fontSize: '0.85rem' }} onMouseOver={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.05)'} onMouseOut={e => e.currentTarget.style.backgroundColor = 'transparent'}>📅 Study Plan</button>
                  <button type="button" onClick={() => { setShowActions(false); sendMessage("Explain the main concepts in multiple ways (Detailed, ELI5)."); }} style={{ textAlign: 'left', padding: '0.6rem 0.75rem', borderRadius: '0.5rem', backgroundColor: 'transparent', color: '#ececec', border: 'none', cursor: 'pointer', fontSize: '0.85rem' }} onMouseOver={e => e.currentTarget.style.backgroundColor = 'rgba(255,255,255,0.05)'} onMouseOut={e => e.currentTarget.style.backgroundColor = 'transparent'}>💡 Explain Concept</button>
                </div>
              )}
            </div>
          )}
          <textarea
            value={inputValue}
            onChange={(e) => {
                setInputValue(e.target.value);
                e.target.style.height = 'auto';
                e.target.style.height = `${Math.min(e.target.scrollHeight, 150)}px`;
            }}
            onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (inputValue.trim()) {
                        handleSend(e);
                        e.target.style.height = 'auto';
                    }
                }
            }}
            placeholder="Ask anything about your study materials..."
            rows={1}
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              padding: '0.75rem 1.5rem',
              color: 'white',
              fontSize: '1rem',
              outline: 'none',
              resize: 'none',
              minHeight: '24px',
              maxHeight: '150px',
              fontFamily: 'inherit',
              lineHeight: '1.5'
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
