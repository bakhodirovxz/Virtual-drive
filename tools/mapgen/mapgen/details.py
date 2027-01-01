"""What you see on a house from the street: doors, balconies, parapets, awnings, chimneys.

Only the detailed version of a tile has these. Everything is an assumption: OpenStreetMap does
not say where a door or a balcony is. The same house gets the same details in every build.
"""

import hashlib

import numpy as np
import shapely

from mapgen.buildings import Building
from mapgen.houses import LAYER, OVERHANG, RULES, STYLES, Textured, Walls, boxes, rgb

DETAILS = RULES["details"]
HOMES = ("courtyard", "cement", "mahalla", "mahalla_cement", "mahalla_metal")
FLATS = ("brick", "panel", "newbuild", "renovated")
PARAPET, PARAPET_THICK = 0.55, 0.22
WHITE, CONCRETE = np.array([236, 234, 226]), np.array([178, 174, 166])
MACHINE, GLASS = np.array([226, 228, 226]), np.array([120, 124, 128])


def chance(*numbers) -> np.ndarray:
    """A number from 0 to 1 for each row, always the same for the same numbers."""
    mixed = np.uint64(0x9E3779B97F4A7C15)
    with np.errstate(over="ignore"):
        for n in numbers:
            mixed = (mixed ^ np.asarray(n).astype(np.uint64)) * np.uint64(0xBF58476D1CE4E5B9)
            mixed = mixed ^ (mixed >> np.uint64(29))
    return (mixed >> np.uint64(40)).astype(float) / 2**24


def choose(colours: list[str], random: np.ndarray) -> np.ndarray:
    table = np.array([rgb(c) for c in colours])
    return table[(random * len(table)).astype(int)]


