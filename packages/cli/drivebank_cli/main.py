"""DriveBank CLI — Complete multi-account cloud storage & AI workspace CLI for Windows, Linux, and Muse VMs."""
from __future__ import annotations

import json
import os
import stat
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

import typer
from rich.console import Console
from rich.table import Table

from drivebank_sdk import DriveBankClient, DriveBankSDKError, compute_file_sha256

app = typer.Typer(
    name="drivebank",
    help="DriveBank V3 CLI — Multi-Account Cloud Storage Bank, Physical Folder Routing & AI Agent Sync",
    no_args_is_help=True,
)
console = Console()


def _config_path() -> Path:
    base = Path(os.environ.get("DRIVEBANK_CONFIG_DIR", Path.home() / ".drivebank"))
    base.mkdir(parents=True, exist_ok=True)
    return base / "credentials.json"


def _load_client() -> DriveBankClient:
    cfg_file = _config_path()
    cfg = {}
    if cfg_file.is_file():
        try:
            cfg = json.loads(cfg_file.read_text(encoding="utf-8"))
        except Exception:
            cfg = {}
    url = os.environ.get("DRIVEBANK_URL") or cfg.get("base_url") or "http://127.0.0.1:8000"
    tok = os.environ.get("DRIVEBANK_TOKEN") or cfg.get("token") or ""
    if not tok:
        console.print("[red]Not authenticated. Run `drivebank login --url https://your-server.example.com` or set DRIVEBANK_TOKEN.[/red]")
        raise typer.Exit(code=1)
    return DriveBankClient(base_url=url, token=tok)


def _fmt_bytes(num: Optional[int]) -> str:
    if num is None:
        return "Unknown"
    val = float(num)
    for unit in ("B", "KB", "MB", "GB", "TB", "PB"):
        if abs(val) < 1024.0:
            return f"{val:.2f} {unit}"
        val /= 1024.0
    return f"{val:.2f} EB"


@app.command("login")
def cmd_login(
    url: Optional[str] = typer.Option(None, "--url", help="DriveBank server base URL (e.g. https://drivebank.example.com)"),
    token: Optional[str] = typer.Option(None, "--token", help="Scoped Muse/agent connector token (or set DRIVEBANK_TOKEN)"),
) -> None:
    """Authenticate CLI with a scoped connector credential or session token."""
    resolved_url = url or os.environ.get("DRIVEBANK_URL") or typer.prompt("DriveBank Server URL (e.g. https://drivebank.example.com)")
    resolved_token = token or os.environ.get("DRIVEBANK_TOKEN") or typer.prompt("Scoped Credential Token", hide_input=True)
    client = DriveBankClient(base_url=resolved_url.strip(), token=resolved_token.strip())
    me = client.me()
    cfg_file = _config_path()
    cfg_file.write_text(
        json.dumps({"base_url": resolved_url.strip().rstrip("/"), "token": resolved_token.strip()}, indent=2),
        encoding="utf-8",
    )
    try:
        os.chmod(cfg_file, stat.S_IRUSR | stat.S_IWUSR)
    except Exception:
        pass
    console.print(f"[green]Authenticated as[/green] [bold]{me['actor_label']}[/bold] (workspace: {me.get('workspace_slug') or 'global'})")


@app.command("status")
def cmd_status() -> None:
    """Display verified aggregate storage, healthy Google accounts, and active transfers."""
    with _load_client() as client:
        me = client.me()
        s = client.get_storage_summary()
    t = Table(title="DriveBank V3 Storage Bank Status")
    t.add_column("Metric", style="cyan")
    t.add_column("Value", style="bold")
    t.add_row("Principal", f"{me['actor_label']} ({me['actor_type']})")
    t.add_row("Workspace", str(me.get("workspace_slug") or "Global Admin"))
    t.add_row("Verified Aggregate Capacity", _fmt_bytes(s["verified_aggregate_bytes"]))
    t.add_row("Used Storage", _fmt_bytes(s["used_bytes"]))
    t.add_row("Net Available Storage", _fmt_bytes(s["available_bytes"]))
    t.add_row("Pending Upload Reservations", _fmt_bytes(s["pending_upload_reservations_bytes"]))
    t.add_row("Connected Google Accounts", f"{s['healthy_accounts_count']} healthy / {s['connected_accounts_count']} total")
    t.add_row("Active Transfers", str(s["active_transfers_count"]))
    console.print(t)


