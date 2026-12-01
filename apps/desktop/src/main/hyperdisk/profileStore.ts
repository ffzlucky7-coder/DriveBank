import fs from "node:fs";
import path from "node:path";

export interface StartupRangeSample {
  relPath: string;
  offset: number;
  size: number;
  orderIndex: number;
}

export interface PersistedAppStreamProfile {
  appKey: string;
  updatedAt: string;
  launchCount: number;
  startupRanges: StartupRangeSample[];
  transitions: Record<string, Record<string, number>>;
  prefetchDispatchedCount: number;
  prefetchHitCount: number;
}

export class HyperDiskProfileStore {
  private readonly profilesDir: string;
  private readonly cache = new Map<string, PersistedAppStreamProfile>();

  constructor(stateDir: string) {
    this.profilesDir = path.join(stateDir, "profiles");
    fs.mkdirSync(this.profilesDir, { recursive: true });
  }

  private profilePath(appKey: string): string {
    const safe = appKey.replace(/[^a-zA-Z0-9._-]/g, "_");
    return path.join(this.profilesDir, `${safe}.json`);
  }

  getOrCreate(appKey: string): PersistedAppStreamProfile {
    const existing = this.cache.get(appKey);
    if (existing) return existing;
    const file = this.profilePath(appKey);
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as PersistedAppStreamProfile;
        this.cache.set(appKey, parsed);
        return parsed;
      } catch {
        // recover blank
      }
    }
    const created: PersistedAppStreamProfile = {
      appKey,
      updatedAt: new Date().toISOString(),
      launchCount: 0,
      startupRanges: [],
      transitions: {},
      prefetchDispatchedCount: 0,
      prefetchHitCount: 0,
    };
    this.cache.set(appKey, created);
    return created;
  }

  save(profile: PersistedAppStreamProfile): void {
    profile.updatedAt = new Date().toISOString();
    this.cache.set(profile.appKey, profile);
    fs.mkdirSync(this.profilesDir, { recursive: true });
    const file = this.profilePath(profile.appKey);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(profile, null, 2), "utf8");
    fs.renameSync(tmp, file);
  }

  recordStartupSequence(appKey: string, samples: StartupRangeSample[]): void {
    const prof = this.getOrCreate(appKey);
    prof.launchCount += 1;
    // Merge unique (relPath, offset, size) capped at 600 startup critical reads
    const seen = new Set(prof.startupRanges.map((s) => `${s.relPath}|${s.offset}|${s.size}`));
    for (const s of samples) {
      const k = `${s.relPath}|${s.offset}|${s.size}`;
      if (!seen.has(k)) {
        seen.add(k);
        prof.startupRanges.push(s);
      }
    }
    if (prof.startupRanges.length > 600) {
      prof.startupRanges = prof.startupRanges.slice(0, 600);
    }
    this.save(prof);
  }

  recordFileTransition(appKey: string, prevFile: string, nextFile: string): void {
    if (!prevFile || !nextFile || prevFile === nextFile) return;
    const prof = this.getOrCreate(appKey);
    const row = prof.transitions[prevFile] || {};
    row[nextFile] = (row[nextFile] || 0) + 1;
    prof.transitions[prevFile] = row;
    this.save(prof);
  }

  predictNextFiles(appKey: string, currentFile: string, limit = 3): Array<{ relPath: string; confidence: number }> {
    const prof = this.getOrCreate(appKey);
    const row = prof.transitions[currentFile];
    if (!row) return [];
    const total = Object.values(row).reduce((a, b) => a + b, 0);
    if (total <= 0) return [];
    return Object.entries(row)
      .map(([relPath, cnt]) => ({ relPath, confidence: cnt / total }))
      .filter((x) => x.confidence >= 0.25)
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, limit);
  }

  recordPrefetchOutcome(appKey: string, dispatched: number, hit: number): void {
    const prof = this.getOrCreate(appKey);
    prof.prefetchDispatchedCount += dispatched;
    prof.prefetchHitCount += hit;
    this.save(prof);
  }
}
