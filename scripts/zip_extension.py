"""Package extension/ into web/statsight-extension.zip for the sandbox download link. Run: npm run zip"""
import zipfile
from pathlib import Path

root = Path(__file__).resolve().parent.parent
src = root / "extension"
out = root / "web" / "statsight-extension.zip"
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted(src.rglob("*")):
        if f.is_file() and not f.name.startswith("."):
            z.write(f, Path("statsight") / f.relative_to(src))
print("wrote", out)
