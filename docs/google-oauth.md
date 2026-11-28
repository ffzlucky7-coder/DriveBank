# Google OAuth 2.0 Setup Guide

DriveBank connects to your Google Drive accounts using your own **Google Cloud OAuth 2.0 Web Application** credentials with **PKCE (`S256`)** and **AES-256-GCM** encrypted token storage. DriveBank never sends your tokens to third-party servers.

---

## Step 1 — Enable the Google Drive API

1. Open the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a new project (e.g., `DriveBank Self-Hosted`) or select an existing project you own.
3. Navigate to **APIs & Services → Library**, search for **Google Drive API**, and click **Enable**.

---

## Step 2 — Configure the OAuth Consent Screen

1. Go to **APIs & Services → OAuth consent screen** (Google Auth Platform).
2. Choose **External** (for personal `@gmail.com` accounts) or **Internal** (if restricted to your Google Workspace organization).
3. Enter your application name (`DriveBank`) and your own support/developer contact email.
4. Under **Data Access / Scopes**, add:
   - `openid`
   - `https://www.googleapis.com/auth/userinfo.email`
   - `https://www.googleapis.com/auth/userinfo.profile`
   - `https://www.googleapis.com/auth/drive` *(required to discover and upload directly into existing Google Drive folders you authorize)*
   - `https://www.googleapis.com/auth/drive.readonly` *(used when connecting an account in Read-Only mode)*
5. If your app is in **Testing** publishing status, add every Google account email you plan to connect under **Test users**.

> **Important Note on Testing vs. In Production**: Google OAuth apps left in `Testing` status expire refresh tokens after 7 days unless published to `In production` (or `Internal` on Google Workspace). DriveBank automatically detects `reauth_required` states and provides a 1-click **Reauthorize** action in **Google Accounts**.

---

## Step 3 — Create OAuth 2.0 Client Credentials

1. Navigate to **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Select **Application type**: `Web application`.
3. Under **Authorized redirect URIs**, add your exact callback URL:
   - Production HTTPS: `https://drivebank.example.com/api/v1/google-accounts/oauth/callback`
   - Local evaluation: `http://localhost:8000/api/v1/google-accounts/oauth/callback`
4. Copy the **Client ID** and **Client Secret** into your server's `.env`:
   ```ini
   GOOGLE_OAUTH_CLIENT_ID=your-client-id.apps.googleusercontent.com
   GOOGLE_OAUTH_CLIENT_SECRET=your-client-secret
   GOOGLE_OAUTH_REDIRECT_URI=https://drivebank.example.com/api/v1/google-accounts/oauth/callback
   ```
5. Restart `drivebank-api`:
   ```bash
   docker compose up -d drivebank-api drivebank-worker
   ```

---

## Step 4 — Connect & Sync Existing Folders

1. In DriveBank, open **Google Accounts → Connect Read-Write Account**.
2. Complete Google's consent screen in your browser.
3. DriveBank immediately indexes your storage quota and existing Google Drive folder hierarchy under **File Explorer → All Drives → `<Account Alias>`**.
