//! Reads `collision.bin`, the solid shape of one map tile. `tools/mapgen/mapgen/collision.py`
//! writes it and describes every field. The game server reads the same files.

use crate::surface::Surface;
use rapier3d::geometry::Array2;
use rapier3d::prelude::*;
use std::collections::BTreeMap;
use std::fmt;

/// Metres for one step of a stored number: east, up, south.
const STEPS: [f32; 3] = [1.0 / 64.0, 1.0 / 512.0, 1.0 / 64.0];
const HEADER: usize = 24;
/// More ground points than any real tile has, so a broken file cannot exhaust memory.
const MAX_GRID: usize = 1025;

/// Why a tile was refused. A file comes over the network, so it may hold anything.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TileError {
    NotATile,
    WrongLength,
    BadNumber,
}

impl fmt::Display for TileError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::NotATile => "not a collision tile",
            Self::WrongLength => "the collision tile is cut short or too long",
            Self::BadNumber => "the collision tile holds an impossible number",
        })
    }
}

impl std::error::Error for TileError {}

/// Takes the file apart from front to back.
struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn take(&mut self, count: usize, size: usize) -> Result<&'a [u8], TileError> {
        let length = count.checked_mul(size).ok_or(TileError::WrongLength)?;
        let (taken, rest) = self
            .0
            .split_at_checked(length)
            .ok_or(TileError::WrongLength)?;
        self.0 = rest;
        Ok(taken)
    }

    fn i16s(&mut self, count: usize) -> Result<Vec<i16>, TileError> {
        let bytes = self.take(count, 2)?;
        Ok(bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&b| i16::from_le_bytes(b))
            .collect())
    }
}

fn place(steps: [i16; 3]) -> Vector {
    Vector::new(
        f32::from(steps[0]) * STEPS[0],
        f32::from(steps[1]) * STEPS[1],
        f32::from(steps[2]) * STEPS[2],
    )
}

/// Side of the squares that the meshes of a tile are cut into, in metres.
const BLOCK: f32 = 125.0;

/// A tile on its way into the physics. Building all of it takes longer than one frame, so it
/// is done piece by piece.
pub(crate) struct Parts {
    origin: Vector,
    ground: Option<Collider>,
    corners: Vec<Vector>,
    meshes: Vec<(u8, f32, Vec<[u32; 3]>)>,
    posts: Vec<i16>,
}

