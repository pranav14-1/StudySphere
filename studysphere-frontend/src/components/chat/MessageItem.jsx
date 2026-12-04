import { memo, useState } from 'react';
import { AlertTriangle, Check, ChevronRight, Copy, FileText, Globe, RotateCcw, Sparkles, X, Zap } from 'lucide-react';
import Markdown from './Markdown';
import Avatar from '../ui/Avatar';
import { formatTime } from '../../lib/format';

function groupSources(sources = []) {
  const map = new Map();
  for (const s of sources) {
    if (!map.has(s.filename)) map.set(s.filename, []);
    if (s.page != null) map.get(s.filename).push(s.page);
  }
  return [...map.entries()].map(([filename, pages]) => ({ filename, pages: [...new Set(pages)].sort((a, b) => a - b) }));
}

function Sources({ sources }) {
  const groups = groupSources(sources);
  if (!groups.length) return null;
  return (
    <div className="sources" aria-label="Sources">
      {groups.map((g) => {
        const web = g.filename === 'Web Search';
        return (
          <span key={g.filename} className={`source-chip ${web ? 'source-chip--web' : ''}`} title={g.filename}>
            {web ? <Globe size={12} aria-hidden /> : <FileText size={12} aria-hidden />}
            <span className="source-chip__name">{web ? 'Web search' : g.filename}</span>
            {g.pages.length > 0 && <span className="source-chip__pages">p. {g.pages.join(', ')}</span>}
          </span>
        );
      })}
    </div>
  );
}

function Trace({ steps }) {
  const [open, setOpen] = useState(false);
  if (!steps?.length) return null;
  return (
    <div className="trace">
      <button className="trace__toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <ChevronRight size={14} className={open ? 'rotate-90' : ''} aria-hidden />
        How I answered · {steps.length} steps
      </button>
      {open && (
        <ol className="trace__list">
          {steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      )}
    </div>
  );
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="msg-action"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      aria-label="Copy answer"
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

export const AIMessage = memo(function AIMessage({ message }) {
  const meta = message.meta || {};
  return (
    <article className="msg msg--ai">
      <div className="msg__avatar msg__avatar--ai" aria-hidden>
        <Sparkles size={16} />
      </div>
      <div className="msg__body">
        <Trace steps={meta.trace} />
        <Markdown text={message.message} />
        <Sources sources={message.sources} />
        <div className="msg__footer">
          <CopyButton text={message.message} />
          {meta.cached && (
            <span className="badge" title="Answered instantly from a previous identical question">
              <Zap size={12} aria-hidden /> Instant
            </span>
          )}
          {meta.grounded === false && (
            <span className="badge badge--warn" title="The verifier found claims it couldn't match to your notes">
              <AlertTriangle size={12} aria-hidden /> Some details may not be in your notes
            </span>
          )}
          <time className="msg__time">{formatTime(message.created_at)}</time>
        </div>
      </div>
    </article>
  );
});

export const UserMessage = memo(function UserMessage({ message, isMine, onRetry, onDiscard }) {
  return (
    <article className={`msg msg--user ${isMine ? 'msg--mine' : ''}`}>
      {!isMine && <Avatar name={message.sender_name} size={28} />}
      <div className="msg__body">
        {!isMine && <div className="msg__sender">{message.sender_name}</div>}
        <div className={`bubble ${message.pending ? 'bubble--pending' : ''}`}>{message.message}</div>
        {message.failed && (
          <div className="msg__failed" role="alert">
            <AlertTriangle size={14} aria-hidden /> {message.failed}
            <button className="link-btn" onClick={onRetry}>
              <RotateCcw size={12} aria-hidden /> Retry
            </button>
            <button className="link-btn" onClick={onDiscard}>
              <X size={12} aria-hidden /> Discard
            </button>
          </div>
        )}
      </div>
    </article>
  );
});

export function RunningMessage({ run, onRetry, onDismiss }) {
  const step = run.steps.at(-1) || 'Thinking';
  return (
    <article className="msg msg--ai" aria-live="polite" aria-busy={!run.error}>
      <div className={`msg__avatar msg__avatar--ai ${run.error ? '' : 'is-thinking'}`} aria-hidden>
        <Sparkles size={16} />
      </div>
      <div className="msg__body">
        {run.error ? (
          <div className="run-error" role="alert">
            <AlertTriangle size={16} aria-hidden />
            <span>{run.error}</span>
            {run.mine && onRetry && (
              <button className="btn btn--ghost btn--sm" onClick={onRetry}>
                <RotateCcw size={14} aria-hidden /> Try again
              </button>
            )}
            <button className="icon-btn icon-btn--sm" onClick={onDismiss} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        ) : (
          <>
            {!run.text && (
              <div className="thinking">
                <span className="thinking__dots" aria-hidden>
                  <i />
                  <i />
                  <i />
                </span>
                <span className="thinking__step">{step}…</span>
              </div>
            )}
            {run.text && (
              <>
                <div className="thinking thinking--compact">
                  <span className="thinking__step">{step}</span>
                </div>
                <div className="streaming">
                  <Markdown text={run.text} />
                </div>
              </>
            )}
          </>
        )}
      </div>
    </article>
  );
}
