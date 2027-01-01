import type { Part } from './glb';
import type { Delivery, Order } from './tile.worker';

interface Waiting {
  worker: Worker;
  done: (delivery: Delivery) => void;
  failed: (error: Error) => void;
}

/** Hands files to a few workers and gives back what they unpacked. */
export class FileLoader {
  readonly #workers: Worker[];
  readonly #waiting = new Map<number, Waiting>();
  #next = 0;

  constructor(workers = Math.min(4, Math.max(1, navigator.hardwareConcurrency - 2))) {
    this.#workers = Array.from({ length: workers }, () => {
      const worker = new Worker(new URL('./tile.worker.ts', import.meta.url), { type: 'module' });
      worker.addEventListener('message', ({ data }: MessageEvent<Delivery>) => {
        const waiting = this.#waiting.get(data.id);
        this.#waiting.delete(data.id);
        if ('error' in data) waiting?.failed(new Error(data.error));
        else waiting?.done(data);
      });
      // Only a worker that could not start gets here; errors inside it arrive as messages.
      worker.addEventListener('error', (event) => {
        for (const [id, waiting] of this.#waiting) {
          if (waiting.worker !== worker) continue;
          this.#waiting.delete(id);
          waiting.failed(new Error(event.message || 'A worker could not start'));
        }
      });
      return worker;
    });
  }

  async parts(url: string): Promise<Part[]> {
    const delivery = await this.#order(url);
    if (!('parts' in delivery)) throw new Error(`${url} holds no meshes`);
    return delivery.parts;
  }

  async bytes(url: string): Promise<ArrayBuffer> {
    const delivery = await this.#order(url);
    if (!('bytes' in delivery)) throw new Error(`${url} holds meshes`);
    return delivery.bytes;
  }

  dispose(): void {
    for (const worker of this.#workers) worker.terminate();
    for (const { failed } of this.#waiting.values()) failed(new Error('The map was closed'));
    this.#waiting.clear();
  }

  #order(url: string): Promise<Delivery> {
    const id = this.#next++;
    const worker = this.#workers[id % this.#workers.length];
    if (!worker) return Promise.reject(new Error('No workers'));
    return new Promise((done, failed) => {
      this.#waiting.set(id, { worker, done, failed });
      worker.postMessage({ id, url } satisfies Order);
    });
  }
}
