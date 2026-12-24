# Earshot

**Find the enemy by sound.** A 60-second booth mini game for the Cloud9 x JetBrains: Sky's The Limit Hackathon 2026, Category 3 (Event Mini Game).

Put on the headset. A footstep, a reload or a door sounds somewhere around you in 3D. Click where it came from on the radar. The screen then shows everyone watching where the sound really was, and how many degrees you were off. Ten calls, one minute, one score.

- **Play:** https://playearshot.vercel.app (headphones on)
- **Booth leaderboard (second monitor):** https://playearshot.vercel.app/board.html

## Why this game

Every tactical shooter player knows the call "one on B, I heard steps". Hearing where an enemy is before you see them is a skill pros train constantly, and aim trainers ignore it. Earshot turns it into a quick booth game: no aim needed, no tutorial, and anyone can tell in one round whether they're good at it.

## How a run works

| Call | Sound | What changes |
|---|---|---|
| 1–2 | Footsteps | Loud and clear, to learn the radar |
| 3 | A reload | A different, sharper sound |
| 4 | Footsteps | Quieter |
| 5 | A door creaking | A long, low sound |
| 6 | Footsteps | Barely audible |
| 7–8 | Two sets of steps | A chime marks your teammate. Find the enemy, not the friend |
| 9 | A quiet reload | Far off |
| 10 | Moving footsteps | Click where they stop |

**Scoring:** 1,000 points within 10° of the sound, falling to 0 at 120° off. You can click as soon as you have a read. Clicking your teammate scores nothing.

**Front/back flips:** the most common hearing mistake is mixing up a sound in front with one behind on the same side. Earshot makes sounds behind you duller, the way real ears hear them, names a flip when it happens ("Front and back flipped") and gives partial credit instead of a flat zero. The results screen gives one coaching tip based on your run.

**Ranks:** EARPLUGS IN, ROOKIE EARS, SOUND READER, TRACKER, EARSHOT, RADAR.

## Built for a booth

- **One input:** click (or tap) the radar. Nothing to learn.
- **About 60 seconds a run**, so the line keeps moving.
- **Headset check** at the start of every run: footsteps on the left, right, in front and behind, so players learn how each side sounds.
- **Spectator-friendly:** while the sound plays the screen shows only non-directional rings, so watchers can't give it away. The reveal is the moment the crowd sees.
- **Live leaderboard** on a second monitor (`board.html`): today's top ten, the sharpest ear, the latest run and a "now playing" status. It updates the moment a score is saved, through `localStorage` and `BroadcastChannel`. **No server, no account, no Wi-Fi.**
- **Resets itself:** the results screen saves and returns to the title after 20 seconds idle, and a run abandoned for three calls in a row goes back to the start.
- **Operator keys:** `F` fullscreen, `Esc` back to the title, `Ctrl+Shift+X` twice to clear the day's board.
- **Original everything:** every sound is synthesised in code with the Web Audio API and placed with an HRTF panner. There are no audio or image files, and nothing from Riot Games titles.

## Run it

```bash
npm install
npm run dev        # play at http://localhost:5173, board at /board.html
npm test           # rules and leaderboard tests (Vitest)
npm run build      # static build in dist/
```

At a booth: open `index.html` on the player screen and `board.html` on the second monitor, in the same browser profile, and press `F` in each window.

## Code

| Path | What it does |
|---|---|
| `src/game.ts` | The rules: seeded runs, scoring, front/back detection, ranks, coaching tips. Pure functions, fully tested. |
| `src/audio.ts` | The sound engine: synthesised footsteps, reloads, door creaks and the teammate chime, placed in 3D with HRTF. |
| `src/main.ts` | The game screen: radar, round flow, reveal, results, tag entry, booth idle reset. |
| `src/store.ts` | The offline leaderboard. |
| `src/board.ts` | The second-monitor board. |
| `tests/game.test.ts` | Tests for angles, runs, scoring, results and the leaderboard. |

## JetBrains tools

*To be completed with how WebStorm and Junie were used in this project.*

## License

MIT. See [LICENSE](LICENSE).
