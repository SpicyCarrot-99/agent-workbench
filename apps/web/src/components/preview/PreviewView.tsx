import { useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';

const previewKey = 'workbench.preview.url';

function localPreviewUrl(input: string): string {
  const value = input.trim();
  const address = new URL(/^\d+$/.test(value) ? 'http://127.0.0.1:' + value : /^(https?):\/\//i.test(value) ? value : 'http://' + value);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname) ||
    !['http:', 'https:'].includes(address.protocol) || address.username || address.password ||
    ['4310', '4311'].includes(address.port)) throw new Error('请输入本机开发服务的端口或地址');
  return address.href;
}

export function PreviewView() {
  const [address, setAddress] = useState(() => {
    try { return localPreviewUrl(sessionStorage.getItem(previewKey) || '5173'); } catch { return ''; }
  });
  const [input, setInput] = useState(address);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState('');

  function load() {
    try {
      const next = localPreviewUrl(input);
      setAddress(next);
      setInput(next);
      setVersion((value) => value + 1);
      setError('');
      sessionStorage.setItem(previewKey, next);
    } catch {
      setError('请输入本机开发服务的端口或地址，例如 5173');
    }
  }

  return (
    <main className="flex min-w-0 flex-1 flex-col gap-4 p-4 sm:p-8">
      <h1 className="text-2xl font-semibold">网页预览</h1>
      <form onSubmit={(event) => { event.preventDefault(); load(); }} className="flex flex-wrap items-center gap-2">
        <input aria-label="本机预览地址" value={input} onChange={(event) => setInput(event.target.value)}
          className="min-w-28 flex-1 rounded-lg border border-zinc-200 px-3 py-2 text-sm" placeholder="端口或本机地址" />
        <button className="flex items-center gap-2 rounded-xl bg-[#2563EB] px-3.5 py-2 text-sm font-medium text-white shadow-xs hover:bg-[#1D4ED8]" type="submit">
          <RefreshCw className="h-4 w-4" /> 加载
        </button>
        {address && <a href={address} target="_blank" rel="noopener noreferrer"
          className="flex items-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-sm">
          <ExternalLink className="h-4 w-4" /> 浏览器打开
        </a>}
      </form>
      {error && <div role="alert" className="text-sm text-rose-700">{error}</div>}
      {address && <iframe key={version} src={address} title="本机网页预览" sandbox="allow-scripts allow-forms"
        referrerPolicy="no-referrer" className="min-h-64 w-full flex-1 rounded-xl border border-zinc-200 bg-white" />}
    </main>
  );
}
