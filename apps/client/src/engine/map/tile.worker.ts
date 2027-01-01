import { readGlb, type Part } from './glb';

export interface Order {
  id: number;
  url: string;
}

export type Delivery =
  | { id: number; parts: Part[] }
  | { id: number; bytes: ArrayBuffer }
  | { id: number; error: string };

/** Fetches a file, and unpacks it when it holds meshes, away from the thread that draws. */
async function deliver({ id, url }: Order): Promise<[Delivery, Transferable[]]> {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${answer.status} for ${url}`);
  const bytes = await answer.arrayBuffer();
  if (!new URL(url).pathname.endsWith('.glb')) return [{ id, bytes }, [bytes]];
  const parts = await readGlb(bytes);
  const buffers = parts.flatMap((part) =>
    [part.positions, part.normals, part.uvs, part.colours, part.indices].map((a) => a.buffer),
  );
  return [{ id, parts }, buffers as ArrayBuffer[]];
}

self.addEventListener('message', ({ data }: MessageEvent<Order>) => {
  deliver(data).then(
    ([delivery, buffers]) => self.postMessage(delivery, { transfer: buffers }),
    (error: unknown) => self.postMessage({ id: data.id, error: String(error) } satisfies Delivery),
  );
});
