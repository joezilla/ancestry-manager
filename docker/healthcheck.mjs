// Story 28.4 — Docker HEALTHCHECK: healthy when /api/health answers 200
// (status setup-required or ready). No curl in the image; Node's fetch is enough.
const port = process.env.PORT || '3000';
try {
  const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(4000) });
  process.exit(res.status === 200 ? 0 : 1);
} catch {
  process.exit(1);
}
