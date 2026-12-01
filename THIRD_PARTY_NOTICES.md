# Third-Party Notices & Open-Source Attributions

DriveBank V3 (Liquid Glass Open Source Edition) is distributed under the **Apache License 2.0**.
All third-party libraries, fonts, and icons integrated or referenced by DriveBank use permissive or compatible open-source licenses. No proprietary Apple (`SF Pro`), Microsoft (`Segoe Fluent`), or macOS/Windows system audio/icon assets are bundled.

---

## 1. Bundled Typography & Creative Assets

| Asset | Author / Copyright | License | License File |
| :--- | :--- | :--- | :--- |
| **Inter Variable** (`InterVariable.woff2`) | Copyright © The Inter Project Authors (Rasmus Andersson) | SIL Open Font License 1.1 | `assets/fonts/OFL-Inter.txt` |
| **Manrope Variable** (`ManropeVariable.woff2`) | Copyright © Mikhail Sharanda & The Manrope Project Authors | SIL Open Font License 1.1 | `assets/fonts/OFL-Manrope.txt` |
| **Lucide Icons** (`lucide-react`) | Copyright © Lucide Contributors | ISC License | npm package metadata |
| **DriveBank Crystal Brand Marks & Icons** (`assets/branding/*`, `assets/icons/*`) | Copyright © 2026 DriveBank Contributors | Apache-2.0 | `LICENSE` |
| **DriveBank Synthesized Notification Chimes** (`assets/sounds/*.wav`) | Original mathematical PCM synthesis by DriveBank Contributors | Apache-2.0 | `LICENSE` |

---

## 2. Python Backend, MCP, SDK & CLI Dependencies

| Package | License | Upstream |
| :--- | :--- | :--- |
| `fastapi` | MIT | https://github.com/fastapi/fastapi |
| `uvicorn` | BSD-3-Clause | https://github.com/encode/uvicorn |
| `sqlalchemy` | MIT | https://github.com/sqlalchemy/sqlalchemy |
| `alembic` | MIT | https://github.com/sqlalchemy/alembic |
| `asyncpg` | Apache-2.0 | https://github.com/MagicStack/asyncpg |
| `aiosqlite` | MIT | https://github.com/omnilib/aiosqlite |
| `pydantic` & `pydantic-settings` | MIT | https://github.com/pydantic/pydantic |
| `cryptography` | Apache-2.0 OR BSD-3-Clause | https://github.com/pyca/cryptography |
| `pyjwt` | MIT | https://github.com/jpadilla/pyjwt |
| `pyotp` | MIT | https://github.com/pyauth/pyotp |
| `httpx` | BSD-3-Clause | https://github.com/encode/httpx |
| `aiofiles` | Apache-2.0 | https://github.com/Tinche/aiofiles |
| `python-multipart` | Apache-2.0 | https://github.com/Kludex/python-multipart |
| `redis` (redis-py) | MIT | https://github.com/redis/redis-py |
| `google-auth`, `google-auth-oauthlib`, `google-api-python-client` | Apache-2.0 | https://github.com/googleapis |
| `mcp` | MIT | https://github.com/modelcontextprotocol/python-sdk |
| `typer` & `rich` | MIT | https://github.com/fastapi/typer / https://github.com/Textualize/rich |

---

## 3. Web Workspace, Desktop Shell & TypeScript SDK Dependencies

| Package | License | Upstream |
| :--- | :--- | :--- |
| `react` & `react-dom` | MIT | https://github.com/facebook/react |
| `next` | MIT | https://github.com/vercel/next.js |
| `electron` | MIT | https://github.com/electron/electron |
| `electron-builder` | MIT | https://github.com/electron-userland/electron-builder |
| `vite` & `@vitejs/plugin-react` | MIT | https://github.com/vitejs/vite |
| `tailwindcss`, `postcss`, `autoprefixer` | MIT | https://github.com/tailwindlabs/tailwindcss |
| `lucide-react` | ISC | https://github.com/lucide-icons/lucide |
| `typescript` | Apache-2.0 | https://github.com/microsoft/TypeScript |
| `tsup` | MIT | https://github.com/egoist/tsup |

---

## 4. Infrastructure Runtime Images (Self-Hosted Deployment)

| Container Image | License | Role |
| :--- | :--- | :--- |
| `postgres:16-alpine` | PostgreSQL License | Primary relational metadata & audit store |
| `redis:7-alpine` | BSD-3-Clause / RSALv2 (Redis 7.2) | Optional pub/sub event bus & rate-limit state |
| `caddy:2.8-alpine` | Apache-2.0 | Automatic TLS 1.3 reverse proxy |
| **rclone** *(optional external VFS mount CLI)* | MIT | Optional virtual filesystem backend binary discovered on workstation (`https://rclone.org/`); not forked or relicensed |
| **WinFsp** *(optional external Windows driver)* | GPLv3 with FLOSS Exception | Optional user-mode filesystem driver when mounting on Windows; DriveBank does not link or bundle WinFsp |

Machine-readable SPDX 2.3 Software Bill of Materials (SBOM) files are generated via `scripts/generate_sbom.py` and attached to each official GitHub Release (`sbom-v<version>.spdx.json`).
