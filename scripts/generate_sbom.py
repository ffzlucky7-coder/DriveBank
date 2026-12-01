#!/usr/bin/env python3
"""Generate an SPDX 2.3 JSON Software Bill of Materials (SBOM) for DriveBank V3."""

from __future__ import annotations

import json
import tomllib
from datetime import datetime, timezone
from pathlib import Path


def main() -> None:
    repo_root = Path(__file__).resolve().parents[1]
    pyproject = tomllib.loads((repo_root / "pyproject.toml").read_text(encoding="utf-8"))
    root_pkg = json.loads((repo_root / "package.json").read_text(encoding="utf-8"))
    web_pkg = json.loads((repo_root / "apps" / "web" / "package.json").read_text(encoding="utf-8"))
    desktop_pkg = json.loads((repo_root / "apps" / "desktop" / "package.json").read_text(encoding="utf-8"))

    version = pyproject["project"]["version"]
    packages = [
        {
            "SPDXID": "SPDXRef-Package-DriveBank",
            "name": "DriveBank",
            "versionInfo": version,
            "downloadLocation": "https://github.com/lucky-kuntal/DriveBank",
            "filesAnalyzed": False,
            "licenseConcluded": "Apache-2.0",
            "licenseDeclared": "Apache-2.0",
            "copyrightText": "Copyright 2026 DriveBank Contributors",
        }
    ]

    for idx, dep in enumerate(pyproject["project"].get("dependencies", []), start=1):
        name = dep.split(">=")[0].split("[")[0].strip()
        ver_spec = dep[len(name) :].strip() or "unspecified"
        packages.append(
            {
                "SPDXID": f"SPDXRef-PyPI-{idx}-{name.replace('_', '-')}",
                "name": f"pypi:{name}",
                "versionInfo": ver_spec,
                "downloadLocation": f"https://pypi.org/project/{name}/",
                "filesAnalyzed": False,
                "licenseConcluded": "NOASSERTION",
                "licenseDeclared": "NOASSERTION",
                "copyrightText": "NOASSERTION",
            }
        )

    npm_deps: dict[str, str] = {}
    for pkg in (root_pkg, web_pkg, desktop_pkg):
        for section in ("dependencies", "devDependencies"):
            for k, v in (pkg.get(section) or {}).items():
                if not k.startswith("@drivebank/"):
                    npm_deps[k] = str(v)

    for idx, (name, ver) in enumerate(sorted(npm_deps.items()), start=1):
        safe_id = name.replace("@", "").replace("/", "-").replace("_", "-")
        packages.append(
            {
                "SPDXID": f"SPDXRef-NPM-{idx}-{safe_id}",
                "name": f"npm:{name}",
                "versionInfo": ver,
                "downloadLocation": f"https://www.npmjs.com/package/{name}",
                "filesAnalyzed": False,
                "licenseConcluded": "NOASSERTION",
                "licenseDeclared": "NOASSERTION",
                "copyrightText": "NOASSERTION",
            }
        )

    packages.extend(
        [
            {
                "SPDXID": "SPDXRef-Font-InterVariable",
                "name": "Inter Variable",
                "versionInfo": "4.x",
                "downloadLocation": "https://github.com/rsms/inter",
                "filesAnalyzed": False,
                "licenseConcluded": "OFL-1.1",
                "licenseDeclared": "OFL-1.1",
                "copyrightText": "Copyright The Inter Project Authors",
            },
            {
                "SPDXID": "SPDXRef-Font-ManropeVariable",
                "name": "Manrope Variable",
                "versionInfo": "4.x",
                "downloadLocation": "https://github.com/sharanda/manrope",
                "filesAnalyzed": False,
                "licenseConcluded": "OFL-1.1",
                "licenseDeclared": "OFL-1.1",
                "copyrightText": "Copyright Mikhail Sharanda",
            },
        ]
    )

    sbom = {
        "spdxVersion": "SPDX-2.3",
        "dataLicense": "CC0-1.0",
        "SPDXID": "SPDXRef-DOCUMENT",
        "name": f"DriveBank-v{version}-SBOM",
        "documentNamespace": f"https://github.com/lucky-kuntal/DriveBank/releases/tag/v{version}/sbom.spdx.json",
        "creationInfo": {
            "created": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "creators": [f"Tool: DriveBank-SBOM-Generator-{version}"],
        },
        "packages": packages,
    }

    out_dir = repo_root / "releases"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"sbom-v{version}.spdx.json"
    out_path.write_text(json.dumps(sbom, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote SPDX 2.3 SBOM ({len(packages)} packages) -> {out_path}")


if __name__ == "__main__":
    main()
