"""Run from the project root: uv run --no-project --with fonttools==4.69.1 tools/fonts.py /tmp/letter-sources"""

import json
import re
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tarfile import open as open_tar
from urllib.parse import quote
from zipfile import ZipFile

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

CACHE = Path(sys.argv[1])
OUT = Path("public/fonts")
GOOGLE = "https://raw.githubusercontent.com/google/fonts/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl"
CJK = ["SC", "TC", "JP", "KR"]
SCRIPTS = [
    "Arabic",
    "Devanagari",
    "Bengali",
    "Thai",
    "Hebrew",
    "Tamil",
    "Telugu",
    "Kannada",
    "Malayalam",
    "Gujarati",
    "Gurmukhi",
    "Sinhala",
    "Khmer",
    "Lao",
    "Myanmar",
    "Georgian",
    "Armenian",
    "Ethiopic",
    "Oriya",
    "Mongolian",
]
FACES = (
    ["Anybody", "RobotoFlex", "NotoSans"]
    + ["NotoSans" + tag for tag in SCRIPTS]
    + ["NotoSerifTibetan"]
)
FAMILIES = FACES + ["NotoSans" + tag for tag in CJK]


def download(url, name):
    path = CACHE / name
    if not path.exists():
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "3",
                "-A",
                "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                url,
                "-o",
                str(path) + ".part",
            ],
            check=True,
        )
        Path(str(path) + ".part").replace(path)
    return path


def harfbuzz():
    # Keep the wasm next to the npm loader, independent of the app's base path.
    package = "harfbuzzjs-1.6.4.tgz"
    path = download(f"https://registry.npmjs.org/harfbuzzjs/-/{package}", package)
    folder = OUT / "harfbuzz"
    folder.mkdir(exist_ok=True)
    with open_tar(path) as archive:
        for file in [
            "LICENSE",
            "dist/index.mjs",
            "dist/index.d.mts",
            "dist/harfbuzz.js",
            "dist/harfbuzz.wasm",
        ]:
            (folder / Path(file).name).write_bytes(
                archive.extractfile("package/" + file).read()
            )


def source(family):
    url = f"{GOOGLE}/{family.lower()}"
    metadata = download(f"{url}/METADATA.pb", family + ".pb").read_text()
    filename = re.search(r'filename: "([^"]+\.ttf)"', metadata)[1]
    download(f"{url}/OFL.txt", family + ".txt")
    download(f"{url}/{quote(filename)}", family + ".ttf")
    if family[-2:] in CJK:
        tag = family[-2:]
        download(
            f"https://fonts.googleapis.com/css2?family=Noto+Sans+{tag}:wght@400&display=swap",
            tag + ".css",
        )


def standards():
    archive = ZipFile(
        download("https://www.unicode.org/Public/17.0.0/ucd/Unihan.zip", "Unihan.zip")
    )
    lists = {tag: set() for tag in CJK}
    for line in archive.read("Unihan_OtherMappings.txt").decode().splitlines():
        if not line.startswith("U+"):
            continue
        code, prop, _ = line.split("\t")
        if prop == "kTGH":
            lists["SC"].add(int(code.removeprefix("U+"), 16))
        if prop in ("kJoyoKanji", "kJinmeiyoKanji"):
            lists["JP"].add(int(code.removeprefix("U+"), 16))
    for line in archive.read("Unihan_IRGSources.txt").decode().splitlines():
        if "\tkIRG_TSource\tT1-" in line:
            lists["TC"].add(int(line.split("\t")[0].removeprefix("U+"), 16))
    lists["KR"] = {
        ord(bytes([a, b]).decode("euc_kr"))
        for a in range(0xB0, 0xC9)
        for b in range(0xA1, 0xFF)
    }
    assert lists["TC"] <= TTFont(CACHE / "NotoSansTC.ttf").getBestCmap().keys()
    assert [len(lists[tag]) for tag in CJK] == [8105, 5413, 3003, 2350]
    # Supplement the Taiwan list with traditional variants and spoken Cantonese.
    for line in archive.read("Unihan_Variants.txt").decode().splitlines():
        if "\tkTraditionalVariant\t" not in line:
            continue
        code, _, variants = line.split("\t")
        if int(code.removeprefix("U+"), 16) in lists["SC"]:
            lists["TC"].update(
                int(v, 16) for v in re.findall(r"U\+([0-9A-F]+)", variants)
            )
    lists["TC"].update(
        map(
            ord,
            "喺乜嘢咁啲佢哋嗰喎冇咗畀嘅睇噉嘞嚟咩搵瞓攞揾啱俾喇嗌掂啫喳嚿嘥啩靚嗮㗎㖿噃嘜枱晒唔㒓㓤",
        )
    )
    lists["TC"].intersection_update(TTFont(CACHE / "NotoSansTC.ttf").getBestCmap())
    lists["JP"].update(
        ord(bytes([a, b]).decode("euc_jp"))
        for a in range(0xB0, 0xD0)
        for b in range(0xA1, 0xFF)
        if a != 0xCF or b <= 0xD3
    )
    return lists


