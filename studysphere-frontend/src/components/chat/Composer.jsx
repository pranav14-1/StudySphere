import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp } from 'lucide-react';

const MAX = 4000;

const Composer = forwardRef(function Composer({ onSend, busy, disabled, placeholder }, ref) {
  const [value, setValue] = useState('');
  const textareaRef = useRef(null);

  useImperativeHandle(ref, () => ({
    prefill(text) {
      setValue(text);
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        el?.focus();
        el?.setSelectionRange(text.length, text.length);
      });
    },
    focus: () => textareaRef.current?.focus(),
  }));

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);

  const trimmed = value.trim();
  const canSend = trimmed.length > 0 && trimmed.length <= MAX && !busy && !disabled;

  const submit = (e) => {
    e?.preventDefault();
    if (!canSend) return;
    onSend(trimmed);
    setValue('');
  };

  return (
    <form className="composer" onSubmit={submit}>
      <label htmlFor="composer-input" className="sr-only">
        Message StudySphere AI
      </label>
      <textarea
        id="composer-input"
        ref={textareaRef}
        rows={1}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <div className="composer__side">
        {value.length > MAX - 500 && (
          <span className={`composer__count ${value.length > MAX ? 'is-over' : ''}`}>
            {value.length}/{MAX}
          </span>
        )}
        <button type="submit" className="composer__send" disabled={!canSend} aria-label={busy ? 'Waiting for the answer' : 'Send message'}>
          {busy ? <span className="spinner spinner--sm" aria-hidden /> : <ArrowUp size={18} />}
        </button>
      </div>
    </form>
  );
});

export default Composer;