def build(buildings: list[Building], walls: Walls) -> Textured:
    mesh = Textured()
    w = walls
    length = np.linalg.norm(w.end - w.start, axis=1)
    ahead = (w.end - w.start) / np.maximum(length, 1e-9)[:, None]
    ids = [hashlib.sha256(b.id.encode()).digest()[:6] for b in buildings]
    seed = np.array([int.from_bytes(i, "little") for i in ids], np.uint64)[w.owner]
    first = np.r_[True, w.owner[1:] != w.owner[:-1]]
    count = np.arange(len(w.owner))
    number = count - np.maximum.accumulate(np.where(first, count, 0))  # of the wall in its house
    style = np.array(w.styles)[w.owner]
    longest = _longest(w, length)

    def along(rows: np.ndarray, bay: np.ndarray) -> np.ndarray:
        """Points on walls, counted in bays from the start."""
        part = bay / w.bays[rows] * length[rows]
        return w.start[rows] + ahead[rows] * part[:, None]

    _parapets(mesh, w, ahead, style)
    _plinths(mesh, w, ahead, length)
    _gables(mesh, w)
    _chimneys(mesh, buildings, w)

    def put(rows, bay, half, front, back, low, high, layer, tint, **more) -> None:
        """Blocks at a place on a wall, with heights from the floor of the house."""
        foot = w.foot[rows]
        where = along(rows, bay)
        boxes(
            mesh, where, ahead[rows], half, front, back, foot + low, foot + high, layer, tint,
            w.owner[rows], closed=False, **more,
        )  # fmt: skip

    # One door for a house, between two windows.
    homes = np.flatnonzero(longest & np.isin(style, HOMES) & (w.bays >= 2) & ~w.plain)
    door = choose(DETAILS["door_tints"], chance(seed[homes], 1))
    middle = np.round(w.bays[homes] / 2)
    put(homes, middle, 0.5, 0.05, 0, 0.12, 2.25, "door_house", door)
    put(homes, middle, 0.8, 0.9, 0, -0.3, 0.12, "concrete", CONCRETE)
    put(homes, middle, 0.85, 0.95, 0, 2.5, 2.58, "metal", door * 0.9)

    blocks = np.isin(style, FLATS)
    _balconies(
        put, w, np.flatnonzero(blocks & ~w.plain & (w.floors >= 2) & (length > 9)), seed, number
    )
    rows, k = _repeat(np.flatnonzero(blocks & longest & ~w.plain & (w.bays >= 3)), w.bays // 5 + 1)
    at = np.minimum(2 + 5 * k, w.bays[rows] - 1)
    once = np.r_[True, (rows[1:] != rows[:-1]) | (at[1:] != at[:-1])] if len(rows) else []
    rows, at = rows[once], at[once]
    put(
        rows,
        at,
        0.7,
        0.06,
        0,
        0,
        2.3,
        "door_entrance",
        choose(DETAILS["door_tints"], chance(seed[rows], 2)),
    )
    put(rows, at, 1.2, 1.5, 0, 2.55, 2.7, "concrete", WHITE)
    put(rows, at, 1.1, 1.3, 0, -0.3, 0.1, "concrete", CONCRETE)
    for side in (-1, 1):
        put(rows, at + side * 1.05 / 3, 0.05, 1.4, 1.3, 0, 2.55, "plain", GLASS)
    level = np.array([STYLES[s]["roof"] == "flat" for s in style[rows]], bool)
    _stairheads(mesh, w, along(rows[level], at[level]), ahead[rows[level]], rows[level])

    _shops(put, w, np.flatnonzero(w.shop), seed, number, length)
    school = np.flatnonzero(longest & (style == "school") & (w.bays >= 3))
    middle = np.round(w.bays[school] / 2)
    put(
        school,
        middle,
        1,
        0.08,
        0,
        0.3,
        2.9,
        "door_entrance",
        choose(DETAILS["door_tints"], chance(seed[school], 3)),
    )
    put(school, middle, 2.6, 2.6, 0, 3.05, 3.35, "concrete", WHITE)
    for deep, high in ((3, 0.1), (2.6, 0.2), (2.2, 0.3)):
        put(school, middle, 2.4 + deep / 5, deep, 0, -0.3, high, "concrete", CONCRETE)
    for side in (-1, 1):
        put(school, middle + side * 2.2 / 3, 0.16, 2.45, 2.13, 0.2, 3.05, "plain", WHITE)

    stalls = np.flatnonzero((style == "bazaar") & ~w.plain & (length > 2.5))
    cloth = choose(DETAILS["awning_tints"], chance(seed[stalls], number[stalls], 4))
    _awning(mesh, w, stalls, along, ahead, length[stalls] / 2, 1.5, 3.05, 2.6, cloth)

    works = np.flatnonzero((style == "factory") & ~w.plain & (length > 8))
    rows, k = _repeat(works, w.bays + 1)
    put(
        rows,
        k,
        0.22,
        0.2,
        0,
        -0.3,
        (w.top - w.foot)[rows],
        "blank_brick",
        w.tints[w.owner[rows]] * 0.92,
    )
    gate = np.flatnonzero(longest & (style == "factory") & (w.bays >= 2))
    put(
        gate,
        np.full(len(gate), 0.5),
        1.9,
        0.1,
        0,
        0,
        3.6,
        "gate",
        choose(RULES["yard_wall"]["gate_tints"], chance(seed[gate], 5)),
    )

    cooled = np.isin(style, (*FLATS, "shop", "school")) & ~w.plain
    rows, k = _repeat(np.flatnonzero(cooled), w.bays * np.minimum(w.floors, 9))
    bay, floor = k % w.bays[rows], k // w.bays[rows]
    some = chance(seed[rows], number[rows], k, 6) < DETAILS["air_conditioners"]
    some &= ~(w.shop[rows] & (floor == 0))
    rows, bay, floor = rows[some], bay[some], floor[some]
    low = w.step[rows] * floor + w.step[rows] * 0.03 + 0.1
    put(rows, bay + 0.2, 0.4, 0.38, 0.06, low, low + 0.58, "plain", MACHINE)
    put(rows, bay + 0.2, 0.22, 0.4, 0.36, low + 0.07, low + 0.5, "plain", GLASS)
    return mesh


def _longest(w: Walls, length: np.ndarray) -> np.ndarray:
    """The longest wall with windows of every building."""
    usable = np.where(w.plain, 0, length)
    order = np.lexsort((-usable, w.owner))
    first = np.r_[True, w.owner[order][1:] != w.owner[order][:-1]] if len(order) else []
    result = np.zeros(len(length), bool)
    result[order[first]] = True
    return result & (usable > 0)


def _repeat(rows: np.ndarray, times: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Every row as often as `times` says, with a counter from 0."""
    times = times[rows].astype(int)
    again = np.repeat(rows, times)
    start = np.repeat(np.cumsum(times) - times, times)
    return again, np.arange(len(again)) - start


def _balconies(put, w: Walls, rows: np.ndarray, seed, number) -> None:
    """Columns of balconies, where each household has closed its own or not."""
    rows, k = _repeat(rows, w.bays * (w.floors - 1))
    bay, floor = k % w.bays[rows], 1 + k // w.bays[rows]
    some = np.isin(bay % 5, (1, 3))
    rows, bay, floor = rows[some], bay[some], floor[some]
    random = chance(seed[rows], number[rows], bay, floor)
    glazed = random < DETAILS["closed_balconies"]
    step = w.step[rows]
    low = floor * step
    colour = choose(DETAILS["balcony_tints"], chance(seed[rows], 7))
    own = choose(DETAILS["balcony_tints"], random * 7 % 1)  # some paint theirs differently
    colour = np.where((random * 31 % 1 < 0.3)[:, None], own, colour)
    put(rows, bay + 0.5, 1.35, 1.15, 0, low - 0.14, low, "concrete", CONCRETE)
    open_ = ~glazed
    put(
        rows[open_],
        bay[open_] + 0.5,
        1.33,
        1.12,
        1.04,
        low[open_],
        low[open_] + 1.05,
        "balcony",
        colour[open_],
    )
    for side in (-1, 1):
        put(
            rows[open_], bay[open_] + 0.5 + side * 1.3 / 3.1, 0.04, 1.04, 0,
            low[open_], low[open_] + 1.05, "balcony", colour[open_],
        )  # fmt: skip
    put(
        rows[glazed],
        bay[glazed] + 0.5,
        1.33,
        1.12,
        0,
        low[glazed],
        (low + step * 0.88)[glazed],
        "balcony_glazed",
        colour[glazed],
    )


def _shops(put, w: Walls, rows: np.ndarray, seed, number, length) -> None:
    """A board without any text over the window, an awning or a canopy, and a step."""
    random = chance(seed[rows], number[rows], 8)
    step, half, middle = w.step[rows], length[rows] / 2, w.bays[rows] / 2
    board = choose(DETAILS["board_tints"], random)
    put(rows, middle, half * 0.96, 0.22, 0, step * 0.75, step * 0.95, "plain", board)
    put(rows, middle, half * 0.97, 0.24, 0, step * 0.945, step * 0.965, "plain", WHITE)
    put(rows, middle, half, 1.1, 0, -0.3, 0.1, "concrete", CONCRETE)
    canopy = random * 13 % 1 < 0.5
    put(
        rows[canopy],
        middle[canopy],
        half[canopy],
        1.3,
        0,
        step[canopy] * 0.7,
        step[canopy] * 0.73,
        "metal",
        board[canopy] * 0.8,
    )


def _awning(mesh, w, rows, along, ahead, half, deep, high, low, colour) -> None:
    """Sloping cloth, seen from above and below."""
    if len(rows) == 0:
        return
    out = np.column_stack([ahead[rows][:, 1], -ahead[rows][:, 0]])
    middle, reach = along(rows, w.bays[rows] / 2), ahead[rows] * half[:, None]
    foot = w.foot[rows]
    a, b = middle - reach + out * deep, middle + reach + out * deep
    c, d = middle + reach, middle - reach
    p = [np.column_stack([q, foot + z]) for q, z in ((a, low), (b, low), (c, high), (d, high))]
    flat = np.full((len(rows), 3, 2), 0.5)
    for f, shade in (((0, 1, 2), 1), ((0, 2, 3), 1), ((2, 1, 0), 0.6), ((3, 2, 0), 0.6)):
        mesh.add(
            np.stack([p[i] for i in f], 1), flat, LAYER["plain"], colour * shade, w.owner[rows]
        )
    for s in (-1, 1):  # posts at the outer corners
        at = middle + reach * s * 0.97
        boxes(
            mesh,
            at,
            ahead[rows],
            0.04,
            deep - 0.05,
            deep - 0.13,
            foot - 0.3,
            foot + low,
            "plain",
            WHITE,
            w.owner[rows],
        )


def _parapets(mesh: Textured, w: Walls, ahead: np.ndarray, style: np.ndarray) -> None:
    """A low wall around flat roofs. Its corners meet without a gap."""
    flat = np.array([STYLES[s]["roof"] == "flat" and s != "shed" for s in style], bool)
    out = np.column_stack([ahead[:, 1], -ahead[:, 0]])
    # Walls of one ring follow each other, so a wall meets the one that starts where it ends.
    count = np.arange(len(w.start))
    first = np.r_[True, w.ring[1:] != w.ring[:-1]]
    last = np.r_[first[1:], True]
    ring_start = np.maximum.accumulate(np.where(first, count, 0))
    after = np.where(last, ring_start, count + 1)
    before = np.empty_like(after)
    before[after] = count

    def inner(a, b):
        turn = np.maximum(1 + (out[a] * out[b]).sum(axis=1), 0.35)
        return (out[a] + out[b]) / turn[:, None] * PARAPET_THICK

    rows = np.flatnonzero(flat)
    a, b = w.start[rows], w.end[rows]
    c, d = b - inner(rows, after[rows]), a - inner(before[rows], rows)
    low, high = w.top[rows], w.top[rows] + PARAPET
    tint, owner = w.tints[w.owner[rows]], w.owner[rows]
    long = np.linalg.norm(b - a, axis=1)
    u = np.column_stack([np.zeros(len(rows)), long / 3])
    v = np.column_stack([np.zeros(len(rows)), np.full(len(rows), PARAPET / 3)])
    mesh.quads(a, b, low, high, u, v, LAYER["blank_plaster"], tint * 0.95, owner)
    mesh.quads(c, d, low, high, u, v, LAYER["blank_plaster"], tint * 0.8, owner)
    p = [np.column_stack([q, high]) for q in (a, b, c, d)]
    for f in ((0, 1, 2), (0, 2, 3)):
        mesh.add(
            np.stack([p[i] for i in f], 1),
            np.full((len(rows), 3, 2), 0.5),
            LAYER["plain"],
            GLASS * 1.15,
            owner,
        )


def _plinths(mesh: Textured, w: Walls, ahead: np.ndarray, length: np.ndarray) -> None:
    rows = np.flatnonzero(length > 2.5)
    rows = rows[np.array(w.styles)[w.owner[rows]] != "shed"]
    middle = (w.start[rows] + w.end[rows]) / 2
    foot = w.foot[rows]
    boxes(
        mesh,
        middle,
        ahead[rows],
        length[rows] / 2 + 0.06,
        0.06,
        0,
        foot - 0.3,
        foot + 0.35,
        "concrete",
        CONCRETE * 0.85,
        w.owner[rows],
        closed=False,
        u=length[rows] / 3,
    )


def _gables(mesh: Textured, w: Walls) -> None:
    """Boards along the edges of ridged roofs, and wood below the part that hangs over."""
    if not w.gables:
        return
    box = np.array([g[0] for g in w.gables])
    top, rise = (np.array([g[i] for g in w.gables]) for i in (1, 2))
    colour = np.array([g[3] for g in w.gables], float)
    owner = np.array([g[4] for g in w.gables])
    long, short = box[:, 1] - box[:, 0], box[:, 2] - box[:, 1]
    length, width = np.linalg.norm(long, axis=1), np.linalg.norm(short, axis=1)
    along, across = long / length[:, None], short / width[:, None]
    centre = box.mean(axis=1)
    drop = OVERHANG * rise / (width / 2)
    wood = np.array([206, 196, 178])
    flat = np.full((len(box), 3, 2), 0.5)

    def at(a, b, up):
        return np.column_stack([centre + along * a[:, None] + across * b[:, None], top + up])

    far, out = length / 2 + OVERHANG, width / 2 + OVERHANG
    for side in (-1, 1):
        a, b = at(-far, side * out, -drop), at(far, side * out, -drop)
        c, d = at(far, 0 * out, rise), at(-far, 0 * out, rise)
        under = [(c, b, a), (d, c, a)] if side == -1 else [(a, b, c), (a, c, d)]
        for f in under:
            mesh.add(np.stack(f, 1) - (0, 0, 0.03), flat, LAYER["plain"], wood * 0.62, owner)
        thick = np.array([0, 0, 0.16])
        if side == 1:
            a, b, c, d = b, a, d, c  # seen from the other side
        for p, q in ((a, b), (b, c), (d, a)):  # along the gutter and up both ends
            mesh.add(
                np.stack([p - thick, q - thick, q + (0, 0, 0.02)], 1),
                flat,
                LAYER["plain"],
                wood,
                owner,
            )
            mesh.add(
                np.stack([p - thick, q + (0, 0, 0.02), p + (0, 0, 0.02)], 1),
                flat,
                LAYER["plain"],
                wood,
                owner,
            )
    ridge = np.column_stack([top + rise - 0.03, top + rise + 0.06])
    boxes(
        mesh,
        centre,
        along,
        far,
        0.12,
        -0.12,
        ridge[:, 0],
        ridge[:, 1],
        "plain",
        colour * 0.85,
        owner,
    )


def _chimneys(mesh: Textured, buildings: list[Building], w: Walls) -> None:
    top = {}
    for number, high in zip(w.owner.tolist(), w.top.tolist(), strict=True):
        top[number] = high
    spots = [n for n, s in enumerate(w.styles) if s in HOMES and n in top]
    if not spots:
        return
    points = shapely.get_coordinates(
        shapely.point_on_surface([buildings[n].polygon for n in spots])
    )
    high = np.array([top[n] for n in spots])
    turn = np.tile([1.0, 0.0], (len(spots), 1))
    owner = np.array(spots)
    boxes(
        mesh,
        points,
        turn,
        0.24,
        0.24,
        -0.24,
        high,
        high + 3,
        "blank_brick",
        np.array([186, 120, 92]),
        owner,
    )
    boxes(mesh, points, turn, 0.3, 0.3, -0.3, high + 3, high + 3.08, "concrete", CONCRETE, owner)


def _stairheads(mesh: Textured, w: Walls, at, ahead, rows) -> None:
    """The small room over each staircase, and vents beside it."""
    out = np.column_stack([ahead[:, 1], -ahead[:, 0]])
    top, owner = w.top[rows], w.owner[rows]
    boxes(
        mesh,
        at - out * 4.5,
        ahead,
        1.3,
        1.5,
        -1.5,
        top,
        top + 2.2,
        "blank_plaster",
        w.tints[owner] * 0.9,
        owner,
    )
    boxes(
        mesh,
        at - out * 4.5,
        ahead,
        1.5,
        1.7,
        -1.7,
        top + 2.2,
        top + 2.32,
        "bitumen",
        CONCRETE,
        owner,
    )
    beside = at - out * 3 + ahead * 2.6
    boxes(mesh, beside, ahead, 0.35, 0.35, -0.35, top, top + 0.9, "blank_brick", CONCRETE, owner)
