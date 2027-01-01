"""The few small models that repeat all over town: trees, lamps, poles, lights, shelters.

One metre is one unit, the foot is at zero, and the front looks along +x (east).
"""

import numpy as np

KINDS = (
    "plane",
    "mulberry",
    "poplar",
    "fruit",
    "lamp",
    "pole",
    "signal",
    "shelter",
    "bench",
    "bin",
    "water_tower",
)
TREES = KINDS[:4]
BARK, STEEL, WOOD = (104, 84, 66), (120, 126, 130), (140, 104, 70)


class Model:
    def __init__(self) -> None:
        self.corners: list[np.ndarray] = []
        self.colours: list[np.ndarray] = []

    def add(self, corners, colour) -> None:
        corners = np.asarray(corners, float)
        self.corners.append(corners)
        self.colours.append(np.broadcast_to(colour, (len(corners), 3)).astype(np.uint8))

    def box(self, low, high, colour) -> None:
        (x0, y0, z0), (x1, y1, z1) = low, high
        p = np.array(
            [[x, y, z] for z in (z0, z1) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))]
        )
        faces = ((0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7), (3, 2, 1, 0))
        self.add([p[[a, b, c]] for f in faces for a, b, c in (f[:3], (f[0], f[2], f[3]))], colour)

    def tube(self, foot, head, r0: float, r1: float, colour, sides: int = 6) -> None:
        foot, head = np.array(foot, float), np.array(head, float)
        axis = (head - foot) / np.linalg.norm(head - foot)
        side = np.cross(axis, [0, 1, 0] if abs(axis[1]) < 0.9 else [1, 0, 0])
        side /= np.linalg.norm(side)
        turn = np.arange(sides + 1) * 2 * np.pi / sides
        ring = np.cos(turn)[:, None] * side + np.sin(turn)[:, None] * np.cross(axis, side)
        a, b = foot + ring * r0, head + ring * r1
        self.add(np.stack([a[:-1], a[1:], b[1:]], 1), colour)
        if r1 > 0:
            self.add(np.stack([a[:-1], b[1:], b[:-1]], 1), colour)
            self.add(np.stack([b[:-1], b[1:], np.broadcast_to(head, b[1:].shape)], 1), colour)

    def crown(self, centre, size, colour, seed: int, fine: bool = True) -> None:
        corners = _ball(fine)
        # Equal corners move together, so the lumpy ball stays closed.
        unique, back = np.unique(corners.reshape(-1, 3).round(6), axis=0, return_inverse=True)
        lumps = np.random.default_rng(seed).uniform(0.82, 1.12, len(unique))
        corners = (unique * lumps[:, None])[back.ravel()].reshape(-1, 3, 3)
        light = 0.82 + 0.18 * corners.mean(axis=1)[:, 2]  # darker below
        self.add(corners * size + centre, np.clip(np.array(colour) * light[:, None], 0, 255))


def _ball(fine: bool) -> np.ndarray:
    g = (1 + 5**0.5) / 2
    p = [(-1, g, 0), (1, g, 0), (-1, -g, 0), (1, -g, 0), (0, -1, g), (0, 1, g)]
    p += [(0, -1, -g), (0, 1, -g), (g, 0, -1), (g, 0, 1), (-g, 0, -1), (-g, 0, 1)]
    faces = "0b5 051 017 07a 0ab 159 5b4 ba2 a76 718 394 342 326 368 389 495 24b 62a 867 981"
    p = np.array(p) / np.hypot(1, g)
    t = np.array([[p[int(c, 16)] for c in face] for face in faces.split()])
    if not fine:
        return t
    a, b, c = t[:, 0], t[:, 1], t[:, 2]
    ab, bc, ca = (
        (u + v) / np.linalg.norm(u + v, axis=1)[:, None] for u, v in ((a, b), (b, c), (c, a))
    )
    return np.concatenate(
        [np.stack(f, 1) for f in ((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca))]
    )