@app.command("folders")
def cmd_folders() -> None:
    """List authorized physical Google Drive folders and virtual pooled destinations."""
    with _load_client() as client:
        dests = client.get_authorized_destinations()
    t = Table(title="Authorized Storage Destinations")
    t.add_column("Type", style="cyan")
    t.add_column("Folder ID", width=36)
    t.add_column("Virtual Path")
    t.add_column("Provider Account")
    for item in dests.get("destinations", []):
        dtype = "PHYSICAL" if item.get("destination_type") == "PHYSICAL_PROVIDER_FOLDER" else "POOLED"
        t.add_row(dtype, item["folder_id"], item["virtual_path"], item.get("account_alias") or "-")
    console.print(t)


@app.command("ls")
def cmd_ls(
    path: str = typer.Argument("/DriveBank", help="Virtual path to list"),
    folder_id: Optional[str] = typer.Option(None, "--folder-id", help="Optional virtual folder UUID"),
) -> None:
    """List folders and files inside a DriveBank virtual path or folder ID."""
    with _load_client() as client:
        data = client.list_files(path=None if folder_id else path, folder_id=folder_id)
    t = Table(title=f"Contents of {data['folder']['virtual_path']} ({data['folder'].get('destination_type', 'VIRTUAL_POOLED_FOLDER')})")
    t.add_column("Type", width=10)
    t.add_column("ID", width=36)
    t.add_column("Name")
    t.add_column("Size", justify="right")
    t.add_column("Routing / Status")
    for f in data["folders"]:
        dtype = "PHYSICAL" if f.get("destination_type") == "PHYSICAL_PROVIDER_FOLDER" else "POOLED"
        t.add_row("[blue]DIR[/blue]", f["id"], f["name"] + "/", "-", dtype)
    for vf in data["files"]:
        t.add_row("FILE", vf["id"], vf["name"], _fmt_bytes(vf["size_bytes"]), vf["sync_status"])
    console.print(t)


@app.command("search")
def cmd_search(query: str = typer.Argument(..., help="Filename query")) -> None:
    """Search files across authorized DriveBank storage."""
    with _load_client() as client:
        res = client.search_files(query)
    t = Table(title=f"Search Results for '{query}' ({res['count']})")
    t.add_column("ID", width=36)
    t.add_column("Virtual Path")
    t.add_column("Size", justify="right")
    t.add_column("SHA-256")
    for vf in res["results"]:
        t.add_row(vf["id"], vf["virtual_path"], _fmt_bytes(vf["size_bytes"]), (vf.get("sha256_checksum") or "-")[:16])
    console.print(t)


@app.command("mkdir")
def cmd_mkdir(
    parent_path: str = typer.Argument(..., help="Parent virtual path"),
    name: str = typer.Argument(..., help="Folder name"),
    parent_id: Optional[str] = typer.Option(None, "--parent-id", help="Parent folder UUID"),
) -> None:
    """Create a virtual or physical subfolder."""
    with _load_client() as client:
        f = client.create_folder(name=name, parent_path=parent_path, parent_id=parent_id)
    console.print(f"[green]Created folder:[/green] {f['virtual_path']} ({f['id']}, {f.get('destination_type', 'VIRTUAL_POOLED_FOLDER')})")


@app.command("upload")
def cmd_upload(
    local_path: Path = typer.Argument(..., exists=True, help="Local file or directory"),
    remote_folder: str = typer.Argument(..., help="Destination DriveBank virtual folder path"),
    folder_id: Optional[str] = typer.Option(None, "--folder-id", help="Explicit destination folder UUID"),
    recursive: bool = typer.Option(False, "--recursive", "-r", help="Upload entire directory recursively"),
    policy: Optional[str] = typer.Option(None, "--policy", help="Allocation policy override"),
) -> None:
    """Upload a file or recursive project directory with SHA-256 verification."""
    with _load_client() as client:
        if local_path.is_dir():
            if not recursive:
                console.print("[red]Pass --recursive (-r) to upload a directory.[/red]")
                raise typer.Exit(code=1)
            results = client.upload_directory(local_path, remote_folder)
            console.print(f"[green]Uploaded {len(results)} files recursively into {remote_folder}[/green]")
        else:
            res = client.upload_file(
                local_path,
                folder_path=None if folder_id else remote_folder,
                destination_folder_id=folder_id,
                allocation_policy=policy,
            )
            vf = res["file"]
            console.print(
                f"[green]Uploaded & Verified:[/green] {vf['virtual_path']} "
                f"({_fmt_bytes(vf['size_bytes'])}, sha256={res['verified_sha256'][:16]}...)"
            )


@app.command("download")
def cmd_download(
    file_id: str = typer.Argument(..., help="Virtual file UUID"),
    dest: Path = typer.Argument(..., help="Local output file path"),
) -> None:
    """Stream download a virtual file and verify its SHA-256 checksum."""
    with _load_client() as client:
        out = client.download_file(file_id, dest, verify_checksum=True)
    console.print(f"[green]Downloaded & SHA-256 verified:[/green] {out}")


