import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { Markdown, urlTransform } from './Markdown';

const P = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
const S = 'S-01HX5K3J9P0E2VKQ8M2NWNZA0Y';
const EV = 'EV-01HX5K3J9P0E2VKQ8M2NWNZA0Z';

const md = (text: string) =>
  render(
    <MemoryRouter>
      <Markdown data-testid="md">{text}</Markdown>
    </MemoryRouter>,
  ).getByTestId('md');

describe('Markdown', () => {
  it('renders GitHub-flavored Markdown', () => {
    const el = md(
      ['## Baptism', '', '**Bold** and *italic* and ~~gone~~ and `code`.', '', '- one', '- two', '', '1. first', '', '> quoted', '', '| Year | Event |', '|---|---|', '| 1832 | Baptised |', '', '```', 'raw [[person:' + P + ']]', '```'].join('\n'),
    );
    expect(el.querySelector('h2')!.textContent).toBe('Baptism');
    expect(el.querySelector('strong')!.textContent).toBe('Bold');
    expect(el.querySelector('em')!.textContent).toBe('italic');
    expect(el.querySelector('del')!.textContent).toBe('gone');
    expect(el.querySelectorAll('ul li')).toHaveLength(2);
    expect(el.querySelector('ol li')!.textContent).toBe('first');
    expect(el.querySelector('blockquote')!.textContent).toContain('quoted');
    expect(el.querySelector('table td')!.textContent).toBe('1832');
    expect(el.querySelector('pre code')!.textContent).toContain(`[[person:${P}]]`); // not linked inside code
  });

  it('task lists render as read-only checkboxes', () => {
    const el = md('- [x] Find the baptism\n- [ ] Check the 1841 census');
    const boxes = el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect([...boxes].map((b) => [b.checked, b.disabled])).toEqual([
      [true, true],
      [false, true],
    ]);
  });

  it('keeps single line breaks (notes written before Markdown keep their layout)', () => {
    expect(md('line one\nline two').querySelectorAll('br')).toHaveLength(1);
  });

  it('turns citation tokens into entity links, with alias and evidence anchor', () => {
    md(`See [[person:${P}|Otto]] and [[source:${S}#${EV}]].`);
    const otto = screen.getByRole('link', { name: 'Otto' });
    expect(otto.getAttribute('href')).toBe(`/people/${P}`);
    // Rootline 2.0: an unnamed citation reads "Unknown source" (the ID stays in the tooltip), never the bare ID.
    const src = screen.getByRole('link', { name: 'Unknown source' });
    expect(src.getAttribute('href')).toBe(`/sources/${S}#${EV}`);
  });

  it('leaves citations inside inline code as written', () => {
    const el = md(`Syntax: \`[[person:${P}|Otto]]\``);
    expect(el.querySelector('code')!.textContent).toBe(`[[person:${P}|Otto]]`);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('never renders raw HTML', () => {
    const el = md('<b>bold?</b> <script>alert(1)</script> <img src=x onerror=alert(1)>');
    expect(el.querySelector('b, script, img')).toBeNull();
  });

  it('drops dangerous link schemes; external links open safely in a new tab', () => {
    md('[bad](javascript:alert(1)) [good](https://example.org/register)');
    const bad = screen.getByText('bad');
    expect(bad.closest('a')?.getAttribute('href') ?? '').not.toMatch(/javascript/i);
    const good = screen.getByRole('link', { name: 'good' });
    expect(good.getAttribute('target')).toBe('_blank');
    expect(good.getAttribute('rel')).toBe('noopener noreferrer');
    expect(urlTransform('entity:P-1')).toBe('entity:P-1');
    expect(urlTransform('javascript:alert(1)')).toBe('');
  });
});
