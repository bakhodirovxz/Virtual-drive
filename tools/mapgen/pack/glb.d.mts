export function glb(
  parts: readonly {
    name: string;
    material: string;
    origin: readonly number[];
    corners: Uint8Array;
    triangles: Uint32Array;
  }[],
): Promise<Uint8Array>;
