// The artifact's database, when the page runs as a Claude artifact: the owner's answers under answers/, everyone
// else's under reviews/<their id>/.
import type { Me, Store } from '../src/handcheck/HandCheck';
import type { Ans } from '../src/handcheck/saving';

type Db = { doc(p: string): { set(d: object): Promise<void>; get(): Promise<{ exists: boolean; data(): Record<string, unknown> | undefined }> }; collection(p: string): { get(): Promise<{ docs: { data(): Record<string, unknown> | undefined }[] }> } };
type ClaudeWin = { claude?: { use(n: string): Promise<unknown> } };

/** The artifact's database, when the page runs as an artifact. */
export async function artifactStore(): Promise<Store | null> {
  const c = (window as unknown as ClaudeWin).claude;
  const db = c?.use ? (await c.use('db')) as Db | null : null;
  if (!db) return null;
  const user = await c!.use('user') as { isOwner(): Promise<boolean>; id(): Promise<string | null> } | null;
  const owner = (await user?.isOwner()) ?? false;
  const uid = owner ? null : await user?.id();
  const base = owner ? 'answers/' : uid ? `reviews/${uid}/turns/` : null;
  const meDoc = owner ? 'meta/owner' : uid ? `reviews/${uid}` : null;
  if (!base || !meDoc) return null;
  return {
    where: 'Saving to the page',
    async load() {
      const snap = await db.collection(base.slice(0, -1)).get();
      const answers: Record<string, Ans> = {};
      for (const d of snap.docs) { const v = d.data() as Ans | undefined; if (v?.key) answers[v.key.replace('#', '_')] = v; }
      const w = await db.doc(meDoc).get();
      return { answers, me: w.exists ? w.data() as Me : undefined };
    },
    put: (id, a) => db.doc(base + id).set(a),
    putMe: m => db.doc(meDoc).set({ ...m, at: new Date().toString() }),
  };
}

