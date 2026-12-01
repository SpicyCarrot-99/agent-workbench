import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-[#292524] bg-[#1C1917] text-[#F4F3EF]">
      <div className="flex items-center justify-between border-b border-white/10 bg-[#292524]/70 px-3 py-1.5 text-[11px] text-[#A8A29E]">
        <span className="font-mono lowercase">{language || 'text'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-[#E7E5E0] transition hover:bg-white/10"
        >
          {copied ? <Check className="h-3 w-3 text-[#4ADE80]" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[12px] leading-relaxed text-[#F4F3EF]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export const MarkdownContent: React.FC<{ content: string; className?: string }> = ({ content, className }) => {
  return (
    <div className={`space-y-2 break-words text-[#1C1917] ${className || ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => <h1 className="mt-3 mb-1.5 text-lg font-semibold tracking-tight text-[#1C1917]">{children}</h1>,
          h2: ({ children }) => <h2 className="mt-3 mb-1.5 text-base font-semibold tracking-tight text-[#1C1917]">{children}</h2>,
          h3: ({ children }) => <h3 className="mt-2.5 mb-1 text-sm font-semibold text-[#1C1917]">{children}</h3>,
          p: ({ children }) => <p className="leading-7 text-[#1C1917]">{children}</p>,
          ul: ({ children }) => <ul className="list-disc space-y-1 pl-5 text-[#1C1917]">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5 text-[#1C1917]">{children}</ol>,
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-2 border-[#D6D3CC] pl-3 text-[#57534E] italic">{children}</blockquote>
          ),
          hr: () => <hr className="my-3 border-[#E7E5E0]" />,
          a: ({ href, children }) => {
            const safe = typeof href === 'string' && /^(https?:\/\/|mailto:)/i.test(href.trim());
            if (!safe) {
              return <span className="text-[#57534E]">{children}</span>;
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#2563EB] underline decoration-[#BFDBFE] underline-offset-2 hover:text-[#1D4ED8]"
              >
                {children}
              </a>
            );
          },
          table: ({ children }) => (
            <div className="my-2.5 overflow-x-auto rounded-xl border border-[#E7E5E0]">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-[#FAF9F6] text-[#57534E]">{children}</thead>,
          th: ({ children }) => <th className="border-b border-[#E7E5E0] px-3 py-2 font-semibold">{children}</th>,
          td: ({ children }) => <td className="border-b border-[#EFECE6] px-3 py-2 text-[#1C1917]">{children}</td>,
          pre: ({ children }) => <>{children}</>,
          code: ({ className: codeClass, children }) => {
            const match = /language-([^\s]+)/.exec(codeClass || '');
            const raw = String(children);
            const text = raw.replace(/\n$/, '');
            if (match || raw.includes('\n')) {
              return <CodeBlock language={match?.[1] || 'text'} code={text} />;
            }
            return (
              <code className="rounded-md border border-[#E7E5E0] bg-[#EFECE6] px-1.5 py-0.5 font-mono text-[0.85em] text-[#1C1917]">
                {children}
              </code>
            );
          }
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
};
