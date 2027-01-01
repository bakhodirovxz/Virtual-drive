export type Backend = 'webgpu' | 'webgl2';

/** `?backend=webgl2` forces the fallback. Anything else lets the browser decide. */
export function requestedBackend(search: string): Backend {
  return new URLSearchParams(search).get('backend') === 'webgl2' ? 'webgl2' : 'webgpu';
}

/** What to do after the GPU connection is lost. WebGL 2 has nothing left to fall back to. */
export function backendAfterLoss(lost: Backend): Backend | null {
  return lost === 'webgpu' ? 'webgl2' : null;
}
