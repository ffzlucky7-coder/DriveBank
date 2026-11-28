# AI Agent & Muse Connectors Guide (MCP, REST, SDKs & CLI)

DriveBank V3 provides first-class, least-privilege storage access for **Meta Muse** (`dbk_muse_...`) and **any MCP- or REST-compatible AI agent** (`dbk_agent_...`, including Claude Desktop, Cursor, Windsurf, custom LangGraph/OpenAI agents, and CI pipelines).

---

## Workflow: Sharing an Existing Google Drive Folder with an Agent

1. **Connect a Google Drive account** in `Read & Write` mode (**Google Accounts**).
2. **Issue a Connector Credential** in **Agent Connectors**:
   - Choose `Meta Muse (dbk_muse_)` or `Generic AI Agent (dbk_agent_)`.
   - Leave **Full Connected Google Drives Access** **OFF** to enforce strict per-folder least privilege.
   - Copy the one-time token (`dbk_muse_...` or `dbk_agent_...`) into your agent's secret store.
3. **Grant Folder Access in File Explorer**:
   - Navigate to **File Explorer → All Drives → `<Account>`** and right-click any existing Google Drive folder.
   - Click **Grant agent access**.
   - Select the connector and toggle exact capabilities (`Read`, `Upload`, `Create subfolders`, `Rename`, `Move`, `Trash`, `Restore`, and `Recursive`).
   - Click **Save Folder Access**. You can inspect or revoke grants anytime in **Agent Connectors → Authorized Folders**.
4. **Agent Browses & Uploads Directly to That Physical Folder**:
   - When the agent calls `drivebank_list_authorized_folders` and uploads to that `folder_id`, DriveBank verifies the connector's grant, checks Google Drive's `canAddChildren` capability, streams the file **directly into that exact Google Drive folder**, confirms Google Drive's returned `parents` metadata, and updates your real-time **Transfer Island** and **Agent Activity** feed!

---

## Remote Streamable HTTP MCP Configuration

Point your MCP client to `https://<your-domain>/mcp` with Bearer authentication:

```json
{
  "mcpServers": {
    "drivebank": {
      "type": "streamable-http",
      "url": "https://drivebank.example.com/mcp",
      "headers": {
        "Authorization": "Bearer dbk_agent_REPLACE_WITH_SCOPED_TOKEN"
      }
    }
  }
}
```

### Complete 30-Tool MCP Catalog

| Category | Tools |
| :--- | :--- |
| **Folder Discovery & Routing (New in V3)** | `drivebank_list_authorized_folders`, `drivebank_get_folder_info`, `drivebank_list_folder_contents`, `drivebank_search_folders`, `drivebank_resolve_folder`, `drivebank_get_authorized_destinations` |
| **Storage & Projects** | `drivebank_get_storage_summary`, `drivebank_list_projects`, `drivebank_create_project`, `drivebank_get_project_manifest`, `drivebank_verify_connector` |
| **File & Tree Operations (Real Drive Create/Edit/Delete)** | `drivebank_list_files`, `drivebank_search_files`, `drivebank_get_file_metadata`, `drivebank_create_folder`, `drivebank_create_file`, `drivebank_edit_file`, `drivebank_rename_file`, `drivebank_copy_file`, `drivebank_move_file`, `drivebank_trash_file`, `drivebank_restore_file`, `drivebank_delete_file` |
| **Streaming Uploads, Downloads & Checkpoints** | `drivebank_start_upload_session`, `drivebank_recover_upload_session`, `drivebank_upload_small_file`, `drivebank_write_text`, `drivebank_read_text`, `drivebank_get_download_url`, `drivebank_save_project_manifest` |

---

## Python SDK, TypeScript SDK & CLI Examples

### Python SDK (`drivebank_sdk`)
```python
from drivebank_sdk import DriveBankClient

client = DriveBankClient(
    base_url="https://drivebank.example.com",
    token="dbk_agent_...",
)

# List explicitly authorized Google Drive folders
folders = client.list_authorized_folders()
target = folders[0]  # PHYSICAL_PROVIDER_FOLDER

# Stream a large file directly into that real Google Drive folder with SHA-256 verification
result = client.upload_file("render_master_4k.mov", folder_id=target["id"])
print(result["destination_type"], result["sha256"])
```

### TypeScript SDK (`@drivebank/sdk`)
```ts
import { DriveBankClient } from "@drivebank/sdk";

const client = new DriveBankClient({
  baseUrl: "https://drivebank.example.com",
  token: process.env.DRIVEBANK_TOKEN,
});

const destinations = await client.getAuthorizedDestinations();
console.log(destinations.physical_folders);
```

### CLI (`drivebank`)
```bash
export DRIVEBANK_URL="https://drivebank.example.com"
export DRIVEBANK_TOKEN="dbk_agent_..."

drivebank folders
drivebank upload ./dataset.parquet /DriveBank --folder-id <authorized-folder-id>
```