@app.command("sync")
def cmd_sync(
    local_dir: Path = typer.Argument(..., help="Local directory to synchronize"),
    remote_folder: str = typer.Argument(..., help="Remote DriveBank virtual folder path"),
    mode: str = typer.Option("two-way", "--mode", help="upload-only | download-only | two-way"),
    dry_run: bool = typer.Option(False, "--dry-run", help="Preview changes without modifying files"),
) -> None:
    """Synchronize a local folder with DriveBank safely (conflict-copy safe, never auto-deletes)."""
    local_dir.mkdir(parents=True, exist_ok=True)
    ignores = {".git", "node_modules", "__pycache__", ".DS_Store", "Thumbs.db"}

    with _load_client() as client:
        try:
            remote_listing = client.list_files(path=remote_folder, limit=500)
        except DriveBankSDKError:
            if not dry_run:
                parts = remote_folder.rstrip("/").rsplit("/", 1)
                client.create_folder(name=parts[1], parent_path=parts[0])
                remote_listing = client.list_files(path=remote_folder, limit=500)
            else:
                remote_listing = {"files": []}

        remote_by_name = {f["name"]: f for f in remote_listing.get("files", [])}
        local_files = {
            p.name: p
            for p in local_dir.iterdir()
            if p.is_file() and p.name not in ignores and not p.name.endswith(".tmp")
        }

        actions = []
        if mode in {"upload-only", "two-way"}:
            for lname, lpath in local_files.items():
                lsha = compute_file_sha256(lpath)
                rf = remote_by_name.get(lname)
                if rf is None:
                    actions.append(("upload_new", lname, lpath, None))
                elif rf.get("sha256_checksum") and rf["sha256_checksum"] != lsha:
                    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
                    conflict_name = f"{lpath.stem}.conflict-{ts}{lpath.suffix}"
                    actions.append(("upload_conflict_copy", conflict_name, lpath, rf))

        if mode in {"download-only", "two-way"}:
            for rname, rf in remote_by_name.items():
                lpath = local_dir / rname
                if not lpath.exists():
                    actions.append(("download_new", rname, lpath, rf))
                elif mode == "download-only":
                    lsha = compute_file_sha256(lpath)
                    if rf.get("sha256_checksum") and rf["sha256_checksum"] != lsha:
                        ts = datetime.now().strftime("%Y%m%d-%H%M%S")
                        cpath = local_dir / f"{lpath.stem}.conflict-{ts}{lpath.suffix}"
                        actions.append(("download_conflict_copy", cpath.name, cpath, rf))

        for act, label, path_obj, rf in actions:
            if dry_run:
                console.print(f"[yellow][DRY-RUN][/yellow] {act}: {label}")
            elif act == "upload_new":
                client.upload_file(path_obj, folder_path=remote_folder)
                console.print(f"[green]Uploaded:[/green] {label}")
            elif act == "upload_conflict_copy":
                client.upload_file(path_obj, folder_path=remote_folder, remote_name=label)
                console.print(f"[yellow]Uploaded conflict copy:[/yellow] {label}")
            elif act in {"download_new", "download_conflict_copy"}:
                client.download_file(rf["id"], path_obj)
                console.print(f"[green]Downloaded:[/green] {label}")

        if not actions:
            console.print("[green]Folders are already in sync (0 changes).[/green]")


@app.command("trash")
def cmd_trash(file_id: str = typer.Argument(..., help="Virtual file UUID")) -> None:
    """Move a file to Recycle Bin (trash-first)."""
    with _load_client() as client:
        res = client.trash_file(file_id)
    console.print(f"[yellow]Moved to Recycle Bin:[/yellow] trash_record_id={res['trash_record_id']}")


@app.command("restore")
def cmd_restore(file_id: str = typer.Argument(..., help="Virtual file UUID")) -> None:
    """Restore a trashed file from Recycle Bin."""
    with _load_client() as client:
        res = client.restore_file(file_id)
    console.print(f"[green]Restored file:[/green] {res['file_id']}")


@app.command("create")
def cmd_create(
    folder_path: str = typer.Argument(..., help="Target DriveBank virtual folder path"),
    filename: str = typer.Argument(..., help="Filename to create"),
    content: Optional[str] = typer.Option(None, "--content", "-c", help="Inline UTF-8 file content"),
    from_file: Optional[Path] = typer.Option(None, "--from-file", "-f", help="Read UTF-8 content from local file"),
    overwrite: bool = typer.Option(False, "--overwrite", help="Overwrite existing file"),
) -> None:
    """Create a text/code/config file in a DriveBank or Google Drive folder."""
    text = from_file.read_text(encoding="utf-8") if from_file else (content or "")
    with _load_client() as client:
        res = client.write_text(folder_path=folder_path, filename=filename, content=text, overwrite=overwrite)
    console.print(f"[green]Created file:[/green] {res['name']} ({res['id']})")


