export type Backend = 'webgpu' | 'webgl2';

/** `?backend=webgl2` forces the fallback. Anything else lets the browser decide. */
export function requestedBackend(search: string): Backend {
  return new URLSearchParams(search).get('backend') === 'webgl2' ? 'webgl2' : 'webgpu';
}

/** `?scene=bench` shows the bench scene, `&measure=10` also records it for 10 seconds. */
export function requestedBench(search: string): { bench: boolean; measureSeconds: number } {
  const query = new URLSearchParams(search);
  const bench = query.get('scene') === 'bench';
  const seconds = Number(query.get('measure'));
  return { bench, measureSeconds: bench && seconds > 0 ? Math.min(seconds, 600) : 0 };
}

/** What to do after the GPU connection is lost. WebGL 2 has nothing left to fall back to. */
export function backendAfterLoss(lost: Backend): Backend | null {
  return lost === 'webgpu' ? 'webgl2' : null;
}
