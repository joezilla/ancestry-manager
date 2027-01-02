/**
 * Markdown rendering for notes and entity bodies.
 *
 * GitHub-flavored Markdown (CommonMark + tables, task lists, strikethrough,
 * autolinks) via react-markdown + remark-gfm. A line break is a line break
 * (remark-breaks), like a GitHub comment, so notes written as plain text
 * before Markdown rendering existed keep their layout.
 *
 * Archive extensions:
 *   - Citation tokens `[[person:P-…]]`, `[[source:S-…#EV-…]]`, `[[place:PL-…|alias]]`
 *     render as in-app entity links (same syntax as ui/render-citations.tsx),
 *     except inside code spans and code blocks.
 *
 * Safety: raw HTML is never rendered (react-markdown escapes it; no rehype-raw),
 * and link/image URLs go through react-markdown's default URL sanitizer, so
 * `javascript:` and similar schemes are dropped. External links open in a new
 * tab with `rel="noopener noreferrer"`.
 */
import type { ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkBreaks from 'remark-breaks';
import remarkGfm from 'remark-gfm';
import { EntityLink } from './EntityLink';
import './markdown.css';
import { hrefWithBranch } from '../branch/branch-store';

/** Same token grammar as render-citations.tsx: `[[<type>:<ID>[#<EVID>][|<alias>]]]`. */
const CITATION =
  /\[\[([a-z_]+):([A-Z]{1,3}-[0-9A-HJKMNP-TV-Z]{26}(?:#[A-Z]{1,3}-[0-9A-HJKMNP-TV-Z]{26})?)(?:\|([^\]]+))?\]\]/g;
const ENTITY_SCHEME = 'entity:';

/* ------------------------------------------------------------
   remark plugin: citation tokens -> link nodes with an `entity:` URL.
   Walks the Markdown tree by hand (no unist-util-visit dependency). Code
   spans and code blocks are `inlineCode` / `code` nodes, not `text`, so
   tokens inside them are left as written.
   ------------------------------------------------------------ */
interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
}

function splitCitations(value: string): MdNode[] | null {
  CITATION.lastIndex = 0;
  if (!CITATION.test(value)) return null;
  CITATION.lastIndex = 0;
  const out: MdNode[] = [];
  let last = 0;
  for (const m of value.matchAll(CITATION)) {
    const start = m.index ?? 0;
    if (start > last) out.push({ type: 'text', value: value.slice(last, start) });
    out.push({ type: 'link', url: `${ENTITY_SCHEME}${m[2]}`, children: m[3] ? [{ type: 'text', value: m[3] }] : [] });
    last = start + m[0].length;
  }
  if (last < value.length) out.push({ type: 'text', value: value.slice(last) });
  return out;
}

function walk(node: MdNode): void {
  if (!node.children) return;
  // never nest a citation link inside an existing link
  if (node.type === 'link' || node.type === 'linkReference') return;
  const next: MdNode[] = [];
  for (const child of node.children) {
    if (child.type === 'text' && typeof child.value === 'string') {
      const parts = splitCitations(child.value);
      if (parts) {
        next.push(...parts);
        continue;
      }
    }
    walk(child);
    next.push(child);
  }
  node.children = next;
}

export function remarkCitations() {
  return (tree: MdNode) => walk(tree);
}

/** Keep `entity:` links (ours); everything else gets react-markdown's sanitizer. */
export function urlTransform(url: string): string {
  return url.startsWith(ENTITY_SCHEME) ? url : defaultUrlTransform(url);
}

const textOf = (children: ReactNode): string =>
  Array.isArray(children) ? children.map(textOf).join('') : typeof children === 'string' ? children : '';

const COMPONENTS: Components = {
  a({ href, children }) {
    if (href?.startsWith(ENTITY_SCHEME)) {
      const full = href.slice(ENTITY_SCHEME.length);
      const hash = full.indexOf('#');
      const alias = textOf(children).trim();
      return (
        <EntityLink
          id={hash === -1 ? full : full.slice(0, hash)}
          anchor={hash === -1 ? undefined : full.slice(hash + 1)}
          displayName={alias || null}
          showQualifier={false}
        />
      );
    }
    if (!href) return <>{children}</>;
    const external = /^https?:\/\//i.test(href);
    return (
      <a href={external ? href : hrefWithBranch(href)} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
        {children}
      </a>
    );
  },
  // Task-list checkboxes are display-only (editing happens in the editor).
  input(props) {
    return <input {...props} disabled readOnly />;
  },
};

export interface MarkdownProps {
  children: string;
  className?: string;
  'data-testid'?: string;
}

export function Markdown({ children, className, 'data-testid': testId }: MarkdownProps) {
  return (
    <div className={'md' + (className ? ` ${className}` : '')} data-testid={testId}>
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks, remarkCitations]} urlTransform={urlTransform} components={COMPONENTS}>
        {children}
      </ReactMarkdown>
    </div>
  );
}

/** One-line hint for editors that accept Markdown. */
export const MARKDOWN_HINT =
  'Markdown: **bold**, *italic*, lists, - [ ] tasks, tables, [links](https://…), `code`. Cite with [[person:P-…|Name]] or [[source:S-…]].';
