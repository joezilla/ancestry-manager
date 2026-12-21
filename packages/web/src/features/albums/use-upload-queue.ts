import { useCallback, useRef, useState } from 'react';

/**
 * Epic 24 — upload many files a few at a time (default 3), so a big album
 * doesn't flood the server. Each item: queued → uploading → done | error.
 */
export interface UploadItem {
  key: string;
  name: string;
  status: 'queued' | 'uploading' | 'done' | 'error';
  error?: string;
  result?: string;
}

export function useUploadQueue(run: (file: File) => Promise<string>, opts: { concurrency?: number; onDone?: () => void } = {}) {
  const concurrency = opts.concurrency ?? 3;
  const [items, setItems] = useState<UploadItem[]>([]);
  const queue = useRef<Array<{ key: string; file: File }>>([]);
  const active = useRef(0);
  const runRef = useRef(run);
  runRef.current = run;
  const doneRef = useRef(opts.onDone);
  doneRef.current = opts.onDone;

  const patch = (key: string, p: Partial<UploadItem>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const pump = useCallback(() => {
    while (active.current < concurrency && queue.current.length) {
      const job = queue.current.shift()!;
      active.current += 1;
      patch(job.key, { status: 'uploading' });
      runRef
        .current(job.file)
        .then((result) => patch(job.key, { status: 'done', result }))
        .catch((e: unknown) => patch(job.key, { status: 'error', error: (e as Error).message || 'Upload failed' }))
        .finally(() => {
          active.current -= 1;
          if (active.current === 0 && queue.current.length === 0) doneRef.current?.();
          pump();
        });
    }
  }, [concurrency]);

  const add = useCallback(
    (files: File[]) => {
      const jobs = files.map((file, i) => ({ key: `${Date.now()}-${i}-${file.name}`, file }));
      setItems((xs) => [...xs, ...jobs.map((j) => ({ key: j.key, name: j.file.name, status: 'queued' as const }))]);
      queue.current.push(...jobs);
      pump();
    },
    [pump],
  );
  const clear = useCallback(() => setItems((xs) => xs.filter((x) => x.status === 'queued' || x.status === 'uploading')), []);
  const busy = items.some((x) => x.status === 'queued' || x.status === 'uploading');
  return { items, add, clear, busy };
}
