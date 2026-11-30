const fs = require("node:fs");
const path = require("node:path");
const ResEdit = require("resedit");

/**
 * Pure-JS Windows PE resource & icon embedder invoked by electron-builder's afterPack hook.
 * Avoids downloading/extracting winCodeSign-2.6.0.7z (which contains macOS symlinks that fail on
 * non-elevated Windows hosts) while still embedding DriveBank's custom multi-size icon.ico and
 * product metadata into DriveBank.exe before NSIS / Portable / MSI installers are built.
 */
module.exports = async function applyWinExeIcon(context) {
  if (context.electronPlatformName !== "win32") {
    return;
  }

  const productFilename = context.packager.appInfo.productFilename || "DriveBank";
  const exePath = path.join(context.appOutDir, `${productFilename}.exe`);
  if (!fs.existsSync(exePath)) {
    throw new Error(`Expected packaged Windows executable not found: ${exePath}`);
  }

  const candidateIcons = [
    path.resolve(context.packager.projectDir, "assets", "icon.ico"),
    path.resolve(context.appOutDir, "resources", "app.asar.unpacked", "assets", "icon.ico"),
    path.resolve(__dirname, "..", "..", "apps", "desktop", "assets", "icon.ico"),
  ];
  const iconPath = candidateIcons.find((p) => fs.existsSync(p));
  if (!iconPath) {
    throw new Error(`DriveBank icon.ico not found in any expected path: ${candidateIcons.join(", ")}`);
  }

  const exeBuffer = fs.readFileSync(exePath);
  const iconBuffer = fs.readFileSync(iconPath);

  const executable = ResEdit.NtExecutable.from(exeBuffer);
  const resource = ResEdit.NtExecutableResource.from(executable);
  const iconFile = ResEdit.Data.IconFile.from(iconBuffer);
  const iconDatas = iconFile.icons.map((item) => item.data);

  const existingGroups = ResEdit.Resource.IconGroupEntry.fromEntries(resource.entries);
  if (existingGroups.length > 0) {
    for (const grp of existingGroups) {
      ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
        resource.entries,
        grp.id,
        grp.lang,
        iconDatas
      );
    }
  } else {
    ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
      resource.entries,
      1,
      1033,
      iconDatas
    );
  }

  const versionInfos = ResEdit.Resource.VersionInfo.fromEntries(resource.entries);
  for (const vi of versionInfos) {
    const langs = vi.getAllLanguagesForStringValues();
    const targetLang = langs[0] || { lang: 1033, codepage: 1200 };
    vi.setStringValues(targetLang, {
      ProductName: "DriveBank",
      FileDescription: "DriveBank Desktop V3 — All your drives. One intelligent workspace.",
      CompanyName: "Lucky Kuntal",
      InternalName: "DriveBank",
      OriginalFilename: `${productFilename}.exe`,
      LegalCopyright: "Copyright (c) 2026 Lucky Kuntal (Apache-2.0)",
      ProductVersion: "3.0.0.0",
      FileVersion: "3.0.0.0",
    });
    if (typeof vi.setFileVersion === "function") {
      vi.setFileVersion(3, 0, 0, 0, targetLang.lang);
    }
    if (typeof vi.setProductVersion === "function") {
      vi.setProductVersion(3, 0, 0, 0, targetLang.lang);
    }
    vi.outputToResourceEntries(resource.entries);
  }

  resource.outputResource(executable);
  fs.writeFileSync(exePath, Buffer.from(executable.generate()));
  console.log(
    `[apply_win_exe_icon] Embedded ${iconDatas.length} icon frames from ${path.basename(iconPath)} into ${exePath}`
  );
};
