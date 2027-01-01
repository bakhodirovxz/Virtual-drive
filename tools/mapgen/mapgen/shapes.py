"""The small models that repeat all over town: trees, lamps, poles, lights, signs, shelters.

One metre is one unit, the foot is at zero, and the front looks along +x (east). Every model
has a detailed version for close by and a light one. Trees also have a picture of the whole
tree, drawn on two crossed cards, for the far distance.
"""

from dataclasses import dataclass, field

import numpy as np

from mapgen.facades import grey

KINDS = (
    "plane",
    "mulberry",
    "poplar",
    "fruit",
    "pine",
    "bush",
    "lamp",
    "pole",
    "signal",
    "shelter",
    "bench",
    "bin",
    "water_tower",
    "sign_crossing",
    "sign_yield",
    "sign_main",
    "mast",
)
TREES = KINDS[:5]
BARK, STEEL, WOOD = (132, 112, 92), (120, 126, 130), (140, 104, 70)
# People here paint the foot of a trunk white with lime, against insects and the sun.
LIME, LIMED = (246, 244, 236), 1.2
SIZE = 512
# The textures of the models. Alpha cuts out the leaves and the corners of the signs.
SHEET = (
    "white",
    "bark",
    "bark_plane",
    *(f"leaf_{name}" for name in TREES),
    *(f"whole_{name}" for name in TREES),
    "sign_crossing",
    "sign_yield",
    "sign_main",
)
LAYER = {name: number for number, name in enumerate(SHEET)}


@dataclass(frozen=True)
class Tree:
    trunk: tuple[float, float]  # height, radius
    centre: float
    crown: tuple[float, float]  # radius sideways and upwards
    cards: tuple[int, int]  # number in the detailed and in the light version
    card: float  # size of a card of the detailed version
    leaf: tuple[int, int, int]
    length: float  # of a leaf, as part of its card
    bark: tuple[int, int, int] = BARK
    boughs: int = 5
    cone: bool = False  # narrow at the top, as a pine
    leaf_width: float = 0.42


SPECIES = {
    "plane": Tree(
        (4.6, 0.27), 7.2, (3.2, 3.5), (120, 20), 2.1, (112, 138, 62), 0.07, (188, 180, 160)
    ),
    "mulberry": Tree((2.6, 0.22), 4.1, (2.5, 2.1), (96, 17), 1.6, (86, 122, 50), 0.058),
    "poplar": Tree(
        (3.4, 0.19), 8.2, (1.25, 6.4), (96, 18), 1.7, (118, 146, 78), 0.046, (172, 168, 152)
    ),
    "fruit": Tree((1.5, 0.12), 2.7, (1.7, 1.5), (64, 13), 1.15, (118, 146, 66), 0.055, boughs=4),
    "pine": Tree(
        (2.2, 0.16),
        4.6,
        (1.7, 3.5),
        (92, 20),
        1.35,
        (82, 112, 74),
        0.1,
        boughs=0,
        cone=True,
        leaf_width=0.1,
    ),
    "bush": Tree((0.2, 0.05), 0.65, (0.8, 0.75), (22, 7), 0.9, (84, 116, 54), 0.06, boughs=0),
}