@app.command("edit")
def cmd_edit(
    file_id: str = typer.Argument(..., help="Virtual file UUID"),
    content: Optional[str] = typer.Option(None, "--content", "-c", help="Full replacement UTF-8 text"),
    from_file: Optional[Path] = typer.Option(None, "--from-file", "-f", help="Read replacement UTF-8 text from local file"),
) -> None:
    """Edit an existing Google Drive / DriveBank file in-place."""
    text = from_file.read_text(encoding="utf-8") if from_file else content
    if text is None:
        raise typer.BadParameter("Provide --content or --from-file")
    with _load_client() as client:
        res = client.edit_file(file_id, content=text)
    console.print(f"[green]Updated file:[/green] {res['name']} v{res['version_number']} ({res['size_bytes']} B)")


@app.command("rm")
def cmd_rm(
    file_id: str = typer.Argument(..., help="Virtual file UUID"),
    permanent: bool = typer.Option(False, "--permanent", help="Permanently delete from Google Drive (irreversible)"),
) -> None:
    """Delete a file (trash-first unless --permanent is specified)."""
    with _load_client() as client:
        res = client.delete_file(file_id, permanent=permanent)
    if res.get("permanent"):
        console.print(f"[red]Permanently deleted:[/red] {file_id}")
    else:
        console.print(f"[yellow]Moved to Recycle Bin:[/yellow] {file_id}")


@app.command("transfers")
def cmd_transfers(status: Optional[str] = typer.Option(None, "--status")) -> None:
    """List recent and active transfer jobs."""
    with _load_client() as client:
        jobs = client.list_transfers(status=status)
    t = Table(title="DriveBank Transfer Jobs")
    t.add_column("Job ID", width=36)
    t.add_column("Type")
    t.add_column("Filename")
    t.add_column("Progress", justify="right")
    t.add_column("Status")
    t.add_column("Integrity")
    for j in jobs[:30]:
        t.add_row(
            j["id"],
            j["job_type"],
            j["filename"],
            f"{j['progress_percent']}%",
            j["status"],
            j["verification_status"],
        )
    console.print(t)


@app.command("projects")
def cmd_projects(
    create_name: Optional[str] = typer.Option(None, "--create", help="Create a new Muse project"),
    workspace: Optional[str] = typer.Option(None, "--workspace", help="Workspace slug"),
    save_manifest_for: Optional[str] = typer.Option(None, "--save-manifest", help="Project ID/slug to snapshot manifest"),
) -> None:
    """List, create, or snapshot manifests for persistent Muse projects."""
    with _load_client() as client:
        if create_name:
            p = client.create_project(name=create_name, workspace_slug=workspace)
            console.print(f"[green]Created Muse Project:[/green] {p['name']} -> {p['virtual_path']} (slug={p['slug']})")
            return
        if save_manifest_for:
            m = client.save_project_manifest(save_manifest_for)
            console.print(f"[green]Saved Manifest v{m['version']}:[/green] sha256={m['manifest_sha256']}")
            return
        projs = client.list_projects(workspace_slug=workspace)
    t = Table(title="Muse Projects")
    t.add_column("Slug")
    t.add_column("Workspace")
    t.add_column("Virtual Path")
    t.add_column("Files", justify="right")
    t.add_column("Total Size", justify="right")
    t.add_column("Manifest")
    for p in projs:
        t.add_row(
            p["slug"],
            p["workspace_slug"],
            p["virtual_path"],
            str(p["file_count"]),
            _fmt_bytes(p["total_bytes"]),
            f"v{p['latest_manifest_version']}" if p.get("latest_manifest_version") else "-",
        )
    console.print(t)


@app.command("doctor")
def cmd_doctor() -> None:
    """Run connectivity, authentication, latency, and permission diagnostics."""
    t0 = time.perf_counter()
    try:
        with _load_client() as client:
            h = client.health()
            me = client.me()
            summary = client.get_storage_summary()
        rtt_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        console.print(f"[green]✓ API Health:[/green] {h['status']} (v{h['version']}, RTT {rtt_ms} ms)")
        console.print(f"[green]✓ Principal:[/green] {me['actor_label']} ({len(me['permissions'])} scopes granted)")
        console.print(f"[green]✓ Storage Bank:[/green] {_fmt_bytes(summary['available_bytes'])} available across {summary['healthy_accounts_count']} healthy accounts")
    except Exception as exc:
        console.print(f"[red]✗ Doctor failed:[/red] {exc}")
        raise typer.Exit(code=1)


if __name__ == "__main__":
    app()
