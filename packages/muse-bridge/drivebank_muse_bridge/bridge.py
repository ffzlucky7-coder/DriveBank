"""Muse & AI-agent local stdio MCP bridge enabling direct local VM disk upload/download alongside remote MCP."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Dict

from drivebank_sdk import DriveBankClient


def handle_stdio_rpc(client: DriveBankClient, req: Dict[str, Any]) -> Dict[str, Any]:
    rpc_id = req.get("id")
    method = req.get("method", "")
    params = req.get("params") or {}

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": rpc_id,
            "result": {
                "protocolVersion": "2025-03-26",
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "drivebank-muse-local-bridge", "version": "3.0.0"},
            },
        }
    if method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        try:
            if name == "drivebank_vm_upload_local_file":
                res = client.upload_file(
                    Path(args["local_path"]),
                    folder_path=args.get("remote_folder_path"),
                    folder_id=args.get("destination_folder_id") or args.get("folder_id"),
                )
            elif name == "drivebank_vm_download_to_local":
                out = client.download_file(args["file_id"], Path(args["local_destination"]))
                res = {"downloaded_to": str(out), "verified": True}
            elif name == "drivebank_vm_upload_project_dir":
                items = client.upload_directory(Path(args["local_dir"]), args["remote_folder_path"])
                res = {"uploaded_count": len(items)}
            else:
                raise ValueError(f"Unsupported local bridge tool: {name}")
            return {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {"content": [{"type": "text", "text": json.dumps(res)}], "isError": False},
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": rpc_id,
                "result": {"content": [{"type": "text", "text": json.dumps({"error": str(exc)})}], "isError": True},
            }
    return {"jsonrpc": "2.0", "id": rpc_id, "result": {}}


def main() -> None:
    with DriveBankClient() as client:
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            resp = handle_stdio_rpc(client, json.loads(line))
            sys.stdout.write(json.dumps(resp) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
