import { isValidElement, memo, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math-extended';
import { CodeBlock } from './CodeBlock';

import 'katex/dist/katex.min.css';

const remarkPlugins = [remarkGfm, remarkMath];

export default memo(function ChatResponse({ text, codeLabel }: { text: string; codeLabel: string }) {
  const components: Components = {
    pre({ children }) {
      if (!isValidElement<{ children?: ReactNode; className?: string }>(children) || typeof children.props.children !== 'string') {
        return <pre>{children}</pre>;
      }
      const language = /\blanguage-([^\s]+)/.exec(children.props.className ?? '')?.[1];
      return <CodeBlock label={language ?? codeLabel} code={children.props.children.replace(/\n$/, '')}/>;
    },
    table({ children }) {
      return <div className="model-chat-table" tabIndex={0}><table>{children}</table></div>;
    },
  };
  return <div className="model-chat-markdown">
    <Markdown skipHtml disallowedElements={['img']} components={components}
      remarkPlugins={remarkPlugins} rehypePlugins={[[rehypeKatex, { trust: false, maxExpand: 200, maxSize: 12 }]]}>
      {text}
    </Markdown>
  </div>;
});
