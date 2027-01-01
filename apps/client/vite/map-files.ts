import { createReadStream, existsSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Connect, Plugin } from 'vite';

const TYPES: Record<string, string> = {
  '.json': 'application/json',
};

/** Serves a folder, and answers 404 for what is missing instead of the start page. */
function folder(prefix: string, root: string): Connect.NextHandleFunction {
  return (request, response, next) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
    if (!path.startsWith(prefix)) return next();
    const file = resolve(root, path.slice(prefix.length));
    if (!file.startsWith(root + sep) || !existsSync(file) || !statSync(file).isFile()) {
      response.statusCode = 404;
      return response.end();
    }
    response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    response.setHeader('Content-Length', statSync(file).size);
    // Addresses with a hash never change what they hold.
    const fixed = request.url?.includes('?') && !file.endsWith('.json');
    response.setHeader('Cache-Control', fixed ? 'max-age=31536000, immutable' : 'no-cache');
    createReadStream(file).pipe(response);
  };
}

/**
 * Serves the map that `python -m mapgen build` wrote at /map/, for `vite` and `vite preview`.
 * TOSH_MAP names another map folder. The map is too large for the build; a real server gets
 * it next to the client.
 */
export function mapFiles(): Plugin {
  const here = dirname(fileURLToPath(import.meta.url));
  const map = resolve(
    process.env.TOSH_MAP ?? join(here, '../../../tools/mapgen/data/build/yangiyol'),
  );
  const use = ({ middlewares }: { middlewares: Connect.Server }) => {
    middlewares.use(folder('/map/', map));
  };
  return {
    name: 'map-files',
    configureServer: use,
    configurePreviewServer: use,
  };
}
