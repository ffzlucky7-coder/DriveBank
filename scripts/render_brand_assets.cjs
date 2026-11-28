const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const REPO = path.resolve(__dirname, "..");
const MANROPE_B64 = fs.readFileSync(path.join(REPO, "assets/fonts/ManropeVariable.woff2")).toString("base64");
const INTER_B64 = fs.readFileSync(path.join(REPO, "assets/fonts/InterVariable.woff2")).toString("base64");

function buildPrismSvg({ variant = "primary" } = {}) {
  if (variant === "monochrome") {
    return `<svg viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
  <rect x="10" y="10" width="108" height="108" rx="30" stroke="#000000" stroke-width="5.5"/>
  <rect x="30" y="34" width="68" height="24" rx="12" fill="#000000" fill-opacity="0.92"/>
  <rect x="30" y="70" width="68" height="24" rx="12" fill="#000000" fill-opacity="0.46"/>
  <circle cx="82" cy="46" r="4.5" fill="#FFFFFF"/>
  <circle cx="82" cy="82" r="4.5" fill="#FFFFFF"/>
</svg>`;
  }

  const shellTop = variant === "light" ? "#2C2C2E" : "#242426";
  const shellMid = variant === "light" ? "#1C1C1E" : "#121214";
  const shellBot = variant === "light" ? "#0D0D0F" : "#000000";

  return `<svg viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="dbShell" x1="16" y1="8" x2="112" y2="120" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${shellTop}"/>
      <stop offset="52%" stop-color="${shellMid}"/>
      <stop offset="100%" stop-color="${shellBot}"/>
    </linearGradient>
    <linearGradient id="dbSpecular" x1="14" y1="10" x2="108" y2="114" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.48"/>
      <stop offset="32%" stop-color="#FFFFFF" stop-opacity="0.10"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0.18"/>
    </linearGradient>
    <linearGradient id="dbPlateTop" x1="30" y1="30" x2="98" y2="66" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#64D2FF"/>
      <stop offset="55%" stop-color="#0A84FF"/>
      <stop offset="100%" stop-color="#0055D4"/>
    </linearGradient>
    <linearGradient id="dbPlateBot" x1="28" y1="68" x2="100" y2="96" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.97"/>
      <stop offset="100%" stop-color="#D1D1D6" stop-opacity="0.9"/>
    </linearGradient>
    <radialGradient id="dbAura" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(46 32) rotate(48) scale(72)">
      <stop offset="0%" stop-color="#0A84FF" stop-opacity="0.34"/>
      <stop offset="100%" stop-color="#0A84FF" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect x="6" y="6" width="116" height="116" rx="31" fill="url(#dbShell)"/>
  <rect x="6" y="6" width="116" height="116" rx="31" fill="url(#dbAura)"/>
  <rect x="7" y="7" width="114" height="114" rx="30" stroke="url(#dbSpecular)" stroke-width="1.8"/>
  <rect x="28" y="34" width="72" height="25" rx="12.5" fill="url(#dbPlateTop)"/>
  <rect x="28.75" y="34.75" width="70.5" height="23.5" rx="11.75" stroke="#FFFFFF" stroke-opacity="0.38" stroke-width="1.2"/>
  <circle cx="84" cy="46.5" r="4" fill="#FFFFFF" fill-opacity="0.95"/>
  <rect x="28" y="69" width="72" height="25" rx="12.5" fill="url(#dbPlateBot)"/>
  <rect x="28.75" y="69.75" width="70.5" height="23.5" rx="11.75" stroke="#FFFFFF" stroke-opacity="0.72" stroke-width="1.2"/>
  <circle cx="84" cy="81.5" r="4.5" fill="#30D158"/>
  <path d="M40 81.5H68" stroke="#1C1C1E" stroke-opacity="0.22" stroke-width="3.2" stroke-linecap="round"/>
  ${
    variant === "drive"
      ? `<rect x="34" y="106" width="60" height="7" rx="3.5" fill="#0A84FF"/>`
      : ""
  }
</svg>`;
}