/// Checks a file and sorts its triangles. `surfaces` holds one entry for each surface in the
/// order of the map's manifest, and one more for the open ground.
pub(crate) fn parts(file: &[u8], origin: Vector, known: &[Surface]) -> Result<Parts, TileError> {
    let mut reader = Reader(file);
    let header = reader.take(1, HEADER)?;
    if &header[..4] != b"TCO1" {
        return Err(TileError::NotATile);
    }
    let word = |i: usize| [header[i], header[i + 1], header[i + 2], header[i + 3]];
    let count = |i: usize| u32::from_le_bytes(word(i)) as usize;
    let (grid, corner_count, triangle_count, post_count) =
        (count(4), count(8), count(12), count(16));
    let spacing = f32::from_le_bytes(word(20));
    if !(2..=MAX_GRID).contains(&grid) || !(spacing > 0.0 && spacing <= 100.0) {
        return Err(TileError::BadNumber);
    }

    let heights = reader.i16s(grid * grid)?;
    let corners: Vec<Vector> = reader
        .i16s(corner_count.checked_mul(3).ok_or(TileError::WrongLength)?)?
        .as_chunks::<3>()
        .0
        .iter()
        .map(|&steps| place(steps))
        .collect();
    let wide = corner_count > 65536;
    let triangles: Vec<[u32; 3]> = reader
        .take(triangle_count, if wide { 12 } else { 6 })?
        .chunks_exact(if wide { 12 } else { 6 })
        .map(|t| {
            std::array::from_fn(|i| {
                if wide {
                    u32::from_le_bytes([t[i * 4], t[i * 4 + 1], t[i * 4 + 2], t[i * 4 + 3]])
                } else {
                    u32::from(u16::from_le_bytes([t[i * 2], t[i * 2 + 1]]))
                }
            })
        })
        .collect();
    let posts = reader.i16s(post_count.checked_mul(5).ok_or(TileError::WrongLength)?)?;
    let surfaces = reader.take(triangle_count, 1)?;
    if !reader.0.is_empty() {
        return Err(TileError::WrongLength);
    }
    let Some((open_ground, known)) = known.split_last() else {
        return Err(TileError::BadNumber);
    };
    if triangles
        .iter()
        .flatten()
        .any(|&c| c as usize >= corner_count)
        || surfaces.iter().any(|&s| usize::from(s) >= known.len())
    {
        return Err(TileError::BadNumber);
    }

    // Rows go from north to south and columns from west to east, in the file and here.
    let heights = Array2::from_fn(grid, grid, |row, column| {
        f32::from(heights[row * grid + column]) * STEPS[1]
    });
    let size = spacing * (grid - 1) as f32;
    let ground = ColliderBuilder::heightfield_with_flags(
        heights,
        Vector::new(size, 1.0, size),
        HeightFieldFlags::FIX_INTERNAL_EDGES,
    )
    .translation(origin)
    .friction(open_ground.friction)
    .user_data(known.len() as u128)
    .build();
    if posts
        .as_chunks::<5>()
        .0
        .iter()
        .any(|&[.., radius, height]| radius <= 0 || height <= 0)
    {
        return Err(TileError::BadNumber);
    }
    // One mesh for each surface, because a collider has one friction, and for each block.
    let mut meshes = BTreeMap::<_, Vec<[u32; 3]>>::new();
    for (&triangle, &surface) in triangles.iter().zip(surfaces) {
        let [a, b, c] = triangle.map(|i| corners[i as usize]);
        let block = |sum: f32| (sum / 3.0 / BLOCK).floor() as i32;
        let key = (surface, block(a.x + b.x + c.x), block(a.z + b.z + c.z));
        meshes.entry(key).or_default().push(triangle);
    }
    Ok(Parts {
        origin,
        ground: Some(ground),
        corners,
        meshes: meshes
            .into_iter()
            .map(|((surface, ..), own)| (surface, known[usize::from(surface)].friction, own))
            .collect(),
        posts,
    })
}

impl Parts {
    /// Builds one mesh, or everything else when no mesh is left. Returns `false` when done.
    pub(crate) fn build_next(&mut self, made: &mut Vec<Collider>) -> bool {
        if let Some((surface, friction, triangles)) = self.meshes.pop() {
            let (corners, triangles) = compact(&self.corners, triangles);
            // Without the first flag a box stumbles over the seams between flat triangles.
            let flags =
                TriMeshFlags::FIX_INTERNAL_EDGES | TriMeshFlags::DELETE_DEGENERATE_TRIANGLES;
            // It fails only when every triangle was degenerate, and then nothing is missing.
            if let Ok(mesh) = ColliderBuilder::trimesh_with_flags(corners, triangles, flags) {
                let mesh = mesh.translation(self.origin).friction(friction);
                made.push(mesh.user_data(u128::from(surface)).build());
            }
            return true;
        }
        for &[x, y, z, radius, height] in std::mem::take(&mut self.posts).as_chunks::<5>().0 {
            let (radius, height) = (f32::from(radius) / 100.0, f32::from(height) / 100.0);
            let middle = self.origin + place([x, y, z]) + Vector::new(0.0, height / 2.0, 0.0);
            let cylinder = ColliderBuilder::cylinder(height / 2.0, radius);
            made.push(cylinder.translation(middle).build());
        }
        made.extend(self.ground.take());
        false
    }
}

/// Keeps only the corners that these triangles use.
fn compact(corners: &[Vector], mut triangles: Vec<[u32; 3]>) -> (Vec<Vector>, Vec<[u32; 3]>) {
    let mut renumbered = vec![u32::MAX; corners.len()];
    let mut kept = Vec::new();
    for corner in triangles.iter_mut().flatten() {
        let number = &mut renumbered[*corner as usize];
        if *number == u32::MAX {
            *number = kept.len() as u32;
            kept.push(corners[*corner as usize]);
        }
        *corner = *number;
    }
    (kept, triangles)
}
