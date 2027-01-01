"""Every wall, roof, road and ground texture.

Windows, doors and shop fronts are drawn here. Plaster, brick, asphalt and earth come from
photos in `assets-src/textures`, which `assets-src/LICENSES.md` lists.

Every texture repeats in both directions. Where alpha is 1 the colour of the building or road is
multiplied in, so those parts are drawn light. Textures with windows show four windows that
differ a little, two wide and two floors high, so a long wall does not look stamped.
"""

import warnings
from functools import cache
from pathlib import Path

import numpy as np
import rasterio
from rasterio.errors import NotGeoreferencedWarning

SIZE = 512
PHOTOS = Path(__file__).resolve().parents[3] / "assets-src" / "textures"
WINDOWS = (
    "window_house",
    "window_brick",
    "window_panel",
    "window_new",
    "window_school",
    "window_factory",
    "window_arch",
    "window_grille",
    "window_flat",
)
SHEET = (
    "plain",
    "blank_plaster",
    "blank_brick",
    "blank_panel",
    "blank_block",
    *WINDOWS,
    "shopfront",
    "shutter",
    "stalls",
    "gate",
    "door_house",
    "door_entrance",
    "balcony",
    "balcony_glazed",
    "slate",
    "metal",
    "bitumen",
    "asphalt",
    "paving",
    "concrete",
    "soil",
    "paint",
    "manhole",
    "grass",
    "dirt",
    "field",
    "paved",
    "water",
)
# How much of a texture one window, or one unit of u and v, takes up.
SPAN = np.array([0.5 if n in WINDOWS or n.startswith("blank") else 1.0 for n in SHEET])
FRAME, DARK = (236, 236, 232), (46, 44, 42)


@cache
def photo(name: str) -> np.ndarray:
    """Red, green and blue of a photo that repeats."""
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", NotGeoreferencedWarning)
        with rasterio.open(PHOTOS / f"{name}.jpg") as file:
            return file.read().transpose(1, 2, 0).astype(float)


def coloured(name: str, colour, strength: float = 1.0, times: int = 1) -> np.ndarray:
    """A photo with another average colour. `times` shows it smaller and more often."""
    picture = photo(name)
    if times > 1:
        n = SIZE // times
        picture = picture.reshape(n, times, n, times, 3).mean(axis=(1, 3))
        picture = np.tile(picture, (times, times, 1))
    even = picture / picture.mean(axis=(0, 1))
    return np.array(colour, float) * (1 + (even - 1) * strength)


def grey(name: str, level: float, strength: float = 1.0, times: int = 1) -> np.ndarray:
    """A photo without colour, for surfaces that get their colour from the building."""
    light = coloured(name, (level,) * 3, strength, times).mean(axis=2)
    return np.repeat(light[..., None], 3, axis=2)


def waves(random: np.random.Generator, size: int, cells: int, octaves: int = 3) -> np.ndarray:
    """Smooth noise around 0 that repeats, from plain sums so that every machine agrees."""
    total = np.zeros((size, size))
    for octave in range(octaves):
        n = cells * 2**octave
        grid = random.uniform(-1, 1, (n, n))
        at = np.arange(size) * n / size
        low = at.astype(int)
        part = at - low
        part = part * part * (3 - 2 * part)
        next_ = (low + 1) % n
        rows = grid[low] * (1 - part)[:, None] + grid[next_] * part[:, None]
        total += (rows[:, low] * (1 - part) + rows[:, next_] * part) / 2**octave
    return total


