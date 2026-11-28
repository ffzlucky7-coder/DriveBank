from __future__ import annotations

import re
from pathlib import Path

from alembic import command
from alembic.config import Config

FORBIDDEN_PATTERNS = [
    re.compile(r"AIza[0-9A-Za-z\-_]{35}"),
    re.compile("GOCSPX" + r"-[0-9A-Za-z\-_]{20,}"),
    re.compile("-----BEGIN " + r"(RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    re.compile(r"1//0[0-9A-Za-z\-_]{40,}"),
]

SKIP_DIRS = {".git", ".venv", "node_modules", ".next", "dist", "dist-electron", "dist-renderer", "release-build", "__pycache__", ".pytest_cache"}


def test_repository_secret_scan_clean():
    repo_root = Path(__file__).resolve().parents[2]
    scanned = 0
    for path in repo_root.rglob("*"):
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.is_file() and path.suffix in {".py", ".ts", ".tsx", ".js", ".json", ".yml", ".yaml", ".tf", ".sh", ".md"}:
            text = path.read_text(encoding="utf-8", errors="ignore")
            for pat in FORBIDDEN_PATTERNS:
                match = pat.search(text)
                assert match is None, f"Secret scanner flagged {path}: {match.group(0)[:12]}..."
            scanned += 1
    assert scanned >= 20


def test_alembic_reproducible_migration_upgrade(tmp_path: Path, monkeypatch):
    mig_db = tmp_path / "alembic_verify.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{mig_db.as_posix()}")
    from drivebank_api.core.config import get_settings

    get_settings.cache_clear()
    repo_root = Path(__file__).resolve().parents[2]
    cfg = Config(str(repo_root / "alembic.ini"))
    cfg.set_main_option("script_location", str(repo_root / "migrations"))
    command.upgrade(cfg, "head")
    assert mig_db.exists() and mig_db.stat().st_size > 0
    get_settings.cache_clear()
