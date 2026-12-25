# Build only in the dedicated environment created by build_premium.ps1.
from pathlib import Path
import sys
from PyInstaller.utils.hooks import collect_data_files, collect_submodules, collect_dynamic_libs

root = Path(SPECPATH).parent
vendor = root / "app" / "_vendor"
build = root / "tmp" / "premium-build"
sys.path.insert(0, str(vendor))
datas = [(str(root / "app" / "data"), "app/data"),
         (str(root / "packaging" / "app.ico"), "."),
         (str(root / "packaging" / "PREMIUM-README.txt"), "."),
         (str(build / "premium_config.json"), "."),
         (str(build / "licenses"), "licenses")]
# The editor's own files. static/web belongs to the account server.
for path in (root / "static").rglob("*"):
    relative = path.relative_to(root)
    if path.is_file() and relative.parts[1] != "web":
        datas.append((str(path), str(relative.parent)))
if (root / "packaging" / "rhwp-cli").is_dir():
    datas.append((str(root / "packaging" / "rhwp-cli"), "packaging/rhwp-cli"))
for package in ("hwpx", "docx", "rhwp", "pymupdf", "reportlab"):
    datas += collect_data_files(package)
hidden = collect_submodules("hwpx") + collect_submodules("rhwp") + collect_submodules("uvicorn")
hidden += ["app.main", "app.premium_selftest", "pymupdf", "fitz"]
a = Analysis([str(root / "run_premium.py")], pathex=[str(root), str(vendor)],
    binaries=collect_dynamic_libs("rhwp"), datas=datas, hiddenimports=hidden,
    excludes=["app.web_main", "app.web_worker", "app.web_store", "app.web_convert", "app.web_devices", "app.web_exams",
              "app.desktop_selftest", "pytest"],
    noarchive=False)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name="HWP-Make-Premium",
    debug=False, bootloader_ignore_signals=False, strip=False, upx=False,
    console=False, icon=str(root / "packaging" / "app.ico"))
coll = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name="HWP-Make-Premium")