class Sheet:
    def __init__(self, random: np.random.Generator, size: int = SIZE) -> None:
        self.random, self.size = random, size
        self.pixels = np.full((size, size, 4), 255.0)

    def _box(self, x0, y0, x1, y1) -> tuple[slice, slice]:
        """A part given from 0 to 1, with y going up from the floor."""
        x0, x1, top, bottom = (round(v * self.size) for v in (x0, x1, 1 - y1, 1 - y0))
        return slice(max(top, 0), max(bottom, 0)), slice(max(x0, 0), max(x1, 0))

    def rect(self, x0, y0, x1, y1, colour, tinted=False) -> None:
        self.pixels[self._box(x0, y0, x1, y1)] = (*colour, 255 if tinted else 0)

    def shade(self, x0, y0, x1, y1, bottom: float, top: float | None = None) -> None:
        """Darkens a part, from one strength at its lower edge to another at its upper edge."""
        part = self.pixels[self._box(x0, y0, x1, y1)]
        steps = np.linspace(bottom if top is None else top, bottom, len(part))
        part[..., :3] *= steps[:, None, None]

    def noise(self, strength: float, cells: int | None = None) -> None:
        if cells:
            self.pixels[..., :3] += (waves(self.random, self.size, cells) * strength)[..., None]
        else:
            self.pixels[..., :3] += self.random.normal(0, strength, (self.size, self.size, 1))

    def window(self, x0, y0, x1, y1, columns=2, transom=0.7, frame=FRAME) -> None:
        edge = 0.016
        self.shade(x0 - 0.02, y0 - 0.13, x1 + 0.02, y0 - 0.03, 1.0, 0.82)  # dirt below the sill
        self.rect(x0 - 0.03, y0 - 0.04, x1 + 0.03, y0 - 0.008, (206, 202, 194))
        self.rect(x0 - edge, y0 - edge, x1 + edge, y1 + edge, frame)
        wide, high = (x1 - x0) / columns, y1 - y0
        curtain = self.random.integers(4)
        tone = self.random.uniform(0.85, 1.15)
        cloth = ((226, 218, 202), (214, 200, 196), (200, 208, 204))[self.random.integers(3)]
        for i in range(columns):
            a, b = x0 + i * wide + edge / 2, x0 + (i + 1) * wide - edge / 2
            self.rect(a, y0, b, y1, tuple(tone * c for c in (74, 92, 106)))
            self.shade(a, y0, b, y1, 0.62, 1.25)  # the sky in the upper half
            covers = {0: 0.0, 1: 0.9, 2: 0.45 if i in (0, columns - 1) else 0, 3: 0.25}[curtain]
            if covers:
                left = a if i < columns / 2 else b - (b - a) * covers
                part = self.pixels[self._box(left, y0, left + (b - a) * covers, y1)]
                folds = 0.72 + 0.1 * np.sin(np.arange(part.shape[1]) * 1.1)
                part[..., :3] = np.array(cloth) * folds[:, None]
            split = y0 + high * transom
            self.rect(a, split - edge / 2, b, split + edge / 2, frame)
        # The wall is thicker than the frame, so its edge throws a shadow on the glass.
        self.shade(x0, y1 - 0.05, x1, y1, 0.9, 0.5)
        self.shade(x0, y0, x0 + 0.022, y1, 0.66)

    def arch(self, x0, y0, x1, y1) -> None:
        """A tall window under a pointed arch with a white border, as on the old halls."""
        y, x = np.mgrid[0 : self.size, 0 : self.size] / self.size
        y, aside = 1 - y, np.abs(x - (x0 + x1) / 2)
        half, spring = (x1 - x0) / 2, y1 - (x1 - x0) * 0.75
        for inset, colour, alpha in ((0, (240, 238, 230), 0), (0.055, (70, 88, 100), 0)):
            wide = half - inset
            high = np.clip((y - spring) / (y1 - inset * 1.4 - spring), 0, 1)
            inside = (aside < wide * (1 - high**1.7)) & (y > y0 + inset * 0.6) & (y < y1)
            self.pixels[inside] = (*colour, alpha)
        light = 0.7 + 0.6 * (y - y0) / (y1 - y0)
        self.pixels[inside, :3] *= light[inside][:, None]
        bars = (aside < 0.008) | (np.abs((y - y0) % 0.17 - 0.085) < 0.006)
        self.pixels[inside & bars, :3] = FRAME
        self.rect(x0 - 0.03, y0 - 0.03, x1 + 0.03, y0 + 0.01, (214, 210, 200))

    def grille(self, x0, y0, x1, y1) -> None:
        """Iron bars with rings, which most windows on a street have."""
        iron, thin = (58, 54, 50), 0.007
        for x in np.linspace(x0, x1, 7):
            self.rect(x - thin / 2, y0, x + thin / 2, y1, iron)
        for y in (y0, y0 + (y1 - y0) * 0.32, y0 + (y1 - y0) * 0.68, y1):
            self.rect(x0, y - thin / 2, x1, y + thin / 2, iron)
        y, x = np.mgrid[0 : self.size, 0 : self.size] / self.size
        step = (x1 - x0) / 3
        for i in range(3):
            away = np.hypot(x - x0 - (i + 0.5) * step, 1 - y - (y0 + y1) / 2)
            self.pixels[np.abs(away - step * 0.4) < thin / 2] = (*iron, 0)

    def blocks(self) -> None:
        """Grey cinder blocks, each row shifted by half a block."""
        rows, columns = 16, 8
        high, long = self.size // rows, self.size // columns
        for row in range(rows):
            for column in range(columns):
                x = np.arange(column * long, (column + 1) * long) + (row % 2) * long // 2
                part = np.ix_(np.arange(row * high, (row + 1) * high), x % self.size)
                tone = np.full((high, long, 1), self.random.uniform(0.86, 1.06))
                tone[:1], tone[:, :1] = 0.66, 0.7
                self.pixels[(*part, slice(0, 3))] *= tone

    def panel_joints(self) -> None:
        for box in ((0, 0, 1, 0.018), (0, 0, 0.016, 1)):
            self.rect(*box, (158, 158, 154), tinted=True)
        self.shade(0.016, 0.9, 1, 1, 0.97, 0.9)

    def discs(self, count: int, low: float, high: float, colour, spread: float, rows: int) -> None:
        """Small plants that stand in rows and go on across the border."""
        at = self.random.uniform(0, self.size, (2, count))
        line = self.size / rows
        at[1] = (np.floor(at[1] / line) + 0.5) * line + self.random.normal(0, line * 0.14, count)
        y, x = np.mgrid[0 : self.size, 0 : self.size]
        for cx, cy, r, t in zip(
            *at,
            self.random.uniform(low, high, count),
            self.random.normal(0, spread, count),
            strict=True,
        ):
            reach = int(r) + 2
            lines = (np.arange(int(cy) - reach, int(cy) + reach + 1)) % self.size
            columns = (np.arange(int(cx) - reach, int(cx) + reach + 1)) % self.size
            part = np.ix_(lines, columns)
            dx = np.arange(-reach, reach + 1)[None, :]
            dy = np.arange(-reach, reach + 1)[:, None]
            cover = np.clip(r - np.sqrt(dx * dx + dy * dy) + 0.5, 0, 1)[..., None]
            lit = np.array(colour) + t - (dy / r * 8)[..., None]
            self.pixels[(*part, slice(0, 3))] += (lit - self.pixels[(*part, slice(0, 3))]) * cover


