import { lazy, memo, Suspense } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileText, Globe } from 'lucide-react';
import ErrorBoundary from '../ui/ErrorBoundary';

const CodeBlock = lazy(() => import('./CodeBlock'));

const CITATION = /\[Source:\s*([^\],]+?)\s*(?:,\s*([^\]]*))?\]/gi;
// Each part is fully percent-encoded (incl. "/", "(" and ")") so "/" can safely separate them.
const enc = (s) => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29');
const dec = (s = '') => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** "Page 2, Page 3" / "Pages 1-5" -> "2, 3" / "1-5" */
const pageLabel = (page) =>
  page
    .replace(/\bpages?\b/gi, '')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .replace(/^unknown$/i, '');

/** Turns "[Source: notes.pdf, Page 3]" into a link with a `cite:` URL that renders as a chip. */
function linkifyCitations(text) {
  return text.replace(CITATION, (_, file, page = '') => {
    const isWeb = /web search/i.test(file);
    const label = isWeb ? 'web' : pageLabel(page) || '•';
    return `[${label}](cite:${enc(file.trim())}/${enc(page.trim())})`;
  });
}

const urlTransform = (url) => (url.startsWith('cite:') ? url : defaultUrlTransform(url));

function Citation({ href }) {
  const [rawFile = '', rawPage = ''] = href.slice(5).split('/');
  const file = dec(rawFile);
  const page = dec(rawPage);
  const isWeb = /web search/i.test(file);
  const title = isWeb ? 'From a web search' : `${file}${page ? ` · ${page}` : ''}`;
  return (
    <span className={`cite ${isWeb ? 'cite--web' : ''}`} title={title} aria-label={`Source: ${title}`}>
      {isWeb ? <Globe size={10} aria-hidden /> : <FileText size={10} aria-hidden />}
      {isWeb ? 'web' : pageLabel(page) || file}
    </span>
  );
}

const components = {
  a: ({ href = '', children }) =>
    href.startsWith('cite:') ? (
      <Citation href={href} />
    ) : (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ),
  pre: ({ children }) => {
    const props = children?.props || {};
    const language = /language-([\w+-]+)/.exec(props.className || '')?.[1];
    const code = String(props.children ?? '').replace(/\n$/, '');
    return (
      <Suspense fallback={<pre className="code-fallback">{code}</pre>}>
        <CodeBlock language={language} code={code} />
      </Suspense>
    );
  },
  code: ({ className, children }) => <code className={className || 'md-code'}>{children}</code>,
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  ),
};

function Markdown({ text }) {
  return (
    <div className="md">
      {/* If rendering ever fails, show the raw text instead of breaking the page. */}
      <ErrorBoundary fallback={<p style={{ whiteSpace: 'pre-wrap' }}>{text}</p>} resetKey={text}>
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} urlTransform={urlTransform}>
          {linkifyCitations(text || '')}
        </ReactMarkdown>
      </ErrorBoundary>
    </div>
  );
}

export default memo(Markdown);