@dataclass
class Model:
    corners: list[np.ndarray] = field(default_factory=list)  # [n, 3, 3] east, north, up
    normals: list[np.ndarray] = field(default_factory=list)  # [n, 3, 3]
    uvs: list[np.ndarray] = field(default_factory=list)  # [n, 3, 2]
    layers: list[np.ndarray] = field(default_factory=list)
    tints: list[np.ndarray] = field(default_factory=list)  # [n, 3, 3]

    def add(self, corners, tint, layer="white", uvs=None, normals=None) -> None:
        corners = np.asarray(corners, float)
        n = len(corners)
        if normals is None:
            normals = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
            normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-12)
            normals = np.repeat(normals[:, None], 3, axis=1)
        self.corners.append(corners)
        self.normals.append(normals)
        self.uvs.append(np.full((n, 3, 2), 0.5) if uvs is None else np.asarray(uvs, float))
        self.layers.append(np.full(n, LAYER[layer], np.uint8))
        self.tints.append(np.broadcast_to(np.asarray(tint, float), (n, 3, 3)))

    def box(self, low, high, colour) -> None:
        (x0, y0, z0), (x1, y1, z1) = low, high
        p = np.array(
            [[x, y, z] for z in (z0, z1) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
        )
        faces = ((0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7), (3, 2, 1, 0))
        self.add([p[[a, b, c]] for f in faces for a, b, c in (f[:3], (f[0], f[2], f[3]))], colour)

    def tube(self, foot, head, r0: float, r1: float, colour, sides=6, layer="white") -> None:
        """A round bar with smooth sides."""
        foot, head = np.array(foot, float), np.array(head, float)
        axis = (head - foot) / np.linalg.norm(head - foot)
        side = np.cross(axis, [0, 1, 0] if abs(axis[1]) < 0.9 else [1, 0, 0])
        side /= np.linalg.norm(side)
        turn = np.arange(sides + 1) * 2 * np.pi / sides
        ring = np.cos(turn)[:, None] * side + np.sin(turn)[:, None] * np.cross(axis, side)
        a, b = foot + ring * r0, head + ring * r1
        u, high = np.arange(sides + 1) / sides, np.linalg.norm(head - foot) / 2
        ta, tb = np.column_stack([u, u * 0]), np.column_stack([u, u * 0 + high])
        n = ring
        for pick in (
            ((a[:-1], ta[:-1], n[:-1]), (a[1:], ta[1:], n[1:]), (b[1:], tb[1:], n[1:])),
            ((a[:-1], ta[:-1], n[:-1]), (b[1:], tb[1:], n[1:]), (b[:-1], tb[:-1], n[:-1])),
        ):
            corners, uvs, normals = (np.stack(x, 1) for x in zip(*pick, strict=True))
            self.add(corners, colour, layer, uvs, normals)
        if layer == "white":
            self.add(np.stack([b[:-1], b[1:], np.broadcast_to(head, b[1:].shape)], 1), colour)

    def card(self, middle, right, up, tint, layer, normals) -> None:
        """A flat picture. right and up reach from its middle to its edges."""
        p = [middle - right - up, middle + right - up, middle + right + up, middle - right + up]
        t = [(0, 0), (1, 0), (1, 1), (0, 1)]
        order = ((0, 1, 2), (0, 2, 3))
        self.add(
            [[p[i] for i in f] for f in order],
            [[tint[i] for i in f] for f in order],
            layer,
            [[t[i] for i in f] for f in order],
            np.array([[normals[i] for i in f] for f in order]),
        )

    def joined(self) -> dict[str, np.ndarray]:
        names = ("corners", "normals", "uvs", "layers", "tints")
        return {name: np.concatenate(getattr(self, name)) for name in names}


def _tree(name: str, far: bool) -> Model:
    """Leaves are cards turned in all directions around the boughs."""
    kind, m = SPECIES[name], Model()
    random = np.random.default_rng(list(SPECIES).index(name) + 20)
    high, thick = kind.trunk
    wide, tall = kind.crown
    sides = 4 if far else 8
    bark = "bark_plane" if name in ("plane", "poplar") else "bark"
    if name == "bush":
        m.tube((0, 0, -0.3), (0, 0, high), thick, thick * 0.6, kind.bark, sides, bark)
    else:
        white = thick * (1 - 0.4 * LIMED / high)
        m.tube((0, 0, -0.3), (0, 0, LIMED), thick, white, LIME, sides, bark)
        m.tube((0, 0, LIMED), (0, 0, high), white, thick * 0.6, kind.bark, sides, bark)
    if not far:
        top = (0, 0, min(kind.centre + tall * 0.5, high * 2.1))
        if kind.boughs or kind.cone:
            m.tube((0, 0, high), top, thick * 0.6, thick * 0.15, kind.bark, 5, bark)
        for i in range(kind.boughs):
            turn = i * 2.4 + random.uniform(-0.3, 0.3)
            out = wide * random.uniform(0.55, 0.75)
            rise = kind.centre - high + tall * random.uniform(-0.15, 0.35)
            end = (np.cos(turn) * out, np.sin(turn) * out, high + max(rise, 0.3))
            foot = (0, 0, high * random.uniform(0.72, 0.98))
            m.tube(foot, end, thick * 0.42, thick * 0.1, kind.bark, 4, bark)
    count = kind.cards[far]
    half = min(kind.card * 1.15, wide * 0.75) if far else kind.card / 2
    size = np.array([wide, wide, tall])
    leaf = "leaf_mulberry" if name == "bush" else f"leaf_{name}"
    for i in range(count):
        # Evenly spread directions, as seeds on a sunflower.
        z = 1 - 2 * (i + 0.5) / count
        flat, turn = np.sqrt(1 - z * z), i * 2.39996
        way = np.array([np.cos(turn) * flat, np.sin(turn) * flat, z])
        depth = random.uniform(0.45, 0.9) if not far else 0.55
        middle = way * size * depth
        if kind.cone:  # evenly from the wide lower boughs to the tip
            rise = 1 - 2 * np.sqrt((i + 0.5) / count)
            out = (1 - rise) / 2 * wide * (0.55 if far else random.uniform(0.5, 1))
            middle = np.array([np.cos(turn) * out, np.sin(turn) * out, rise * tall * 0.9])
        facing = way + random.normal(0, 0.45, 3)
        facing /= np.linalg.norm(facing)
        right = np.cross([0, 0, 1], facing)
        right = (
            right / np.linalg.norm(right) if np.linalg.norm(right) > 0.1 else np.array([1, 0, 0])
        )
        up = np.cross(facing, right)
        spin = random.uniform(-0.6, 0.6)
        right, up = (
            right * np.cos(spin) + up * np.sin(spin),
            up * np.cos(spin) - right * np.sin(spin),
        )
        reach = half * random.uniform(0.85, 1.15)
        ends = [
            middle + (a * right + b * up) * reach for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))
        ]
        # Lit as one round crown, and darker inside and below.
        normals = [e / size + (0, 0, 0.35) for e in ends]
        normals = [n / np.linalg.norm(n) for n in normals]
        tone = random.uniform(0.88, 1.08)
        tint = []
        for e in ends:
            p = e / size
            light = 0.5 + 0.3 * min(np.linalg.norm(p), 1.1) + 0.2 * np.clip(p[2], -1, 1)
            tint.append(np.clip(np.full(3, 255 * tone * light), 0, 255))
        m.card(middle + (0, 0, kind.centre), right * reach, up * reach, tint, leaf, normals)
    return m


