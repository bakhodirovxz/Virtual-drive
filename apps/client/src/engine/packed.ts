/** Lists of numbers by name, as `pack` in tools/assets/source.mjs writes them. */
export interface Packed<Facts> {
  facts: Facts;
  lists: ReadonlyMap<string, NumberList>;
}

const KINDS = { Float32Array, Int16Array, Uint16Array, Int8Array, Uint8Array };
export type NumberList = InstanceType<(typeof KINDS)[keyof typeof KINDS]>;

interface Header<Facts> {
  facts: Facts;
  lists: Record<string, [kind: keyof typeof KINDS, from: number, length: number]>;
}

export function unpack<Facts>(file: ArrayBuffer): Packed<Facts> {
  const size = new DataView(file).getUint32(0, true);
  const text = new TextDecoder().decode(new Uint8Array(file, 4, size));
  const header = JSON.parse(text) as Header<Facts>;
  const lists = new Map<string, NumberList>();
  for (const [name, [kind, from, length]] of Object.entries(header.lists))
    lists.set(name, new KINDS[kind](file, 4 + size + from, length));
  return { facts: header.facts, lists };
}

export async function loadPacked<Facts>(url: string): Promise<Packed<Facts>> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return unpack(await response.arrayBuffer());
}
