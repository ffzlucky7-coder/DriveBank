"""Standalone MCP server entrypoint supporting both Streamable HTTP and stdio modes."""
from __future__ import annotations

import uvicorn
from fastapi import FastAPI

from drivebank_mcp.http_handler import mcp_http_router

app = FastAPI(title="DriveBank MCP Server", version="3.0.0")
app.include_router(mcp_http_router)


@app.get("/health")
async def health():
    return {"status": "healthy", "service": "drivebank-mcp", "version": "3.0.0"}


def run() -> None:
    uvicorn.run("drivebank_mcp.server:app", host="0.0.0.0", port=8001, reload=False)


if __name__ == "__main__":
    run()