def whole_size(name: str) -> tuple[float, float]:
    """Width and height in metres of the picture of a whole tree."""
    kind = SPECIES[name]
    wide = kind.crown[0] * 1.2 + kind.card / 4
    return 2 * wide, kind.centre + kind.crown[1] * 1.06 + kind.card / 4


def crossed_cards(name: str) -> Model:
    m = Model()
    wide, high = whole_size(name)
    for right in (np.array([wide / 2, 0, 0]), np.array([0, wide / 2, 0])):
        up = np.array([0, 0, high / 2])
        normals = [(s * right / wide + (0, 0, 0.8)) for s in (-1, 1, 1, -1)]
        normals = [n / np.linalg.norm(n) for n in normals]
        m.card(up, right, up, [(255, 255, 255)] * 4, f"whole_{name}", normals)
    return m


def _lamp(far: bool) -> Model:
    m, sides = Model(), 3 if far else 8
    if not far:
        m.tube((0, 0, -0.2), (0, 0, 0.9), 0.15, 0.13, (104, 110, 114), sides)
    m.tube((0, 0, -0.3), (0, 0, 8), 0.1, 0.06, STEEL, sides)
    m.tube((0, 0, 8), (1.5, 0, 8.35), 0.05, 0.04, STEEL, 3 if far else 5)
    m.box((1.2, -0.15, 8.28), (1.95, 0.15, 8.42), (150, 154, 156))
    if not far:
        m.box((1.28, -0.11, 8.24), (1.88, 0.11, 8.28), (250, 246, 226))
    return m


def _pole(far: bool) -> Model:
    m = Model()
    m.tube((0, 0, -0.3), (0, 0, 8.2), 0.16, 0.1, (176, 172, 162), 3 if far else 8)
    m.box((-0.06, -0.9, 7.6), (0.06, 0.9, 7.72), (120, 102, 84))
    if not far:
        for y in (-0.8, 0, 0.8):
            m.tube((0, y, 7.72), (0, y, 7.94), 0.05, 0.035, (226, 230, 228), 5)
        m.box((-0.09, -0.17, 2.2), (0.15, 0.17, 2.7), (168, 172, 172))  # meter box
    return m


