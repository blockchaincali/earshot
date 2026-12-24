# Earshot: guidelines for Junie

Earshot is a 60-second booth mini game: the player hears a sound in 3D on headphones and clicks where it came from on a radar.

## Project layout
- `src/game.ts`: the rules. Pure functions only (no DOM, no audio, no clock). Angles in degrees, 0 = front, clockwise.
- `src/audio.ts`: Web Audio engine. Every sound is synthesised in code and placed with an HRTF `PannerNode`. No audio files.
- `src/main.ts`: the game screen (canvas radar, round flow, results, tag entry).
- `src/store.ts`: the booth leaderboard in localStorage, synced to `board.html` with BroadcastChannel.
- `src/board.ts`: the second-monitor leaderboard.
- `tests/`: Vitest. Run with `npm test`.

## Rules for changes
- Keep `game.ts` pure and covered by tests. Any scoring change needs a test.
- No network calls, no external fonts or assets: the game must run offline at a booth.
- Original names, art and sounds only. Nothing from Riot Games titles.
- A run must stay under 90 seconds and reset itself when idle.
- Run `npm test` and `npm run build` before finishing a task.
