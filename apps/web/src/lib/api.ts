function getToken(): string {
  const meta = document.querySelector('meta[name="workbench-token"]');
  return meta?.getAttribute('content') || '';
}

export async function apiFetch<T = any>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers || {});
  headers.set('X-Workbench-Token', getToken());
  if (init?.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export async function openSseStream(url: string): Promise<EventSource> {
  const { ticket } = await apiFetch<{ ticket: string }>('/api/sse-ticket', { method: 'POST', body: '{}' });
  const sep = url.includes('?') ? '&' : '?';
  return new EventSource(`${url}${sep}ticket=${encodeURIComponent(ticket)}`);
}
