"""Build the site's two font files from the Anek variable fonts (SIL Open Font License).

Input: the latin and latin-ext "standard" files of @fontsource-variable/anek-latin, and the
medium weight of @fontsource/anek-kannada. Output: fonts/anek-latin.woff2 (one file that holds both e-acute and d-dot-below, so
the farm's name never falls back) and fonts/anek-kannada.woff2 (Anek Kannada Medium, complete).

usage: python3 tools/build-fonts.py <node_modules> <out dir>
"""
import sys, copy
from fontTools.ttLib import TTFont
from fontTools import subset

nm, out = sys.argv[1], sys.argv[2]
A = TTFont(f"{nm}/@fontsource-variable/anek-latin/files/anek-latin-latin-standard-normal.woff2")
B = TTFont(f"{nm}/@fontsource-variable/anek-latin/files/anek-latin-latin-ext-standard-normal.woff2")
for f in (A, B):
    for k in f.keys():
        f[k]
order = list(A.getGlyphOrder())
bmap = B.getBestCmap()
amap = A.getBestCmap()
for cp, basecp in ((0x1E0D, 0x64), (0x1E0C, 0x44)):
    g = bmap[cp]
    order.append(g)
    A["glyf"][g] = copy.deepcopy(B["glyf"][g])
    A["hmtx"][g] = B["hmtx"][g]
    A["gvar"].variations[g] = B["gvar"].variations[g]
    hv = A["HVAR"].table
    if hv.AdvWidthMap is not None:
        hv.AdvWidthMap.mapping[g] = hv.AdvWidthMap.mapping[amap[basecp]]
    for t in A["cmap"].tables:
        if t.isUnicode():
            t.cmap[cp] = g
    if "GDEF" in A and A["GDEF"].table.GlyphClassDef:
        A["GDEF"].table.GlyphClassDef.classDefs[g] = 1
A.setGlyphOrder(order)
A['maxp'].numGlyphs = len(order)

def cut(font, text, path):
    o = subset.Options()
    o.layout_features = ["*"]
    o.flavor = "woff2"
    o.notdef_outline = True
    o.name_IDs = [1, 2, 3, 4, 6, 13, 14]
    s = subset.Subsetter(o)
    s.populate(text=text)
    s.subset(font)
    font.flavor = "woff2"
    font.save(path)

latin = "".join(chr(c) for c in range(0x20, 0x7F)) + "\u00a0\u00a9\u00b0\u00b7\u00d7\u00e9\u00c9\u2013\u2014\u2018\u2019\u201c\u201d\u2026\u2191\u2193\u2212\u1e0d\u1e0c\u00bd\u2032\u2033"
cut(A, latin, f"{out}/anek-latin.woff2")
# Kannada: the whole static medium weight. Cutting it down to the letters of the name breaks the
# shaping of the vowel signs, so the file is kept complete.
import shutil
shutil.copy(f"{nm}/@fontsource/anek-kannada/files/anek-kannada-kannada-500-normal.woff2", f"{out}/anek-kannada.woff2")
