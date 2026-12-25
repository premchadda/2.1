#!/usr/bin/env python3
"""Generate wholly synthetic, text-only PDF fixtures (requires ReportLab)."""
import argparse
from pathlib import Path

from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
parser.add_argument(
    "--hindi-font",
    default="/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf",
)
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
pdfmetrics.registerFont(TTFont("Hindi", args.hindi_font))

mixed = canvas.Canvas(str(args.output / "mixed.pdf"), pagesize=(612, 792))
mixed.setFont("Helvetica", 12)
mixed.drawString(40, 750, "Synthetic English geometry corpus. EVIDENCESTART.")
mixed.setFont("Hindi", 14)
mixed.drawString(40, 720, "हिन्दी गणित परीक्षा अभ्यास")
mixed.setFont("Helvetica", 12)
mixed.drawString(40, 690, "Unique marker PARSEREND.")
mixed.save()

# Enough extracted graphemes to exceed the former 200-chunk cap, while
# limiting model/page processing time. Every line has a unique sentinel.
large = canvas.Canvas(
    str(args.output / "large.pdf"), pagesize=(850, 950), pageCompression=1
)
for page in range(32):
    large.setFont("Helvetica", 10)
    for row in range(55):
        marker = f"PAGE{page + 1:03d}ROW{row + 1:03d}"
        large.drawString(
            25,
            915 - row * 15,
            f"{marker} Geometry study fixture: synthetic learning material, "
            "algebra and number practice. All examples are fictional.",
        )
    large.showPage()
large.setFont("Helvetica", 12)
large.drawString(40, 900, "EXCLUSIVETAILMARKER end of synthetic document.")
large.showPage()
large.save()

blank = canvas.Canvas(str(args.output / "blank.pdf"), pagesize=(612, 792))
blank.showPage()
blank.save()