def _cell(name: str, random: np.random.Generator, wall: np.ndarray) -> np.ndarray:
    """One window and the wall around it."""
    s = Sheet(random, SIZE // 2)
    s.pixels[..., :3] = wall
    if name == "blank_panel":
        s.panel_joints()
    elif name == "window_house":
        s.rect(0.21, 0.22, 0.79, 0.86, (226, 226, 222), tinted=True)
        s.shade(0.21, 0.2, 0.79, 0.225, 0.8)
        s.window(0.27, 0.3, 0.73, 0.78)
    elif name == "window_brick":
        s.window(0.28, 0.3, 0.74, 0.8)
    elif name == "window_panel":
        s.panel_joints()
        s.window(0.24, 0.3, 0.76, 0.8, columns=3)
    elif name == "window_new":
        s.rect(0, 0, 1, 0.05, (214, 208, 198), tinted=True)
        s.shade(0, 0.05, 1, 0.07, 0.8)
        s.window(0.18, 0.18, 0.82, 0.84, transom=0.28)
    elif name == "window_school":
        s.rect(0.05, 0.2, 0.95, 0.91, (206, 182, 142))
        s.window(0.12, 0.28, 0.88, 0.84, columns=3)
    elif name == "blank_block":
        s.blocks()
    elif name == "window_grille":
        s.window(0.27, 0.3, 0.73, 0.8, frame=(176, 116, 52))
        s.grille(0.255, 0.285, 0.745, 0.815)
    elif name == "window_flat":
        s.rect(0.2, 0.22, 0.8, 0.88, (186, 124, 66))
        s.window(0.27, 0.3, 0.73, 0.8)
    elif name == "window_arch":
        s.arch(0.25, 0.2, 0.75, 0.94)
    elif name == "window_factory":
        for i in range(4):
            s.window(0.06 + i * 0.23, 0.55, 0.25 + i * 0.23, 0.82, columns=3, transom=0.5)
    return s.pixels


def _draw(name: str) -> np.ndarray:
    random = np.random.default_rng(SHEET.index(name) + 1)
    s = Sheet(random)
    if name in WINDOWS or name.startswith("blank"):
        if name.endswith("brick") or name == "window_arch":
            wall = grey("factory_brick", 222, 0.9, 4)
        elif name.endswith("panel") or name == "blank_block":
            wall = grey("concrete_floor_02", 234, 0.45, 2)
        else:
            wall = grey("painted_plaster_wall", 240, 0.9, 2)
        half = SIZE // 2
        quarters = [wall[y : y + half, x : x + half] for y in (0, half) for x in (0, half)]
        cells = [_cell(name, random, quarter) for quarter in quarters]
        s.pixels = np.concatenate(
            [np.concatenate(cells[:2], axis=1), np.concatenate(cells[2:], axis=1)]
        )
        s.noise(7, 4)
    elif name == "shopfront":
        s.rect(0, 0.74, 1, 0.94, (214, 208, 198), tinted=True)
        s.rect(0.03, 0.05, 0.97, 0.71, (92, 94, 96))
        for a, b in ((0.05, 0.33), (0.35, 0.62), (0.66, 0.95)):
            s.rect(a, 0.14 if b < 0.9 else 0.06, b, 0.69, (82, 102, 114))
            s.shade(a, 0.06, b, 0.69, 0.5, 1.3)
        for i in range(14):  # goods in the window
            x, y = 0.06 + i % 7 * 0.08, 0.16 + i // 7 * 0.2
            high = random.uniform(0.07, 0.15)
            s.rect(x, y, x + 0.055, y + high, random.uniform(90, 190, 3))
        s.rect(0.84, 0.3, 0.855, 0.44, (210, 210, 206))  # door handle
        s.rect(0, 0, 1, 0.05, (150, 146, 140))
        s.shade(0.03, 0.62, 0.97, 0.71, 0.95, 0.5)
    elif name == "shutter":
        s.rect(0.07, 0, 0.93, 0.8, (224, 226, 226), tinted=True)
        for i in range(25):
            s.shade(0.07, i * 0.032, 0.93, i * 0.032 + 0.012, 0.72, 0.86)
        s.rect(0.05, 0.78, 0.95, 0.88, (196, 198, 198), tinted=True)
        s.shade(0.07, 0.7, 0.93, 0.78, 1.0, 0.7)
        s.rect(0.44, 0.05, 0.56, 0.075, (90, 90, 88))
    elif name == "stalls":  # the open hall of a market: counters between white columns
        s.rect(0, 0, 1, 1, (58, 56, 54))
        s.shade(0, 0.3, 1, 0.86, 0.9, 1.5)
        for i in range(5):  # light from the far side
            s.rect(0.14 + i * 0.16, 0.44, 0.24 + i * 0.16, 0.66, (150, 154, 150))
        goods = ((196, 44, 36), (206, 122, 40), (92, 132, 50), (214, 176, 70), (150, 40, 54))
        y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE
        for _ in range(90):
            cx, heap = random.uniform(0.08, 0.92), random.random()
            cy, r = 0.33 + 0.07 * heap * heap, random.uniform(0.014, 0.022)
            near = (x - cx) ** 2 + (1 - y - cy) ** 2
            colour = np.array(goods[int(cx * 5.2) % 5]) * random.uniform(0.8, 1.15)
            s.pixels[near < r * r, :3] = colour
        s.rect(0, 0, 1, 0.31, (222, 184, 112))
        for i in range(8):
            s.shade(0, i * 0.04, 1, i * 0.04 + 0.004, 0.84)
        s.rect(0, 0.27, 1, 0.32, (168, 74, 52))
        s.rect(0, 0.86, 1, 1, (236, 234, 226), tinted=True)
        s.rect(0, 0, 0.06, 1, (238, 238, 234))
        s.shade(0.05, 0, 0.06, 1, 0.7)
        s.pixels[..., 3] = np.where(s.pixels[..., 3] > 0, 255, 0)
    elif name == "gate":
        s.pixels[..., :3] = 236
        for side in (0.03, 0.52):
            for y0, y1 in ((0.05, 0.36), (0.4, 0.9)):
                s.rect(side, y0, side + 0.45, y1, (206, 206, 206), tinted=True)
                s.rect(side + 0.03, y0 + 0.03, side + 0.42, y1 - 0.03, (244, 244, 244), tinted=True)
                s.shade(side + 0.03, y1 - 0.045, side + 0.42, y1 - 0.03, 0.72)
        y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE
        iron = 0.6
        for side in (0.255, 0.745):  # a scroll on every leaf, under a round arch
            away = np.hypot(x - side, (1 - y - 0.72) * 1.0)
            for r in (0.06, 0.12, 0.165):
                s.pixels[(np.abs(away - r) < 0.008) & (1 - y > 0.45), :3] *= iron
            turn = np.arctan2(1 - y - 0.72, x - side)
            rays = (np.abs(np.sin(turn * 4)) < 0.1) & (away > 0.06) & (away < 0.165)
            s.pixels[rays, :3] *= iron
            low = np.hypot(x - side, 1 - y - 0.2)
            s.pixels[np.abs(low - 0.09) < 0.008, :3] *= iron
        s.rect(0.49, 0, 0.51, 1, (110, 110, 110), tinted=True)
        s.rect(0.45, 0.44, 0.47, 0.54, (196, 178, 120))
        s.noise(7, 3)
    elif name == "door_house":
        s.rect(0, 0, 1, 1, (238, 238, 234))
        s.rect(0.08, 0, 0.92, 0.95, (232, 232, 232), tinted=True)
        for y0, y1 in ((0.08, 0.42), (0.5, 0.88)):
            for x in (0.16, 0.54):
                s.rect(x, y0, x + 0.3, y1, (200, 200, 200), tinted=True)
                s.rect(x + 0.03, y0 + 0.015, x + 0.27, y1 - 0.03, (240, 240, 240), tinted=True)
        s.rect(0.82, 0.44, 0.88, 0.49, (210, 190, 120))
    elif name == "door_entrance":
        s.rect(0, 0, 1, 1, (150, 148, 142))
        for x in (0.07, 0.52):
            s.rect(x, 0, x + 0.41, 0.95, (226, 226, 226), tinted=True)
            s.rect(x + 0.08, 0.52, x + 0.33, 0.88, (66, 82, 94))
            s.shade(x + 0.08, 0.52, x + 0.33, 0.88, 0.7, 1.2)
        s.rect(0.44, 0.4, 0.47, 0.52, (190, 190, 186))
    elif name == "balcony":
        for i in range(12):
            s.shade(i / 12, 0.08, i / 12 + 0.02, 0.92, 0.84)
        s.rect(0, 0.92, 1, 1, (214, 214, 212), tinted=True)
        s.shade(0, 0, 1, 0.08, 0.7)
    elif name == "balcony_glazed":
        s.rect(0, 0, 1, 0.4, (238, 238, 236), tinted=True)
        for i in range(10):
            s.shade(i / 10, 0.02, i / 10 + 0.02, 0.38, 0.85)
        s.rect(0, 0.4, 1, 1, FRAME)
        for i in range(4):
            x = 0.02 + i * 0.245
            s.rect(x, 0.43, x + 0.225, 0.97, (78, 96, 108))
            s.shade(x, 0.43, x + 0.225, 0.97, 0.7, 1.35)
            if random.random() < 0.5:
                s.rect(x, 0.43, x + 0.225, random.uniform(0.55, 0.9), (206, 200, 188))
    elif name == "slate":
        s.pixels[..., :3] = grey("corrugated_iron_02", 212, 0.9)
        for i in range(3):
            s.shade(0, i / 3, 1, i / 3 + 0.03, 0.74, 1)
    elif name == "metal":
        s.pixels[..., :3] = grey("box_profile_metal_sheet", 222, 0.9)
    elif name == "bitumen":
        s.pixels[..., :3] = grey("bitumen", 148, 1.2)
        for x in (0, 0.33, 0.66):
            s.shade(x, 0, x + 0.01, 1, 0.8)
    elif name == "asphalt":
        # The cracks of the photo would repeat every few metres, so they are made faint.
        s.pixels[..., :3] = np.maximum(grey("asphalt_02", 214, 1.0), 172)
    elif name == "paving":
        s.pixels[..., :3] = grey("floor_pavement", 222, 1.1)
    elif name == "concrete":
        s.pixels[..., :3] = grey("concrete_floor_02", 228, 0.8)
    elif name == "soil":
        s.pixels[..., :3] = grey("gravelly_sand", 214, 1.0)
    elif name == "paint":
        s.pixels[..., :3] = 242
        worn = waves(random, SIZE, 12) + random.normal(0, 0.25, (SIZE, SIZE))
        s.pixels[worn > 0.75, :3] = 158
    elif name == "manhole":
        y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE - 0.5
        r = np.sqrt(x * x + y * y)
        s.pixels[:] = (92, 90, 88, 0)
        ribs = ((x * 14) % 1 < 0.45) ^ ((y * 14) % 1 < 0.45)
        s.pixels[ribs & (r < 0.38), :3] = 118
        s.pixels[(r > 0.4) & (r < 0.425), :3] = 40
        s.pixels[r > 0.47, :3] = (91, 90, 88)  # as the asphalt around it
    elif name == "grass":
        s.pixels[..., :3] = coloured("leafy_grass", (112, 118, 68), 0.9)
    elif name == "dirt":
        s.pixels[..., :3] = coloured("dirt_floor", (152, 138, 116), 0.9)
    elif name == "field":
        s.pixels[..., :3] = coloured("brown_mud_dry", (134, 112, 82), 0.9)
        s.discs(2600, 2, 6, (98, 128, 60), 20, rows=6)
    elif name == "paved":
        s.pixels[..., :3] = coloured("concrete_floor_02", (166, 161, 152), 0.9)
    elif name == "water":
        s.pixels[..., :3] = (88, 104, 92)
        s.noise(16, 6)
    return np.clip(np.round(s.pixels), 0, 255).astype(np.uint8)


def sheets() -> np.ndarray:
    """All textures as [layer, row, column, RGBA], in the order of SHEET."""
    return np.stack([_draw(name) for name in SHEET])
