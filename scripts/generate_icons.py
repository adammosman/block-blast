"""Generate crisp, anti-aliased PNG app icons for Zack's Blocks using only stdlib."""

import math
import os
import struct
import zlib

OUTPUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icons")


def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


def lerp(a, b, t):
    return a + (b - a) * t


def hex_to_rgb(h):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def blend(dst, src, alpha):
    a = clamp(alpha)
    return (
        lerp(dst[0], src[0], a),
        lerp(dst[1], src[1], a),
        lerp(dst[2], src[2], a),
    )


def sdf_round_rect(px, py, cx, cy, hw, hh, r):
    dx = abs(px - cx) - hw + r
    dy = abs(py - cy) - hh + r
    outside = math.hypot(max(dx, 0.0), max(dy, 0.0))
    inside = min(max(dx, dy), 0.0)
    return outside + inside - r


def write_png(path, width, height, rgb_bytes):
    def chunk(tag, data):
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    raw_rows = bytearray()
    stride = width * 3
    for y in range(height):
        raw_rows.append(0)
        raw_rows.extend(rgb_bytes[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(raw_rows), 9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def make_tile_colors(base_hex, light_hex, dark_hex):
    return (hex_to_rgb(base_hex), hex_to_rgb(light_hex), hex_to_rgb(dark_hex))


def render_icon(size, maskable=False):
    # Sky Studio lighter outside backdrop framing the darker rounded board well
    bg_outer = hex_to_rgb("#DCE6F5")
    bg_glow = hex_to_rgb("#F4F8FF")
    bg_panel = hex_to_rgb("#2B354B")
    empty_cell = hex_to_rgb("#37435E")
    border_col = hex_to_rgb("#485778")

    coral = make_tile_colors("#F25C66", "#FF8A92", "#C43B45")
    gold = make_tile_colors("#F5C443", "#FFDE7D", "#C8981D")
    emerald = make_tile_colors("#38C976", "#6FE3A0", "#1F9A55")
    sky = make_tile_colors("#35B5F5", "#7CD3FF", "#1C89C4")
    amethyst = make_tile_colors("#A96BFF", "#CB9EFF", "#7E41D6")

    mosaic = [
        [coral, coral, amethyst],
        [None, sky, sky],
        [emerald, emerald, gold],
    ]

    if maskable:
        panel_size = 0.56
        grid_size = 0.48
    else:
        panel_size = 0.78
        grid_size = 0.66

    panel_hw = panel_size / 2
    panel_r = panel_size * 0.17
    gap = grid_size * 0.045
    cell = (grid_size - gap * 2) / 3.0
    grid_origin = 0.5 - grid_size / 2.0
    cell_r = cell * 0.22

    samples = 2
    aa_width = 1.15 / size

    out = bytearray(size * size * 3)
    idx = 0

    for y in range(size):
        for x in range(size):
            r_acc = 0.0
            g_acc = 0.0
            b_acc = 0.0
            for sy in range(samples):
                for sx in range(samples):
                    px = (x + (sx + 0.5) / samples) / size
                    py = (y + (sy + 0.5) / samples) / size

                    dist_c = math.hypot(px - 0.5, py - 0.30)
                    glow_t = clamp(1.0 - dist_c * 1.2)
                    col = blend(bg_outer, bg_glow, glow_t * glow_t * 0.7)

                    # Soft drop shadow under board panel
                    d_sh = sdf_round_rect(px, py - 0.025, 0.5, 0.5, panel_hw, panel_hw, panel_r)
                    if d_sh < 0.08:
                        sh_a = clamp((0.08 - d_sh) / 0.08)
                        col = blend(col, (18, 28, 48), sh_a * sh_a * 0.22)

                    dp = sdf_round_rect(px, py, 0.5, 0.5, panel_hw, panel_hw, panel_r)
                    panel_a = clamp(0.5 - dp / aa_width)
                    if panel_a > 0.0:
                        rim = clamp(1.0 - abs(dp + 0.002) / 0.007)
                        p_col = blend(bg_panel, border_col, rim * 0.8)
                        col = blend(col, p_col, panel_a)

                    for gr in range(3):
                        for gc in range(3):
                            cx = grid_origin + gc * (cell + gap) + cell / 2.0
                            cy = grid_origin + gr * (cell + gap) + cell / 2.0
                            dc = sdf_round_rect(px, py, cx, cy, cell / 2.0, cell / 2.0, cell_r)
                            ca = clamp(0.5 - dc / aa_width)
                            if ca <= 0.0:
                                continue

                            tile = mosaic[gr][gc]
                            if tile is None:
                                col = blend(col, empty_cell, ca)
                            else:
                                base_c, light_c, dark_c = tile
                                lx = clamp((px - (cx - cell / 2.0)) / cell)
                                ly = clamp((py - (cy - cell / 2.0)) / cell)
                                diag = clamp((lx + ly) * 0.5)
                                if diag < 0.45:
                                    t_col = blend(light_c, base_c, diag / 0.45)
                                else:
                                    t_col = blend(base_c, dark_c, (diag - 0.45) / 0.55)

                                inner_d = sdf_round_rect(
                                    px, py, cx, cy, cell * 0.39, cell * 0.39, cell_r * 0.65
                                )
                                inner_a = clamp(0.5 - inner_d / aa_width)
                                if inner_a > 0.0:
                                    sheen = lerp(0.16, -0.12, ly)
                                    target = (255, 255, 255) if sheen >= 0 else (0, 0, 0)
                                    t_col = blend(t_col, target, abs(sheen) * inner_a)

                                gx = cx
                                gy = cy - cell * 0.31
                                gd = sdf_round_rect(px, py, gx, gy, cell * 0.28, cell * 0.048, cell * 0.048)
                                ga = clamp(0.5 - gd / aa_width)
                                if ga > 0.0:
                                    t_col = blend(t_col, (255, 255, 255), ga * 0.34)

                                col = blend(col, t_col, ca)

                    r_acc += col[0]
                    g_acc += col[1]
                    b_acc += col[2]

            inv = 1.0 / (samples * samples)
            out[idx] = int(clamp(r_acc * inv, 0, 255) + 0.5)
            out[idx + 1] = int(clamp(g_acc * inv, 0, 255) + 0.5)
            out[idx + 2] = int(clamp(b_acc * inv, 0, 255) + 0.5)
            idx += 3

    return bytes(out)


def main():
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    specs = [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("icon-maskable-512.png", 512, True),
    ]
    for name, size, maskable in specs:
        pixels = render_icon(size, maskable=maskable)
        out_path = os.path.join(OUTPUT_DIR, name)
        write_png(out_path, size, size, pixels)
        print(f"Generated {out_path} ({size}x{size}, maskable={maskable})")


if __name__ == "__main__":
    main()
