'use client';
// Live sync: when somebody else changes the library, bloky, the calendar or teasers, the open screen loads that part
// again. One connection per tab (GET /api/events, see lib/changes.ts), opened by the first screen that listens.
import { useEffect, useRef } from 'react';
import type { Topic } from '@/lib/changes';
import { CLIENT_ID, apiStream } from './api';

type Listener = (topics: Topic[]) => void;
const ALL: Topic[] = ['library', 'segments', 'calendar', 'teasers'];
const listeners = new Set<Listener>();
let running: AbortController | null = null;

async function run(ctl: AbortController) {
  let first = true, wait = 1000;
  while (!ctl.signal.aborted) {
    try {
      const r = await apiStream(`/api/events?client=${CLIENT_ID}`, ctl.signal);
      if (!first) listeners.forEach((f) => f(ALL)); // back after a break: anything may have changed meanwhile
      first = false; wait = 1000;
      const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const l of lines) if (l) { const { topics } = JSON.parse(l) as { topics: Topic[] }; listeners.forEach((f) => f(topics)); }
      }
    } catch { /* offline, or the server restarts: try again below */ }
    if (ctl.signal.aborted) return;
    await new Promise((res) => setTimeout(res, wait));
    wait = Math.min(wait * 2, 30_000);
  }
}

/** Calls `load` when one of the topics was changed by someone else (several changes in a row = one call). */
export function useLive(topics: Topic[], load: () => void) {
  const fn = useRef(load);
  fn.current = load;
  const key = topics.join(',');
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const want = key.split(',');
    const f: Listener = (got) => {
      if (!got.some((x) => want.includes(x))) return;
      clearTimeout(t);
      t = setTimeout(() => fn.current(), 200);
    };
    listeners.add(f);
    if (!running) { running = new AbortController(); void run(running); }
    return () => {
      clearTimeout(t);
      listeners.delete(f);
      // the next screen subscribes right after this one leaves; close only when nobody did
      setTimeout(() => { if (!listeners.size) { running?.abort(); running = null; } }, 1000);
    };
  }, [key]);
}