function packIco(sizedPngBuffers) {
  const valid = sizedPngBuffers.filter(([sz]) => sz <= 256);
  const count = valid.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const entries = [];
  const blobs = [];
  let offset = 6 + 16 * count;
  for (const [sz, buf] of valid) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(sz === 256 ? 0 : sz, 0);
    entry.writeUInt8(sz === 256 ? 0 : sz, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(buf.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    blobs.push(buf);
    offset += buf.length;
  }
  return Buffer.concat([header, ...entries, ...blobs]);
}

function nativeImageToBmp24(img) {
  const { width, height } = img.getSize();
  const bgra = img.toBitmap();
  const rowStride = Math.ceil((width * 3) / 4) * 4;
  const pixelDataSize = rowStride * height;
  const fileSize = 54 + pixelDataSize;
  const out = Buffer.alloc(fileSize);

  out.write("BM", 0, 2, "ascii");
  out.writeUInt32LE(fileSize, 2);
  out.writeUInt32LE(0, 6);
  out.writeUInt32LE(54, 10);

  out.writeUInt32LE(40, 14);
  out.writeInt32LE(width, 18);
  out.writeInt32LE(height, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(0, 30);
  out.writeUInt32LE(pixelDataSize, 34);
  out.writeInt32LE(2835, 38);
  out.writeInt32LE(2835, 42);
  out.writeUInt32LE(0, 46);
  out.writeUInt32LE(0, 50);

  for (let y = 0; y < height; y += 1) {
    const srcRow = (height - 1 - y) * width * 4;
    const dstRow = 54 + y * rowStride;
    for (let x = 0; x < width; x += 1) {
      const si = srcRow + x * 4;
      const di = dstRow + x * 3;
      out[di] = bgra[si];
      out[di + 1] = bgra[si + 1];
      out[di + 2] = bgra[si + 2];
    }
  }
  return out;
}

const FONT_CSS = `
  @font-face {
    font-family: 'ManropeVar';
    src: url(data:font/woff2;base64,${MANROPE_B64}) format('woff2');
    font-weight: 200 800;
  }
  @font-face {
    font-family: 'InterVar';
    src: url(data:font/woff2;base64,${INTER_B64}) format('woff2');
    font-weight: 100 900;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
`;

function buildHeroBannerHtml(width, height) {
  const prismSvg = buildPrismSvg({ variant: "primary" });
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<style>
  ${FONT_CSS}
  html, body {
    width: ${width}px;
    height: ${height}px;
    overflow: hidden;
    background: transparent;
    font-family: 'InterVar', system-ui, sans-serif;
    color: #F8FAFC;
    -webkit-font-smoothing: antialiased;
  }
  .canvas {
    position: relative;
    width: 100%;
    height: 100%;
    border-radius: 36px;
    border: 1.5px solid rgba(255, 255, 255, 0.14);
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 92px;
    background:
      radial-gradient(960px 560px at 14% 16%, rgba(10, 132, 255, 0.18), transparent 62%),
      radial-gradient(880px 580px at 88% 72%, rgba(100, 210, 255, 0.10), transparent 64%),
      linear-gradient(155deg, #0A0A0C 0%, #000000 62%, #08080A 100%);
  }
  .grid-overlay {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(to right, rgba(148, 163, 184, 0.055) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(148, 163, 184, 0.055) 1px, transparent 1px);
    background-size: 56px 56px;
    mask-image: radial-gradient(ellipse 85% 80% at 50% 50%, #000 35%, transparent 100%);
    -webkit-mask-image: radial-gradient(ellipse 85% 80% at 50% 50%, #000 35%, transparent 100%);
  }
  .top-beam {
    position: absolute;
    top: 0;
    left: 8%;
    right: 8%;
    height: 2px;
    background: linear-gradient(90deg, transparent, rgba(125, 211, 252, 0.72), rgba(59, 130, 246, 0.9), transparent);
  }
  .left {
    position: relative;
    z-index: 2;
    max-width: 1080px;
  }
  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    padding: 9px 20px;
    border-radius: 999px;
    background: rgba(28, 28, 30, 0.85);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.18), 0 8px 24px rgba(0,0,0,0.45);
    margin-bottom: 28px;
  }
  .eyebrow-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: #30D158;
    box-shadow: 0 0 12px #30D158;
  }
  .eyebrow-text {
    font-family: 'ManropeVar', sans-serif;
    font-size: 14px;
    font-weight: 800;
    letter-spacing: 0.16em;
    text-transform: uppercase;
    color: #E5E5EA;
  }
  .brand-row {
    display: flex;
    align-items: center;
    gap: 30px;
    margin-bottom: 22px;
  }
  .icon-shell {
    width: 124px;
    height: 124px;
    flex-shrink: 0;
    filter: drop-shadow(0 24px 42px rgba(10, 132, 255, 0.34));
  }
  .title {
    font-family: 'ManropeVar', sans-serif;
    font-size: 114px;
    font-weight: 800;
    line-height: 0.96;
    letter-spacing: -0.048em;
    background: linear-gradient(180deg, #FFFFFF 28%, #E5E5EA 78%, #AEAEB2 100%);
    -webkit-background-clip: text;
    -webkit-text-fill-color: transparent;
  }
  .tagline {
    font-family: 'ManropeVar', sans-serif;
    font-size: 34px;
    font-weight: 700;
    letter-spacing: -0.025em;
    color: #FFFFFF;
    margin-bottom: 16px;
  }
  .subcopy {
    font-size: 20px;
    font-weight: 450;
    line-height: 1.5;
    color: #8E8E93;
    max-width: 860px;
    margin-bottom: 32px;
  }
  .pills {
    display: grid;
    grid-template-columns: repeat(2, max-content);
    gap: 12px;
  }
  .pill {
    padding: 10px 18px;
    border-radius: 999px;
    background: rgba(28, 28, 30, 0.85);
    border: 1px solid rgba(255, 255, 255, 0.12);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.08);
    font-size: 15.5px;
    font-weight: 600;
    color: #F2F2F7;
    display: inline-flex;
    align-items: center;
    gap: 9px;
  }
  .pill-accent {
    color: #0A84FF;
    font-weight: 800;
  }
  .right {
    position: relative;
    z-index: 2;
    width: 980px;
    height: 640px;
    display: flex;
    align-items: center;
    justify-content: center;
    perspective: 1600px;
  }
  .glass-window {
    width: 920px;
    border-radius: 30px;
    background: rgba(28, 28, 30, 0.86);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow:
      0 42px 90px -18px rgba(0, 0, 0, 0.88),
      0 0 60px -12px rgba(10, 132, 255, 0.2),
      inset 0 1.5px 0 rgba(255, 255, 255, 0.24);
    transform: rotateY(-9deg) rotateX(4deg);
    padding: 24px;
  }
  .win-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 18px;
    border-bottom: 1px solid rgba(148, 163, 184, 0.14);
    margin-bottom: 20px;
  }
  .win-crumb {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: 15px;
    font-weight: 700;
    color: #F1F5F9;
  }
  .crumb-badge {
    padding: 4px 11px;
    border-radius: 999px;
    background: rgba(59, 130, 246, 0.2);
    border: 1px solid rgba(96, 165, 250, 0.35);
    color: #93C5FD;
    font-size: 12px;
    font-weight: 700;
  }
  .island {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    padding: 8px 18px;
    border-radius: 999px;
    background: linear-gradient(90deg, rgba(15, 23, 42, 0.95), rgba(30, 58, 138, 0.65));
    border: 1px solid rgba(56, 189, 248, 0.45);
    box-shadow: 0 8px 24px rgba(14, 165, 233, 0.24);
    font-size: 14px;
    font-weight: 700;
    color: #F8FAFC;
  }
  .island-ring {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    border: 2.5px solid #38BDF8;
  }
  .pool-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 22px 26px;
    border-radius: 20px;
    background: rgba(15, 23, 42, 0.72);
    border: 1px solid rgba(148, 163, 184, 0.16);
    margin-bottom: 16px;
  }
  .pool-num {
    font-family: 'ManropeVar', sans-serif;
    font-size: 44px;
    font-weight: 800;
    letter-spacing: -0.035em;
    color: #FFFFFF;
  }
  .pool-sub {
    font-size: 14px;
    color: #94A3B8;
    margin-top: 4px;
  }
  .bar-wrap {
    width: 280px;
  }
  .bar-track {
    height: 10px;
    border-radius: 999px;
    background: rgba(51, 65, 85, 0.7);
    overflow: hidden;
    margin-top: 8px;
  }
  .bar-fill {
    width: 34%;
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, #2563EB, #38BDF8);
  }
  .file-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .file-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 18px;
    border-radius: 16px;
    background: rgba(30, 41, 59, 0.48);
    border: 1px solid rgba(148, 163, 184, 0.12);
    font-size: 15px;
  }
  .file-name {
    font-weight: 700;
    color: #F1F5F9;
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .tag-ok {
    padding: 4px 10px;
    border-radius: 8px;
    background: rgba(16, 185, 129, 0.16);
    color: #34D399;
    font-size: 12.5px;
    font-weight: 700;
  }
  .tag-agent {
    padding: 4px 10px;
    border-radius: 8px;
    background: rgba(99, 102, 241, 0.2);
    color: #A5B4FC;
    font-size: 12.5px;
    font-weight: 700;
  }
</style>
</head>
<body>
  <div class="canvas">
    <div class="grid-overlay"></div>
    <div class="top-beam"></div>

    <div class="left">
      <div class="eyebrow">
        <span class="eyebrow-dot"></span>
        <span class="eyebrow-text">Apple Liquid Glass &bull; Open Source v3.0</span>
      </div>

      <div class="brand-row">
        <div class="icon-shell">${prismSvg}</div>
        <div class="title">DriveBank</div>
      </div>

      <div class="tagline">All your drives. Shared folders. AI-native Workspace.</div>
      <div class="subcopy">
        Unify multiple Google Drive accounts &amp; Shared Drives with deterministic Physical &amp; Pooled routing,
        Windows 10/11 Virtual Drive (Z:), zero-staging SHA-256 streaming, and 30-tool AI Agent MCP.
      </div>

      <div class="pills">
        <div class="pill"><span class="pill-accent">&#9670;</span> Apple Liquid Glass &amp; Finder List UI</div>
        <div class="pill"><span class="pill-accent">&#9670;</span> Full Shared Drives &amp; Shared with me</div>
        <div class="pill"><span class="pill-accent">&#9670;</span> 30-Tool Muse Create / Edit / Delete</div>
        <div class="pill"><span class="pill-accent">&#9670;</span> Native Windows 10/11 + Z: Drive</div>
      </div>
    </div>

    <div class="right">
      <div class="glass-window">
        <div class="win-top">
          <div class="win-crumb">
            <span>All Drives &rsaquo; Studio Vault 01 &rsaquo; Cinema Masters 2026</span>
            <span class="crumb-badge">Physical Google Drive Folder</span>
          </div>
          <div class="island">
            <span class="island-ring"></span>
            <span>&uarr; 48.4 MB/s &bull; Streaming</span>
          </div>
        </div>

        <div class="pool-card">
          <div>
            <div style="font-size:12px;font-weight:800;letter-spacing:0.1em;text-transform:uppercase;color:#60A5FA;margin-bottom:4px;">Unified Cloud Pool</div>
            <div class="pool-num">12.00 TB</div>
            <div class="pool-sub">8.50 TB free across 2 verified Google Drive accounts &bull; Windows Z: Mounted</div>
          </div>
          <div class="bar-wrap">
            <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700;color:#CBD5E1;">
              <span>Pool Utilization</span>
              <span style="color:#38BDF8;">29.2%</span>
            </div>
            <div class="bar-track"><div class="bar-fill"></div></div>
          </div>
        </div>

        <div class="file-list">
          <div class="file-row">
            <div class="file-name">
              <span style="color:#38BDF8;">&#9635;</span>
              <span>Scene01_ProRes4444_Master.mov</span>
              <span class="tag-agent">Muse Production Agent</span>
            </div>
            <div style="display:flex;align-items:center;gap:12px;">
              <span style="color:#94A3B8;font-weight:600;">18.40 GB</span>
              <span class="tag-ok">&#10003; SHA-256 Verified</span>
            </div>
          </div>

          <div class="file-row">
            <div class="file-name">
              <span style="color:#38BDF8;">&#9635;</span>
              <span>Spatial_Mix_Atmos_24bit.wav</span>
            </div>
            <div style="display:flex;align-items:center;gap:12px;">
              <span style="color:#94A3B8;font-weight:600;">1.45 GB</span>
              <span class="tag-ok">&#10003; SHA-256 Verified</span>
            </div>
          </div>

          <div class="file-row" style="border-color:rgba(56,189,248,0.34);background:rgba(30,58,138,0.28);">
            <div class="file-name">
              <span style="color:#60A5FA;">&#128274;</span>
              <span>Authorized Agent Grant: Cinema Masters 2026</span>
            </div>
            <span class="crumb-badge">Read &bull; Upload &bull; Subfolders</span>
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

async function renderHtmlToImage(win, html, width, height) {
  await win.setContentSize(width, height);
  const dataUrl = "data:text/html;charset=utf-8," + encodeURIComponent(html);
  await win.loadURL(dataUrl);
  await new Promise((r) => setTimeout(r, 260));
  return win.webContents.capturePage({ x: 0, y: 0, width, height });
}

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({
      width: 2400,
      height: 840,
      show: false,
      frame: false,
      transparent: true,
      webPreferences: { offscreen: false, contextIsolation: true },
    });

    const brandDir = path.join(REPO, "assets/branding");
    const iconsDir = path.join(REPO, "assets/icons");
    const deskAssets = path.join(REPO, "apps/desktop/assets");
    const webPublic = path.join(REPO, "apps/web/public");
    for (const d of [brandDir, iconsDir, deskAssets, webPublic]) {
      fs.mkdirSync(d, { recursive: true });
    }

    const svgPrimary = buildPrismSvg({ variant: "primary" });
    const svgLight = buildPrismSvg({ variant: "light" });
    const svgMono = buildPrismSvg({ variant: "monochrome" });

    fs.writeFileSync(path.join(brandDir, "logo-primary.svg"), svgPrimary);
    fs.writeFileSync(path.join(brandDir, "logo-dark.svg"), svgPrimary);
    fs.writeFileSync(path.join(brandDir, "logo-light.svg"), svgLight);
    fs.writeFileSync(path.join(brandDir, "logo-monochrome.svg"), svgMono);
    fs.writeFileSync(path.join(brandDir, "github-avatar.svg"), svgPrimary);
    fs.writeFileSync(path.join(webPublic, "logo.svg"), svgPrimary);

    const heroImg = await renderHtmlToImage(win, buildHeroBannerHtml(2400, 840), 2400, 840);
    const heroPng = heroImg.toPNG();
    fs.writeFileSync(path.join(brandDir, "readme-banner.png"), heroPng);

    const ogImg = heroImg.resize({ width: 1200, height: 630, quality: "best" });
    fs.writeFileSync(path.join(brandDir, "og-preview.png"), ogImg.toPNG());
    fs.writeFileSync(path.join(webPublic, "og-preview.png"), ogImg.toPNG());

    const iconHtml = (svg) => `<!doctype html><html><body style="margin:0;padding:0;background:transparent;overflow:hidden;width:512px;height:512px;">${svg}</body></html>`;
    const masterApp512 = await renderHtmlToImage(win, iconHtml(svgPrimary), 512, 512);
    const masterDrive512 = await renderHtmlToImage(win, iconHtml(buildPrismSvg({ variant: "drive" })), 512, 512);

    const sizes = [16, 24, 32, 48, 64, 128, 256, 512];
    const appSized = [];
    const driveSized = [];
    for (const sz of sizes) {
      const resized = sz === 512 ? masterApp512 : masterApp512.resize({ width: sz, height: sz, quality: "best" });
      const buf = resized.toPNG();
      fs.writeFileSync(path.join(iconsDir, `icon-${sz}.png`), buf);
      appSized.push([sz, buf]);

      if (sz <= 256) {
        const dRes = masterDrive512.resize({ width: sz, height: sz, quality: "best" });
        driveSized.push([sz, dRes.toPNG()]);
      }
    }

    fs.writeFileSync(path.join(brandDir, "github-avatar.png"), masterApp512.toPNG());
    fs.writeFileSync(path.join(deskAssets, "icon.png"), masterApp512.resize({ width: 256, height: 256, quality: "best" }).toPNG());
    fs.writeFileSync(path.join(deskAssets, "icon-256.png"), masterApp512.resize({ width: 256, height: 256, quality: "best" }).toPNG());
    fs.writeFileSync(path.join(deskAssets, "drive.png"), masterDrive512.resize({ width: 256, height: 256, quality: "best" }).toPNG());

    const trayBuf = masterApp512.resize({ width: 32, height: 32, quality: "best" }).toPNG();
    fs.writeFileSync(path.join(iconsDir, "tray.png"), trayBuf);
    fs.writeFileSync(path.join(deskAssets, "tray.png"), trayBuf);

    const appIco = packIco(appSized.filter(([s]) => [16, 24, 32, 48, 64, 128, 256].includes(s)));
    const favIco = packIco(appSized.filter(([s]) => [16, 32, 48].includes(s)));
    const drvIco = packIco(driveSized.filter(([s]) => [16, 32, 48, 64, 128, 256].includes(s)));

    fs.writeFileSync(path.join(iconsDir, "icon.ico"), appIco);
    fs.writeFileSync(path.join(deskAssets, "icon.ico"), appIco);
    fs.writeFileSync(path.join(iconsDir, "favicon.ico"), favIco);
    fs.writeFileSync(path.join(webPublic, "favicon.ico"), favIco);
    fs.writeFileSync(path.join(iconsDir, "drive.ico"), drvIco);
    fs.writeFileSync(path.join(deskAssets, "drive.ico"), drvIco);

    const sidebarHtml = `<!doctype html><html><head><style>${FONT_CSS}</style></head>
      <body style="margin:0;width:164px;height:314px;overflow:hidden;background:linear-gradient(175deg,#1C1C1E 0%,#000000 68%,#0A0A0C 100%);color:#FFF;font-family:'ManropeVar',sans-serif;display:flex;flex-direction:column;justify-content:space-between;padding:22px 16px;">
        <div>
          <div style="width:58px;height:58px;margin-bottom:14px;">${svgPrimary}</div>
          <div style="font-size:20px;font-weight:800;letter-spacing:-0.03em;color:#FFFFFF;">DriveBank</div>
          <div style="display:inline-block;margin-top:6px;padding:3px 8px;border-radius:99px;background:rgba(10,132,255,0.2);border:1px solid rgba(10,132,255,0.45);font-size:9.5px;font-weight:800;color:#64D2FF;letter-spacing:0.08em;">V3.0 LIQUID GLASS</div>
          <div style="margin-top:14px;font-family:'InterVar',sans-serif;font-size:10.5px;line-height:1.45;color:#8E8E93;">All your drives.<br/>One intelligent workspace.</div>
        </div>
        <div style="font-family:'InterVar',sans-serif;font-size:9.5px;color:#636366;border-top:1px solid rgba(255,255,255,0.12);padding-top:10px;">
          Windows 10 / 11 x64<br/>Apache-2.0 Open Source
        </div>
      </body></html>`;
    const sidebarImg = await renderHtmlToImage(win, sidebarHtml, 164, 314);
    fs.writeFileSync(path.join(deskAssets, "installerSidebar.bmp"), nativeImageToBmp24(sidebarImg));

    const headerHtml = `<!doctype html><html><head><style>${FONT_CSS}</style></head>
      <body style="margin:0;width:150px;height:57px;overflow:hidden;background:linear-gradient(135deg,#000000 0%,#1C1C1E 100%);color:#FFF;font-family:'ManropeVar',sans-serif;display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:0 12px;">
        <div style="text-align:right;">
          <div style="font-size:12px;font-weight:800;letter-spacing:-0.02em;color:#FFFFFF;">DriveBank</div>
          <div style="font-size:9px;font-weight:700;color:#0A84FF;">v3.0.0</div>
        </div>
        <div style="width:32px;height:32px;">${svgPrimary}</div>
      </body></html>`;
    const headerImg = await renderHtmlToImage(win, headerHtml, 150, 57);
    fs.writeFileSync(path.join(deskAssets, "installerHeader.bmp"), nativeImageToBmp24(headerImg));

    console.log("STUDIO_ASSETS_RENDERED_OK");
    app.quit();
  } catch (err) {
    console.error("ASSET_RENDER_ERR:", err);
    process.exit(1);
  }
});