def models() -> dict[str, tuple[np.ndarray, np.ndarray]]:
    """Corners [n, 3, 3] and colours [n, 3] of every model."""
    made = {name: Model() for name in KINDS}
    m = made["plane"]
    m.tube((0, 0, -0.3), (0, 0, 4.2), 0.28, 0.18, (168, 160, 140))
    m.crown((0, 0, 7), (3.3, 3.3, 3.4), (98, 132, 62), 1)
    m.crown((1.6, 0.8, 5.4), (2, 2, 1.6), (88, 122, 56), 2, fine=False)
    m = made["mulberry"]
    m.tube((0, 0, -0.3), (0, 0, 2.4), 0.24, 0.18, BARK)
    m.crown((0, 0, 4), (2.5, 2.5, 2.1), (84, 120, 52), 3)
    m = made["poplar"]
    m.tube((0, 0, -0.3), (0, 0, 2.4), 0.2, 0.15, (150, 146, 130))
    m.crown((0, 0, 8.2), (1.35, 1.35, 6.4), (104, 138, 74), 4)
    m = made["fruit"]
    m.tube((0, 0, -0.3), (0, 0, 1.5), 0.13, 0.1, BARK, sides=5)
    m.crown((0, 0, 2.7), (1.7, 1.7, 1.5), (110, 142, 66), 5, fine=False)

    m = made["lamp"]
    m.tube((0, 0, -0.3), (0, 0, 8), 0.1, 0.06, STEEL)
    m.tube((0, 0, 8), (1.6, 0, 8.3), 0.05, 0.04, STEEL, sides=4)
    m.box((1.2, -0.14, 8.2), (1.9, 0.14, 8.34), (226, 226, 214))
    m = made["pole"]
    m.tube((0, 0, -0.3), (0, 0, 8.2), 0.15, 0.1, (172, 168, 158))
    m.box((-0.06, -0.9, 7.6), (0.06, 0.9, 7.72), (110, 92, 74))
    for y in (-0.8, 0, 0.8):
        m.box((-0.05, y - 0.05, 7.72), (0.05, y + 0.05, 7.9), (222, 226, 224))
    m = made["signal"]
    m.tube((0, 0, -0.3), (0, 0, 3.5), 0.07, 0.07, STEEL)
    m.box((-0.12, -0.18, 2.5), (0.12, 0.18, 3.5), (44, 46, 48))
    for z, colour in ((3.3, (196, 48, 40)), (3, (220, 168, 46)), (2.7, (52, 168, 84))):
        m.box((0.12, -0.1, z - 0.1), (0.16, 0.1, z + 0.1), colour)
    m = made["shelter"]
    for y in (-1.6, 1.6):
        m.box((-0.65, y - 0.05, -0.3), (-0.55, y + 0.05, 2.4), STEEL)
        m.box((0.55, y - 0.05, -0.3), (0.65, y + 0.05, 2.4), STEEL)
    m.box((-0.66, -1.6, 0.3), (-0.62, 1.6, 2.1), (150, 178, 190))
    m.box((-0.85, -1.85, 2.4), (0.95, 1.85, 2.5), (78, 112, 138))
    m.box((-0.55, -1.3, 0.42), (-0.15, 1.3, 0.48), WOOD)
    m = made["bench"]
    m.box((-0.22, -0.8, 0.42), (0.22, 0.8, 0.48), WOOD)
    m.box((-0.26, -0.8, 0.55), (-0.2, 0.8, 0.9), WOOD)
    for y in (-0.6, 0.6):
        m.box((-0.2, y - 0.04, -0.2), (0.2, y + 0.04, 0.42), STEEL)
    m = made["bin"]
    m.tube((0, 0, -0.1), (0, 0, 0.8), 0.22, 0.26, (72, 104, 84))
    m = made["water_tower"]
    m.tube((0, 0, -0.5), (0, 0, 14), 1, 1, (150, 148, 142), sides=10)
    m.tube((0, 0, 14), (0, 0, 15.5), 1, 2.4, (150, 148, 142), sides=10)
    m.tube((0, 0, 15.5), (0, 0, 20), 2.4, 2.4, (164, 160, 150), sides=10)
    return {k: (np.concatenate(m.corners), np.concatenate(m.colours)) for k, m in made.items()}
