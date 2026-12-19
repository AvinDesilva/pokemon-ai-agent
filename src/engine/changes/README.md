# Pending engine changes

Each `.md` file here (other than this one) is an engine change that has merged, or is about to, and has no
`ENGINE_VERSION` number yet. A PR that can change a label adds exactly one, named for the change:

```
src/engine/changes/ogerpon-copies.md
```

```markdown
# Pick the right copy of a same-named Pokémon

which of several same-named copies an attach, a move or a Knock Out lands on ... (the changelog text, as plain
prose; it is re-wrapped into the header comment of policy.ts)
```

After the merge, `.github/workflows/engine-version.yml` runs `npx tsx scripts/engine-version.ts finalize` on `main`:
each pending file, in merge order, gets the next number, its text becomes that number's changelog entry in
`policy.ts`, every `ENGINE_NEXT:<slug>` in the repository becomes the number, and the file is deleted. So this
folder is empty on `main` except for a minute after a merge.

The rules, and how reports and baselines name a version before it has a number, are in `docs/engine-versions.md`.
