import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, FileUp, Sparkles } from 'lucide-react';
import { useChat } from '../../lib/useChat';
import { AIMessage, RunningMessage, UserMessage } from './MessageItem';
import Composer from './Composer';
import { SUGGESTIONS } from './suggestions';

function EmptyState({ hasDocs, docsProcessing, onSuggestion, onOpenDocs, username }) {
  return (
    <div className="chat-empty">
      <div className="chat-empty__icon" aria-hidden>
        <Sparkles size={26} />
      </div>
      <h1 className="chat-empty__title">{username ? `Hi ${username}, what are we studying?` : 'What are we studying?'}</h1>
      {hasDocs ? (
        <>
          <p className="chat-empty__sub">Ask anything about your notes, or start with one of these.</p>
          <div className="suggestions">
            {SUGGESTIONS.map((s) => (
              <button key={s.label} className="suggestion" onClick={() => onSuggestion(s)}>
                <s.icon size={18} aria-hidden />
                <span className="suggestion__label">{s.label}</span>
                <span className="suggestion__hint">{s.hint}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <p className="chat-empty__sub">
            {docsProcessing
              ? 'Your notes are being processed. You can start asking as soon as they’re ready.'
              : 'Upload your lecture notes or textbook chapters (PDF) and I’ll answer questions with page-level citations, quiz you and build study plans.'}
          </p>
          {!docsProcessing && (
            <button className="btn btn--primary" onClick={onOpenDocs}>
              <FileUp size={16} aria-hidden /> Upload notes
            </button>
          )}
        </>
      )}
    </div>
  );
}

export default function ChatPanel({ workspaceId, me, hasDocs, docsProcessing, onOpenDocs }) {
  const { messages, runs, status, hasMore, loadingOlder, loadOlder, send, busy, dismissRun, removeLocal, reload } =
    useChat(workspaceId, me);
  const scrollRef = useRef(null);
  const composerRef = useRef(null);
  const stickToBottom = useRef(true);
  const prevHeight = useRef(null);
  const [showJump, setShowJump] = useState(false);

  const onScroll = () => {
    const el = scrollRef.current;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottom.current = distance < 120;
    setShowJump(distance > 400);
  };

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  // Keep pinned to the latest message while streaming, unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prevHeight.current != null) {
      el.scrollTop += el.scrollHeight - prevHeight.current; // keep position after loading older
      prevHeight.current = null;
    } else if (stickToBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, runs]);

  const handleLoadOlder = async () => {
    prevHeight.current = scrollRef.current?.scrollHeight ?? null;
    await loadOlder();
  };

  const handleSend = (text) => {
    stickToBottom.current = true;
    send(text);
  };

  const onSuggestion = (s) => (s.prefill ? composerRef.current?.prefill(s.prompt) : handleSend(s.prompt));

  useEffect(() => {
    composerRef.current?.focus();
  }, [workspaceId]);

  const runsAfter = (id) => Object.entries(runs).filter(([, r]) => r.afterId === id);
  const orphanRuns = Object.entries(runs).filter(([, r]) => !messages.some((m) => m.id === r.afterId));
  const isEmpty = status === 'ready' && messages.length === 0 && Object.keys(runs).length === 0;

  const renderRun = ([runId, run]) => {
    const question = messages.find((m) => m.id === run.afterId)?.message;
    return (
      <RunningMessage
        key={runId}
        run={run}
        onDismiss={() => dismissRun(runId)}
        onRetry={
          question
            ? () => {
                dismissRun(runId);
                handleSend(question);
              }
            : undefined
        }
      />
    );
  };

  return (
    <section className="chat" aria-label="Chat">
      <div className="chat__scroll" ref={scrollRef} onScroll={onScroll}>
        <div className="chat__inner">
          {status === 'loading' && (
            <div className="chat-skeleton" aria-label="Loading messages">
              <div className="skeleton skeleton--bubble" />
              <div className="skeleton skeleton--para" />
              <div className="skeleton skeleton--bubble" />
            </div>
          )}
          {status === 'error' && (
            <div className="inline-error" role="alert">
              Couldn’t load this conversation.{' '}
              <button className="link-btn" onClick={reload}>
                Try again
              </button>
            </div>
          )}
          {isEmpty && (
            <EmptyState
              hasDocs={hasDocs}
              docsProcessing={docsProcessing}
              onSuggestion={onSuggestion}
              onOpenDocs={onOpenDocs}
              username={me?.username}
            />
          )}
          {hasMore && (
            <button className="load-older" onClick={handleLoadOlder} disabled={loadingOlder}>
              {loadingOlder ? 'Loading…' : 'Load earlier messages'}
            </button>
          )}
          {messages.map((m) => (
            <div key={m.clientId || m.id} className="chat__row">
              {m.role === 'ai' ? (
                <AIMessage message={m} />
              ) : (
                <UserMessage
                  message={m}
                  isMine={m.user_id === me?.id}
                  onRetry={() => {
                    removeLocal(m.id);
                    handleSend(m.message);
                  }}
                  onDiscard={() => removeLocal(m.id)}
                />
              )}
              {typeof m.id === 'number' && runsAfter(m.id).map(renderRun)}
            </div>
          ))}
          {orphanRuns.map(renderRun)}
        </div>
      </div>

      {showJump && (
        <button className="jump-latest" onClick={() => scrollToBottom(true)} aria-label="Jump to latest message">
          <ArrowDown size={16} />
        </button>
      )}

      <div className="chat__composer">
        {hasDocs && !isEmpty && (
          <div className="quick-chips" role="group" aria-label="Quick actions">
            {SUGGESTIONS.map((s) => (
              <button key={s.label} className="chip" onClick={() => onSuggestion(s)} disabled={busy}>
                <s.icon size={14} aria-hidden /> {s.label}
              </button>
            ))}
          </div>
        )}
        <Composer
          ref={composerRef}
          onSend={handleSend}
          busy={busy}
          placeholder={hasDocs ? 'Ask about your notes…' : 'Ask anything, or upload notes for cited answers…'}
        />
        <p className="chat__disclaimer">AI answers can be wrong. Check citations for anything important.</p>
      </div>
    </section>
  );
}
