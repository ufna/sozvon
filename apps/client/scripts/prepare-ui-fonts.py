# /// script
# dependencies = ["fonttools==4.69.1", "brotli==1.2.1"]
# ///
"""Run with uv run scripts/prepare-ui-fonts.py after updating Roboto Flex."""
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "src/assets/fonts"
OUT.mkdir(exist_ok=True)
SUBSETS = {
    "latin": "6RME",
    "latin-ext": "0RMH-CQ",
    "cyrillic": "-RMH-CQ",
    "cyrillic-ext": "3RMH-CQ",
    "greek": "5RMH-CQ",
    "vietnamese": "1RMH-CQ",
}

for subset, suffix in SUBSETS.items():
    source = ROOT / "public/static/fonts" / f"NaPccZLOBv5T3oB7Cb4i0zu{suffix}.woff2"
    font = TTFont(source, recalcTimestamp=False)
    # Keep every glyph and the continuous weight range. The UI uses upright,
    # normal-width text and a 16px base size.
    limits = {axis.axisTag: axis.defaultValue for axis in font["fvar"].axes if axis.axisTag != "wght"}
    limits["opsz"] = 16
    instantiateVariableFont(font, limits, inplace=True)
    font.save(OUT / f"roboto-flex-{subset}.woff2")