def groups(tag, required):
    font = TTFont(CACHE / f"NotoSans{tag}.ttf")
    available = set(font.getBestCmap())
    assert required <= available
    keep = required | set(range(0x3000, 0x3040)) | set(range(0xFF01, 0xFF61))
    if tag == "JP":
        keep.update(range(0x3040, 0x3100))
        keep.update(range(0x31F0, 0x3200))
        keep.update(range(0xFF61, 0xFFA0))
    if tag == "KR":
        keep.update(range(0x1100, 0x1200))
        keep.update(range(0x3130, 0x3190))
        keep.update(range(0xAC00, 0xD7A4))
    if tag == "TC":
        keep.update(range(0x3100, 0x3130))
    keep &= available
    # The last CJK unicode ranges are the most frequent. Keep neighbours together.
    ranges = re.findall("unicode-range: (.*);", (CACHE / f"{tag}.css").read_text())
    assert len(ranges) > 80
    ordered = {}
    for group in reversed(ranges):
        for start, end in re.findall(
            r"U\+([\da-f]+)(?:-([\da-f]+))?", group, re.IGNORECASE
        ):
            for c in range(int(start, 16), int(end or start, 16) + 1):
                if c in keep:
                    ordered[c] = None
    chars = list(ordered) + sorted(keep - ordered.keys())
    return [chars[i : i + 128] for i in range(0, len(chars), 128)]


def cut(tag, required):
    family = "NotoSans" + tag
    options = subset.Options()
    options.hinting = False
    options.layout_features = []
    options.drop_tables += [
        "BASE",
        "GPOS",
        "GSUB",
        "GDEF",
        "VORG",
        "vhea",
        "vmtx",
        "VVAR",
        "STAT",
        "HVAR",
        "DSIG",
    ]
    files = {}
    for i, group in enumerate(groups(tag, required)):
        font = TTFont(CACHE / (family + ".ttf"), recalcTimestamp=False, lazy=True)
        part = subset.Subsetter(options)
        part.populate(unicodes=group + [ord("国"), ord("一")])
        part.subset(font)
        name = f"{tag}-{i}"
        font.save(OUT / f"{name}.ttf")
        assert set(group) <= font.getBestCmap().keys()
        files[name] = "".join(map(chr, group))
    return files


def full(family):
    source = CACHE / f"{family}.ttf"
    dest = OUT / f"{family}.ttf"
    font = TTFont(source, recalcTimestamp=False)
    if family == "RobotoFlex":
        axes = {
            a.axisTag: None
            for a in font["fvar"].axes
            if a.axisTag not in ("wght", "wdth")
        }
        instantiateVariableFont(font, axes, inplace=True)
        font.save(dest)
    elif family in ("Anybody", "NotoSerifTibetan", "NotoSansMongolian"):
        shutil.copyfile(source, dest)
    else:
        # Each Noto includes the same Latin supplement. Keep it once in Noto Sans.
        options = subset.Options()
        options.hinting = False
        options.layout_features = ["*"]
        part = subset.Subsetter(options)
        letters = set(font.getBestCmap())
        if family == "NotoSans":
            # Devanagari has a dedicated font. Exclude specialist phonetic alphabets.
            letters.difference_update(
                range(0x900, 0x980),
                range(0x1D00, 0x1D80),
                range(0x10780, 0x10800),
                range(0x1DF00, 0x1E000),
            )
        else:
            letters.difference_update(range(0xC0, 0x300))
        part.populate(unicodes=letters)
        part.subset(font)
        font.save(dest)
    return "".join(map(chr, sorted(font.getBestCmap())))


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    harfbuzz()
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(source, FAMILIES))
    licenses = OUT / "licenses"
    licenses.mkdir(exist_ok=True)
    for family in FAMILIES:
        shutil.copyfile(CACHE / f"{family}.txt", licenses / f"{family}.txt")
    files = {f: full(f) for f in FACES}
    for tag, required in standards().items():
        files.update(cut(tag, required))
        print(tag, sum(p.stat().st_size for p in OUT.glob(tag + "-*.ttf")), flush=True)
    (OUT / "index.json").write_text(
        json.dumps(files, ensure_ascii=False, indent=2) + "\n"
    )
    size = sum(p.stat().st_size for p in OUT.rglob("*") if p.is_file())
    print(size)
    assert size < 30000000


if __name__ == "__main__":
    main()
