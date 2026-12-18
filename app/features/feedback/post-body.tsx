import { Text } from '@datum-cloud/datum-ui/typography';
import { createElement, useEffect, useState, type ReactNode } from 'react';

/**
 * The elements a post body may use. The feedback service already sanitises
 * the body against its own allow-list; this is the portal's, so nothing
 * reaches the page as raw HTML whatever the service sends.
 */
const ELEMENTS = new Set([
  'p',
  'br',
  'hr',
  'ul',
  'ol',
  'li',
  'strong',
  'b',
  'em',
  'i',
  'del',
  's',
  'code',
  'pre',
  'blockquote',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'details',
  'summary',
]);
const VOID = new Set(['br', 'hr']);

/** A link's address, if it is one a page may link to. */
function safeHref(value: string | null): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value, 'https://github.com');
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function render(node: ChildNode, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const element = node as Element;
  const tag = element.tagName.toLowerCase();
  const children = Array.from(element.childNodes, render);

  if (tag === 'a') {
    const href = safeHref(element.getAttribute('href'));
    if (!href) return <span key={key}>{children}</span>;
    return (
      <a key={key} href={href} target="_blank" rel="noreferrer nofollow">
        {children}
      </a>
    );
  }
  if (tag === 'img') {
    // An image stays a link: loading it would tell its host who is reading.
    const href = safeHref(element.getAttribute('src'));
    const label = element.getAttribute('alt') || 'Image';
    return href ? (
      <a key={key} href={href} target="_blank" rel="noreferrer nofollow">
        {label}
      </a>
    ) : null;
  }
  if (tag === 'script' || tag === 'style') return null;
  if (VOID.has(tag)) return createElement(tag, { key });
  // An element that isn't on the list keeps its text and loses its tag.
  if (!ELEMENTS.has(tag)) return <span key={key}>{children}</span>;
  return createElement(tag, { key }, ...children);
}

/**
 * A post's body. It is parsed in the browser into the elements above, so the
 * plain-text summary shows first, and stays if there is no body.
 */
export function PostBody({ html, summary }: { html: string; summary: string }) {
  const [content, setContent] = useState<ReactNode>();

  useEffect(() => {
    if (!html) {
      setContent(undefined);
      return;
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    setContent(Array.from(doc.body.childNodes, render));
  }, [html]);

  if (!content) {
    return summary ? (
      <Text as="p" size="sm" textColor="muted">
        {summary}
      </Text>
    ) : null;
  }
  return (
    <div data-e2e="feedback-post-body" className="prose prose-sm dark:prose-invert max-w-none">
      {content}
    </div>
  );
}