def _mast(far: bool) -> Model:
    """Holds the wire over a railway. The track lies in front of it."""
    m, grey_ = Model(), (172, 168, 158)
    m.tube((0, 0, -0.5), (0, 0, 8), 0.2, 0.14, grey_, 3 if far else 8)
    m.box((0, -0.03, 6.9), (3.0, 0.03, 6.98), (96, 98, 100))
    if not far:
        m.tube((0, 0, 7.8), (2.6, 0, 6.98), 0.02, 0.02, (96, 98, 100), 4)
        m.tube((0.2, 0, 6.0), (2.9, 0, 5.95), 0.025, 0.025, (96, 98, 100), 4)
        m.tube((0.25, 0, 6.9), (0.5, 0, 6.9), 0.07, 0.07, (120, 78, 60), 6)
    return m


def _signal(far: bool) -> Model:
    m = Model()
    m.tube((0, 0, -0.3), (0, 0, 3.6), 0.07, 0.07, STEEL, 3 if far else 8)
    m.box((-0.12, -0.18, 2.5), (0.12, 0.18, 3.55), (44, 46, 48))
    for z, colour in ((3.32, (214, 52, 42)), (3.02, (226, 172, 48)), (2.72, (56, 176, 88))):
        if far:
            m.box((0.12, -0.1, z - 0.1), (0.24, 0.1, z + 0.1), colour)  # as deep as the hood
            continue
        m.tube((0.1, 0, z), (0.14, 0, z), 0.12, 0.12, colour, 10)
        m.box((0.12, -0.14, z + 0.12), (0.32, 0.14, z + 0.14), (40, 42, 44))
    return m


def _shelter(far: bool) -> Model:
    m = Model()
    for y in (-1.6, 1.6):
        m.box((-0.65, y - 0.05, -0.3), (-0.55, y + 0.05, 2.4), STEEL)
        m.box((0.55, y - 0.05, -0.3), (0.65, y + 0.05, 2.4), STEEL)
    m.box((-0.66, -1.6, 0.3), (-0.62, 1.6, 2.1), (150, 178, 190))
    m.box((-0.85, -1.85, 2.4), (0.95, 1.85, 2.5), (78, 112, 138))
    m.box((-0.55, -1.3, 0.42), (-0.15, 1.3, 0.48), WOOD)
    if not far:
        m.box((0.9, -1.85, 2.36), (0.98, 1.85, 2.66), (214, 218, 216))
        for y in (-0.8, 0, 0.8):
            m.box((-0.68, y - 0.03, 0.3), (-0.6, y + 0.03, 2.4), (98, 106, 112))
        for y in (-1, 1):
            m.box((-0.5, y - 0.03, -0.2), (-0.2, y + 0.03, 0.42), (98, 106, 112))
    return m


def _bench(far: bool) -> Model:
    m = Model()
    if far:
        m.box((-0.22, -0.8, 0.42), (0.22, 0.8, 0.48), WOOD)
        m.box((-0.27, -0.8, 0.58), (-0.23, 0.8, 0.86), WOOD)
        m.box((-0.2, -0.6, -0.2), (0.18, 0.6, 0.42), (70, 74, 76))
        return m
    for i in range(4):
        m.box((-0.22 + i * 0.115, -0.8, 0.42), (-0.13 + i * 0.115, 0.8, 0.46), WOOD)
    for z in (0.58, 0.74):
        m.box((-0.27, -0.8, z), (-0.23, 0.8, z + 0.12), WOOD)
    for y in (-0.6, 0.6):
        m.box((-0.2, y - 0.03, -0.2), (-0.15, y + 0.03, 0.42), (70, 74, 76))
        m.box((0.13, y - 0.03, -0.2), (0.18, y + 0.03, 0.42), (70, 74, 76))
        m.box((-0.23, y - 0.03, 0.4), (-0.19, y + 0.03, 0.9), (70, 74, 76))
    return m


def _bin(far: bool) -> Model:
    m = Model()
    m.tube((0, 0, -0.1), (0, 0, 0.8), 0.22, 0.26, (72, 104, 84), 4 if far else 10)
    return m


