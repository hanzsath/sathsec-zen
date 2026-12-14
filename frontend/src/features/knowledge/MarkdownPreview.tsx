import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import './markdown.css';
import { remarkWikiLinks } from './remark-wiki-links';

interface MarkdownPreviewProps { markdown: string; }

function safeHref(raw: string): string {
  const value = raw.trim();
  if (/^(https:\/\/|mailto:|\/api\/v1\/knowledge\/attachments\/|\/knowledge(?:[?#]|$)|#)/i.test(value)) return value;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value) && !value.startsWith('//')) return value;
  return '';
}

export function MarkdownPreview({ markdown }: MarkdownPreviewProps) {
  return <article className="knowledge-markdown">
    <ReactMarkdown skipHtml remarkPlugins={[remarkGfm, remarkWikiLinks]} rehypePlugins={[rehypeSanitize]} urlTransform={safeHref}
      components={{
        a: ({ href, children, ...props }) => {
          const safe = href ? safeHref(href) : '';
          const external = /^https:\/\//i.test(safe);
          return safe ? <a {...props} href={safe} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a> : <span>{children}</span>;
        },
        img: ({ src, alt }) => src?.startsWith('/api/v1/knowledge/attachments/')
          ? <img src={src} alt={alt ?? ''} loading="lazy" />
          : <span className="knowledge-markdown__external-image">External image hidden: {alt || 'image'}</span>,
      }}>
      {markdown}
    </ReactMarkdown>
  </article>;
}
