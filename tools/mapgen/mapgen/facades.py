"""Draws the wall and roof textures. Nothing here comes from a photo or another project.

Every texture is one floor high and one window wide and repeats in both directions. The
colours are light, because the building's own colour is multiplied in where alpha is 1.
"""

import warnings
from pathlib import Path

import numpy as np
import rasterio
from rasterio.errors import NotGeoreferencedWarning

SIZE = 256
SHEET = (
    "blank_plaster",
    "blank_brick",
    "blank_panel",
    "window_house",
    "window_brick",
    "window_panel",
    "window_new",
    "window_school",
    "window_factory",
    "entrance_brick",
    "entrance_panel",
    "shopfront",
    "shutter",
    "gate",
    "slate",
    "metal",
    "bitumen",
)
GLASS, FRAME, DARK = (70, 88, 102), (238, 238, 234), (52, 48, 44)


class Sheet:
    def __init__(self, name: str) -> None:
        self.random = np.random.default_rng(SHEET.index(name) + 1)
        self.pixels = np.full((SIZE, SIZE, 4), 255.0)

    def rect(self, x0, y0, x1, y1, colour, tinted=False) -> None:
        """Fills a part given from 0 to 1, with y going up from the floor."""
        x0, x1 = (round(v * SIZE) for v in (x0, x1))
        top, bottom = round((1 - y1) * SIZE), round((1 - y0) * SIZE)
        self.pixels[top:bottom, x0:x1] = (*colour, 255 if tinted else 0)

    def noise(self, strength: float, grain: int = 1) -> None:
        small = self.random.normal(0, strength, (SIZE // grain, SIZE // grain))
        self.pixels[..., :3] += np.kron(small, np.ones((grain, grain)))[..., None]

    def window(self, x0, y0, x1, y1, columns=2, transom=0.7) -> None:
        edge = 0.014
        self.rect(x0 - 0.02, y0 - 0.035, x1 + 0.02, y0 - 0.005, (205, 200, 190))  # sill
        self.rect(x0 - edge, y0 - edge, x1 + edge, y1 + edge, FRAME)
        wide, high = (x1 - x0) / columns, y1 - y0
        for i in range(columns):
            a, b = x0 + i * wide + edge / 2, x0 + (i + 1) * wide - edge / 2
            shade = tuple(c + 9 * i for c in GLASS)
            split = y0 + high * transom
            self.rect(a, y0, b, split - edge / 2, shade)
            self.rect(a, split + edge / 2, b, y1, tuple(c + 16 for c in shade))

    def bricks(self, rows=32, columns=12) -> None:
        y, x = np.mgrid[0:SIZE, 0:SIZE]
        row = y * rows // SIZE
        shifted = (x + (row % 2) * SIZE // columns // 2) % SIZE
        joint = (y * rows % SIZE < rows) | (shifted * columns % SIZE < columns)
        column = shifted * columns // SIZE
        tone = self.random.normal(0, 9, (rows, columns))[row, column]
        self.pixels[..., :3] += np.where(joint, -26, tone)[..., None]

    def panel_joints(self) -> None:
        for box in ((0, 0, 1, 0.014), (0, 0, 0.012, 1)):
            self.rect(*box, (176, 176, 172), tinted=True)


def _draw(name: str) -> np.ndarray:
    s = Sheet(name)
    if name == "blank_brick":
        s.bricks()
    elif name == "blank_panel":
        s.panel_joints()
    elif name == "window_house":
        s.rect(0.22, 0.24, 0.78, 0.84, (222, 222, 218), tinted=True)
        s.window(0.27, 0.3, 0.73, 0.78)
    elif name == "window_brick":
        s.bricks()
        s.window(0.28, 0.3, 0.74, 0.8, columns=2)
    elif name == "window_panel":
        s.panel_joints()
        s.window(0.24, 0.3, 0.76, 0.8, columns=3)
    elif name == "window_new":
        s.rect(0, 0, 1, 0.05, (214, 208, 198), tinted=True)
        s.window(0.18, 0.16, 0.82, 0.84, columns=2, transom=0.98)
        s.rect(0.18, 0.16, 0.82, 0.2, (120, 122, 124))
    elif name == "window_school":
        s.window(0.12, 0.28, 0.88, 0.84, columns=3)
    elif name == "window_factory":
        for i in range(4):
            s.window(0.06 + i * 0.23, 0.55, 0.25 + i * 0.23, 0.82, columns=3, transom=0.5)
    elif name == "entrance_brick":
        s.bricks()
        s.window(0.28, 0.3, 0.74, 0.8, columns=2)
        s.rect(0, 0, 1, 0.16, (168, 164, 158))  # plinth
    elif name == "entrance_panel":
        s.panel_joints()
        s.window(0.24, 0.3, 0.76, 0.8, columns=3)
        s.rect(0, 0, 1, 0.16, (150, 150, 148))
    elif name == "shopfront":
        s.rect(0, 0.74, 1, 0.93, (186, 92, 62))  # a sign without any text or logo
        s.rect(0, 0.72, 1, 0.74, (90, 84, 78))
        s.rect(0.05, 0.06, 0.95, 0.7, FRAME)
        s.rect(0.07, 0.14, 0.6, 0.68, GLASS)
        s.rect(0.63, 0.06, 0.93, 0.68, tuple(c + 14 for c in GLASS))
        s.rect(0, 0, 1, 0.06, (150, 146, 140))
    elif name == "shutter":
        for i in range(24):
            shade = 176 if i % 2 else 198
            s.rect(0.08, i * 0.032, 0.92, (i + 1) * 0.032, (shade - 30, shade - 8, shade))
        s.rect(0, 0.78, 1, 0.86, (96, 120, 150))
    elif name == "gate":
        s.rect(0, 0, 1, 1, (236, 236, 236), tinted=True)
        for x in (0.02, 0.48, 0.52, 0.96):
            s.rect(x, 0, x + 0.02, 1, (150, 150, 150), tinted=True)
        for side in (0.08, 0.58):
            for y in (0.1, 0.56):
                s.rect(side, y, side + 0.34, y + 0.34, (200, 200, 200), tinted=True)
                s.rect(side + 0.05, y + 0.05, side + 0.29, y + 0.29, (246, 246, 246), tinted=True)
    elif name == "slate":
        x = np.arange(SIZE) / SIZE
        s.pixels[..., :3] += (18 * np.sin(x * 2 * np.pi * 16) - 14)[None, :, None]
        for i in range(3):
            s.rect(0, i / 3, 1, i / 3 + 0.012, (150, 150, 150), tinted=True)
    elif name == "metal":
        for i in range(8):
            s.rect(i / 8, 0, i / 8 + 0.02, 1, (168, 168, 168), tinted=True)
    elif name == "bitumen":
        s.pixels[..., :3] = 150
        s.rect(0, 0, 0.02, 1, (128, 128, 128), tinted=True)
        s.noise(7, 4)
    s.noise(4)
    s.noise(3, 16)
    return np.clip(np.round(s.pixels), 0, 255).astype(np.uint8)


def sheets() -> np.ndarray:
    """All textures as [layer, row, column, RGBA], in the order of SHEET."""
    return np.stack([_draw(name) for name in SHEET])


def save(path: Path) -> None:
    """One picture with all textures below each other."""
    picture = np.concatenate(sheets()).transpose(2, 0, 1)
    shape = {"count": 4, "height": picture.shape[1], "width": SIZE, "dtype": "uint8"}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", NotGeoreferencedWarning)
        with rasterio.open(path, "w", driver="PNG", **shape) as file:
            file.write(picture)