def _water_tower(far: bool) -> Model:
    m, sides = Model(), 8 if far else 18
    m.tube((0, 0, -0.5), (0, 0, 14), 1, 1, (160, 158, 152), sides)
    m.tube((0, 0, 14), (0, 0, 15.5), 1, 2.4, (150, 148, 142), sides)
    m.tube((0, 0, 15.5), (0, 0, 20), 2.4, 2.4, (170, 166, 156), sides)
    m.tube((0, 0, 20), (0, 0, 20.9), 2.5, 0.3, (132, 128, 122), sides)
    if not far:
        for z in np.arange(0.5, 15.5, 0.5):
            m.box((1, -0.22, z), (1.25, 0.22, z + 0.05), STEEL)
        for z in (16, 17.5, 19.2):
            m.tube((0, 0, z), (0, 0, z + 0.12), 2.46, 2.46, (122, 118, 110), sides)
    return m


def _sign(name: str, far: bool) -> Model:
    m = Model()
    m.tube((0, 0, -0.3), (0, 0, 2.9), 0.035, 0.035, (150, 154, 156), 3 if far else 6)
    right, up = np.array([0, 0.36, 0]), np.array([0, 0, 0.36])
    white = [(255, 255, 255)] * 4
    m.card(np.array([0.05, 0, 2.55]), right, up, white, name, [(1, 0, 0)] * 4)
    if not far:
        grey = [(120, 124, 126)] * 4
        m.card(np.array([0.03, 0, 2.55]), -right, up, grey, name, [(-1, 0, 0)] * 4)
    return m


def models() -> dict[str, tuple[Model, Model]]:
    """The detailed and the light version of every kind."""
    drawn = {
        "lamp": _lamp,
        "pole": _pole,
        "mast": _mast,
        "signal": _signal,
        "shelter": _shelter,
        "bench": _bench,
        "bin": _bin,
        "water_tower": _water_tower,
    }
    made = {}
    for name in KINDS:
        if name in SPECIES:
            made[name] = (_tree(name, False), _tree(name, True))
        elif name in drawn:
            made[name] = (drawn[name](False), drawn[name](True))
        else:
            made[name] = (_sign(name, False), _sign(name, True))
    return made


def _leaves(pixels: np.ndarray, places, lengths, turns, colours, wide: float = 0.42) -> None:
    """Pointed ovals, later ones on top."""
    size = len(pixels)
    for (x, y), length, turn, colour in zip(places, lengths, turns, colours, strict=True):
        reach = int(length) + 2
        x0, x1 = max(0, int(x) - reach), min(size, int(x) + reach + 1)
        y0, y1 = max(0, int(y) - reach), min(size, int(y) + reach + 1)
        if x0 >= x1 or y0 >= y1:
            continue
        dy, dx = np.mgrid[y0:y1, x0:x1].astype(float)
        dx, dy = dx - x, dy - y
        along = (dx * np.cos(turn) + dy * np.sin(turn)) / length
        across = (dy * np.cos(turn) - dx * np.sin(turn)) / length
        inside = np.abs(across) < wide * (1 - along * along)
        vein = np.abs(across) < 0.05
        part = pixels[y0:y1, x0:x1]
        lit = colour * (1 + 0.16 * np.sign(across) + 0.12 * vein)[..., None]
        part[inside, :3] = lit[inside]
        part[inside, 3] = 255


