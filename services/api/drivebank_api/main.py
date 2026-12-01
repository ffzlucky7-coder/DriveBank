from __future__ import annotations

from contextlib import asynccontextmanager

import uvicorn
from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from drivebank_api.core.config import get_settings
from drivebank_api.core.database import Base, get_db, get_engine, get_session_factory
import drivebank_api.models  # noqa: F401
from drivebank_api.routers import (
    auth,
    connectors,
    events,
    files,
    google_accounts,
    hyperdisk,
    projects,
    storage,
    webdav,
)
from drivebank_api.services.audit import bootstrap_system
from drivebank_mcp.http_handler import mcp_http_router


class SecurityHeadersASGIMiddleware:
    """
    Zero-copy pure ASGI middleware replacing Starlette's BaseHTTPMiddleware.
    Avoids wrapping StreamingResponse / request.stream() in extra memory channels!
    """

    def __init__(self, app: ASGIApp, is_production: bool = False) -> None:
        self.app = app
        self._extra = [
            (b"x-content-type-options", b"nosniff"),
            (b"x-frame-options", b"DENY"),
            (b"referrer-policy", b"strict-origin-when-cross-origin"),
            (b"permissions-policy", b"camera=(), microphone=(), geolocation=()"),
        ]
        if is_production:
            self._extra.append(
                (b"strict-transport-security", b"max-age=63072000; includeSubDomains; preload")
            )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def _send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                headers.extend(self._extra)
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, _send_with_headers)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    settings.ensure_directories()
    engine = get_engine()
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    factory = get_session_factory()
    async with factory() as db:
        await bootstrap_system(db)
    yield
    await engine.dispose()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="DriveBank Ultimate API",
        description="Centralized Multi-Account Google Drive Virtual Storage Bank & Universal Muse Infrastructure",
        version=settings.drivebank_version,
        lifespan=lifespan,
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
    )

    app.add_middleware(
        SecurityHeadersASGIMiddleware,
        is_production=(settings.drivebank_env == "production"),
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "PROPFIND", "MKCOL", "MOVE", "COPY"],
        allow_headers=[
            "Authorization",
            "Content-Type",
            "X-CSRF-Token",
            "X-Upload-Token",
            "Range",
            "Last-Event-ID",
            "If-Match",
            "If-None-Match",
            "If-Range",
            "Destination",
            "Overwrite",
            "Depth",
            "X-HyperDisk-Device-Id",
        ],
        expose_headers=[
            "Content-Range",
            "Accept-Ranges",
            "ETag",
            "Last-Modified",
            "X-DriveBank-SHA256",
            "X-DriveBank-Revision",
            "X-DriveBank-File-Id",
        ],
    )

    @app.get("/health", tags=["health"])
    @app.get("/api/v1/health", tags=["health"])
    @app.get("/api/v1/version", tags=["health"])
    async def health_check(db: AsyncSession = Depends(get_db)):
        from drivebank_api.core.security import utcnow

        await db.execute(text("SELECT 1"))
        return {
            "status": "healthy",
            "service": "drivebank-api",
            "product": "DriveBank",
            "app_name": settings.drivebank_app_name,
            "edition": "Liquid Glass Open Source",
            "version": settings.drivebank_version,
            "api_protocol_version": settings.drivebank_api_protocol_version,
            "min_desktop_version": settings.drivebank_min_desktop_version,
            "min_server_version": settings.drivebank_min_server_version,
            "mcp_protocol_version": "2025-03-26",
            "capabilities": {
                "physical_folder_routing": True,
                "folder_agent_grants": True,
                "non_destructive_history_clear": True,
                "ed25519_signed_updates": True,
                "zero_staging_turbo_stream": True,
                "webdav_virtual_drive": True,
                "hyperdisk_x": True,
                "revision_aware_range_api": True,
            },
            "environment": settings.drivebank_env,
            "generated_at": utcnow().isoformat(),
        }

    @app.get("/downloads/{filename}", tags=["downloads"])
    async def download_release_artifact(filename: str):
        return storage.serve_release_download(filename)

    app.include_router(auth.router, prefix="/api/v1")
    app.include_router(google_accounts.router, prefix="/api/v1")
    app.include_router(files.router, prefix="/api/v1")
    app.include_router(connectors.router, prefix="/api/v1")
    app.include_router(projects.router, prefix="/api/v1")
    app.include_router(storage.router, prefix="/api/v1")
    app.include_router(events.router, prefix="/api/v1")
    app.include_router(hyperdisk.router, prefix="/api/v1")
    app.include_router(mcp_http_router)
    app.include_router(webdav.router)

    return app


app = create_app()


def run() -> None:
    uvicorn.run("drivebank_api.main:app", host="0.0.0.0", port=8000, reload=False)


if __name__ == "__main__":
    run()
