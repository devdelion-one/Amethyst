export type {};

declare let onconnect: (e: MessageEvent) => void;

const c = Math.random().toString(36).slice(2) + Date.now().toString(36);
const ports = new Map<MessagePort, Set<string>>();
const owner = new Map<string, { port: MessagePort; wid: string }>();
const early = new Map<string, { at: number; list: unknown[] }>();
const KEEP = 10e3;
let es: EventSource | null = null, open = false;

function send(port: MessagePort, m: unknown) {
  try {
    port.postMessage(m);
    return true;
  } catch {
    leave(port);
    return false;
  }
}
const all = (m: unknown) => {
  for (const p of [...ports.keys()]) send(p, m);
};
function connect() {
  es = new EventSource('/api/stream?c=' + c);
  es.onopen = () => ((open = true), all({ t: 'open', c }));
  es.onmessage = (m) => {
    const { f, e } = JSON.parse(m.data), msg = { t: 'e', f, e, n: m.data.length }, o = owner.get(f);
    if (o) return void send(o.port, msg);
    const now = Date.now();
    for (const [k, v] of early) if (now - v.at > KEEP) early.delete(k);
    const q = early.get(f) || { at: now, list: [] };
    q.list.push(msg);
    early.set(f, q);
  };
  es.onerror = () => {
    open = false;
    if (es!.readyState !== EventSource.CLOSED) {
      all({ t: 'down' });
      return;
    }
    es = null;
    all({ t: 'failed' });
  };
}

function drop(f: string, tell: boolean) {
  early.delete(f);
  const o = owner.get(f);
  if (!o) return;
  owner.delete(f);
  ports.get(o.port)?.delete(f);
  if (tell && open) fetch('/api/stream', { method: 'POST', headers: { 'x-mind-workspace': o.wid, 'x-mind-project': '', 'content-type': 'application/json' }, body: JSON.stringify({ c, f, stop: true }) }).catch(() => {});
}
function leave(port: MessagePort) {
  const list = [...(ports.get(port) || [])];
  ports.delete(port);
  for (const f of list) drop(f, true);
  if (!ports.size && es) {
    es.close();
    es = null;
    open = false;
  }
}

onconnect = ({ ports: [port] }) => {
  port.onmessage = ({ data: d }) => {
    if (d.t === 'join') {
      ports.set(port, ports.get(port) || new Set());
      if (!es) connect();
      else if (open) send(port, { t: 'open', c });
    } else if (d.t === 'reopen') {
      if (open && d.c === c && es) {
        open = false;
        es.close();
        es = null;
        all({ t: 'down' });
        connect();
      }
    } else if (d.t === 'follow') {
      if (owner.has(d.f)) drop(d.f, false);
      let set = ports.get(port);
      if (!set) ports.set(port, (set = new Set()));
      owner.set(d.f, { port, wid: d.wid });
      set.add(d.f);
      const list = early.get(d.f)?.list || [];
      early.delete(d.f);
      for (const m of list) if (!send(port, m)) break;
    } else if (d.t === 'stop') drop(d.f, false);
    else if (d.t === 'bye') leave(port);
  };
  port.addEventListener('close', () => leave(port));
};