def _draw(name: str) -> np.ndarray:
    random = np.random.default_rng(SHEET.index(name) + 100)
    pixels = np.zeros((SIZE, SIZE, 4))
    y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE
    y = 1 - y
    if name == "white":
        pixels[:] = 255
    elif name.startswith("bark"):
        pixels[..., :3] = grey("bark_brown_02" if name == "bark" else "japanese_sycamore", 222, 0.9)
        pixels[..., 3] = 255
    elif name.startswith("leaf_"):
        kind = SPECIES[name.removeprefix("leaf_")]
        colour = np.array(kind.leaf, float)
        pixels[..., :3] = colour * 0.8  # the same green behind the cut-out, or edges go dark
        count = int(1.35 / kind.length**2 * (0.42 / kind.leaf_width) ** 0.9)
        turn = random.uniform(0, 2 * np.pi, count)
        far = np.sqrt(random.uniform(0, 1, count)) * (0.49 - kind.length * 0.8)
        places = np.column_stack([0.5 + np.cos(turn) * far, 0.5 + np.sin(turn) * far]) * SIZE
        tones = (
            random.uniform(0.72, 1.3, (count, 1)) * (0.8 + 0.35 * np.arange(count) / count)[:, None]
        )
        tones = tones * (1 + random.normal(0, 0.05, (count, 3)))
        lengths = kind.length * SIZE * random.uniform(0.75, 1.15, count)
        _leaves(
            pixels,
            places,
            lengths,
            turn + random.normal(0, 0.8, count),
            colour * tones,
            kind.leaf_width,
        )
    elif name.startswith("whole_"):
        key = name.removeprefix("whole_")
        kind, (wide, high) = SPECIES[key], whole_size(key)
        colour = np.array(kind.leaf, float)
        pixels[..., :3] = colour * 0.6
        trunk = np.abs(x - 0.5) * wide < kind.trunk[1] * 1.3
        pixels[trunk & (y * high < kind.centre)] = (*(0.7 * np.array(kind.bark)), 255)
        pixels[trunk & (y * high < LIMED)] = (*(0.85 * np.array(LIME)), 255)
        # Leaves sit in clumps, each lit from above, which gives the crown depth.
        clumps, each = 46, 34
        turn = np.arange(clumps) * 2.39996
        far = np.sqrt((np.arange(clumps) + 0.5) / clumps) * 0.84
        order = np.argsort(-far + random.uniform(-0.3, 0.3, clumps))
        middle = np.column_stack([np.cos(turn) * far, np.sin(turn) * far])[order]
        spread = random.normal(0, 0.085, (clumps, each, 2)) * (1.25, 1)
        spread = spread[np.arange(clumps)[:, None], np.argsort(spread[..., 1], axis=1)]
        at = (middle[:, None] + spread).reshape(-1, 2)
        if kind.cone:
            at[:, 0] *= (1.1 - at[:, 1]) / 2 * 1.3
        light = 0.72 + 0.16 * at[:, 1] + 1.3 * spread[..., 1].ravel()
        light = np.clip(light, 0.42, 1.15) * random.uniform(0.85, 1.12, len(at))
        places = np.column_stack(
            [
                0.5 + at[:, 0] * kind.crown[0] * 1.05 / wide,
                1 - (kind.centre + at[:, 1] * kind.crown[1] * 1.02) / high,
            ]
        )
        lengths = 0.2 / wide * SIZE * random.uniform(0.8, 1.3, len(at))
        turns = random.uniform(0, 2 * np.pi, len(at))
        _leaves(pixels, places * SIZE, lengths, turns, colour * light[:, None], 0.6)
    elif name == "sign_yield":  # a white triangle on its tip, with a red border
        for inset, colour in ((0.02, (196, 34, 40)), (0.15, (244, 244, 240))):
            inside = (y < 0.95 - inset / 2) & (np.abs(x - 0.5) * 1.72 < y - 0.06 - inset)
            pixels[inside] = (*colour, 255)
    elif name == "sign_main":  # a yellow square on its tip, with a white border
        away = np.abs(x - 0.5) + np.abs(y - 0.5)
        for limit, colour in (
            (0.49, (60, 60, 60)),
            (0.475, (244, 244, 240)),
            (0.35, (244, 190, 40)),
        ):
            pixels[away < limit] = (*colour, 255)
    elif name == "sign_crossing":  # a walker in a white triangle on a blue square
        pixels[:] = (26, 88, 168, 255)
        pixels[(y > 0.14) & (np.abs(x - 0.5) * 1.15 < (0.9 - y) * 0.66)] = (244, 244, 240, 255)
        ink = (26, 26, 28, 255)
        pixels[(x - 0.5) ** 2 + (y - 0.66) ** 2 < 0.036**2] = ink
        for (x0, y0), (x1, y1), thick in (
            ((0.5, 0.61), (0.49, 0.43), 0.032),
            ((0.49, 0.43), (0.57, 0.24), 0.022),
            ((0.49, 0.43), (0.41, 0.24), 0.022),
            ((0.5, 0.58), (0.59, 0.47), 0.016),
            ((0.5, 0.58), (0.42, 0.46), 0.016),
        ):
            dx, dy = x1 - x0, y1 - y0
            t = np.clip(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy), 0, 1)
            pixels[(x - x0 - t * dx) ** 2 + (y - y0 - t * dy) ** 2 < thick**2] = ink
        for i in range(5):
            stripe = (np.abs(x - 0.29 - i * 0.105) < 0.03) & (y > 0.16) & (y < 0.21)
            pixels[stripe] = ink
    return np.clip(np.round(pixels), 0, 255).astype(np.uint8)


def sheets() -> np.ndarray:
    return np.stack([_draw(name) for name in SHEET])
