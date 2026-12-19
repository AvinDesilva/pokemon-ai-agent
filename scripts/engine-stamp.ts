// Which engine a report was made with. Before a change merges it has no number (docs/engine-versions.md), so a report
// from its branch records the number it builds on and the pending change: "36+ogerpon-copies". After the merge the same
// engine is the number finalize gave it; the PR's last comment and the policy.ts changelog say which.
import { existsSync, readdirSync } from 'node:fs';
import { CHANGES_README } from '../src/engine/versioning';
import { ENGINE_VERSION } from '../src/engine/policy';

export const POLICY = 'src/engine/policy.ts';
export const CHANGES_DIR = 'src/engine/changes';

/** Pending change names on this checkout, read from the files in src/engine/changes. */
export function pendingSlugs(): string[] {
  const dir = new URL(`../${CHANGES_DIR}/`, import.meta.url);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter(f => f.endsWith('.md') && f !== CHANGES_README).map(f => f.slice(0, -3)).sort();
}

export interface EngineStamp { engineVersion: number; pending?: string[] }

export function engineStamp(): EngineStamp {
  const pending = pendingSlugs();
  return pending.length ? { engineVersion: ENGINE_VERSION, pending } : { engineVersion: ENGINE_VERSION };
}

/** "36", or "36+ogerpon-copies" on a branch with a pending change. */
export function stampText(s: EngineStamp = engineStamp()): string {
  return [String(s.engineVersion), ...(s.pending ?? [])].join('+');
}
