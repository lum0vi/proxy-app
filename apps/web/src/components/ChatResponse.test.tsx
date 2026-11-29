import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ChatResponse from './ChatResponse';

describe('chat response formatting', () => {
  it('renders the screenshot’s inline and display formulas as accessible math', () => {
    const text = String.raw`Если последовательность \((x_n)\) ограничена, существует подпоследовательность \((x_{n_k})\), сходящаяся к \(x\):

\[
\exists x\in\mathbb{R}\colon \quad \lim_{k\to\infty}x_{n_k}=x.
\]

Эквивалентная формулировка в $\mathbb{R}^n$.`;
    const html = renderToStaticMarkup(<ChatResponse text={text} codeLabel="Код"/>);
    expect(html.match(/<math\b/g)).toHaveLength(5);
    expect(html.match(/class="katex-display"/g)).toHaveLength(1);
    expect(html).toContain('<msub>');
    expect(html).toContain('\\lim_{k\\to\\infty}x_{n_k}=x.');
    expect(html).not.toContain('katex-error');
  });

  it('keeps TeX delimiters literal inside code and ignores raw HTML and remote images', () => {
    const html = renderToStaticMarkup(<ChatResponse codeLabel="Code" text={[
      '## **Пример**',
      '`\\(x\\)`',
      '![Image](https://example.test/image.png)',
      '<script>alert(1)</script>',
    ].join('\n\n')}/>);
    expect(html).toContain('<h2><strong>Пример</strong></h2>');
    expect(html).toContain('<code>\\(x\\)</code>');
    expect(html).not.toMatch(/<script|<img|<math/);
  });
});
