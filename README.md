<div align="center">

![Seaside Study Room](docs/cover.jpg)

# Seaside Study Room · 海景自习室

**A cozy, watercolour-storybook study room by the sea — in your browser.**

Pick a seat by the window, write down what you're focusing on, and study to the sound of waves<br>
while a few classmates quietly do the same.

three.js · Preact · TypeScript · Vite · Blender (scripted, headless)

</div>

---

## What it is

A single-player focus timer you can walk around in. The whole game is a little seaside library drawn like a watercolour picture book: honey-wood floors, sheer curtains, ivy leaves throwing dappled shadows across the desks, and a sea you can watch for as long as you like.

- **Sit down and focus.** Choose any seat, type what you're working on, and a tiny timer sits in the corner while everything else gets out of the way. When you take a break, mark it done (or not) and it goes into your records.
- **Take a break.** Walk to the lounge for a cup of tea, pin a sticky note on the cork board, or lie on a deck chair on the terrace and watch the sailboat drift by.
- **Never study alone.** Six classmates share the room: four studying, two on a break, each with a little name-and-status bubble.
- **Make it yours.** Six hairstyles, glasses, headphones, a beanie, and soft pastel colours, all previewed in 3D.
- **See your progress.** Daily check-in stamp, streak, a six-month study calendar, and a list of everything you've finished.
- **Sounds like the sea.** Music tracks crossfade in random order. The waves are muffled in the library and come through clearer and louder as you walk out onto the terrace. Rain is optional.
- **Everything stays on your device.** No account, no server; your records live in the browser's local storage.
- **Five languages: 简体中文 / 繁體中文 / 日本語 / 한국어 / English.** The interface follows your browser's language, and you can switch in the settings.
- **Phones and tablets too (手机和平板).** Touch controls with a joystick, tap-to-walk and pinch zoom; portrait for studying with the phone propped up, landscape for walking around. Phones start at 30 fps and medium quality to stay cool.

## A walk around

| | |
|---|---|
| ![The library, with classmates studying at the long tables](docs/screenshots/spawn.jpg) | ![The whole library, seen from the corner](docs/screenshots/library.jpg) |
| **The library.** Long tables, a window counter facing the sea, and classmates at work. | **Sunlight** through four big windows and a curtain of ivy. |
| ![The lounge, looking out to the terrace](docs/screenshots/lounge.jpg) | ![The view from the lounge sofa](docs/screenshots/sofa-view.jpg) |
| **The lounge.** Sofas, beanbags, and the share wall full of sticky notes. | **From the sofa,** the sea and the sailboat framed by the terrace door. |
| ![The terrace with deck chairs, parasol and palm trees](docs/screenshots/terrace.jpg) | ![The tea counter in the lounge](docs/screenshots/tea.jpg) |
| **The terrace.** Deck chairs, a parasol, palm trees and the beach. | **The tea counter,** for when you need a break. |

## Focusing

| | |
|---|---|
| ![The focus card](docs/screenshots/focus-card.jpg) | ![Focusing: only a small timer in the corner](docs/screenshots/focus-hud.jpg) |
| **Sit down** and write what you're working on (it remembers where you left off). | **While you focus,** only a small timer stays in the corner. Nothing else covers the view. |
| ![The daily check-in stamp](docs/screenshots/stamp.jpg) | ![Sticky notes on the share wall](docs/screenshots/wall.jpg) |
| **25 minutes a day** earns the daily stamp. | **The share wall,** for a word of encouragement. |

![Profile: name, 3D preview, outfit, stats, study calendar and records](docs/screenshots/profile.jpg)

| | |
|---|---|
| ![Seated in third person at the window counter](docs/screenshots/seated-third.jpg) | ![Settings in Japanese](docs/screenshots/settings-ja.jpg) |
| **First or third person, your choice.** Sitting down keeps whichever view you were in. | **Five languages.** Settings in Japanese… |
| ![Walking around in Korean](docs/screenshots/return-seat-ko.jpg) | ![Profile in Traditional Chinese](docs/screenshots/profile-zht.jpg) |
| …the library in Korean… | …and your records in Traditional Chinese. |

## On your phone

<p align="center">
  <img src="docs/screenshots/phone-spawn.jpg" width="30%" alt="Portrait: the library with the joystick" />
  <img src="docs/screenshots/phone-window.jpg" width="30%" alt="Portrait: the window seat, looking at the sea" />
  <img src="docs/screenshots/phone-profile.jpg" width="30%" alt="Portrait: the profile as a full-screen page" />
</p>

<p align="center">
  <img src="docs/screenshots/phone-landscape.jpg" width="92%" alt="Landscape: walking around with the joystick" />
</p>

Tap to walk or use the joystick, drag with one finger to look around, pinch to zoom. Portrait is made for studying with the phone propped up; landscape for walking around.

## The characters

![Eight characters: six hairstyles, glasses, headphones and beanies](docs/screenshots/avatars.jpg)

Every character, player and classmates alike, is built from one chubby, roughly three-heads-tall body. The body is a smooth signed-distance-field blend turned into a mesh by a Blender script, and the same script gives it ten animation clips (walk, sit, write, drink tea, lounge…). Faces are tiny flat shapes, not textures.

## How it's made

- **No textures, anywhere.** Every material takes three colours (lit / shadow / deep shadow) from one palette file. The watercolour look comes from shaders: paper grain, soft colour blooms, wood grain painted in screen space, warm-brown ink outlines, and dappled leaf shadows broken up so they read like paint.
- **Every model is generated by code.** Furniture, plants, the palm trees, the sailboat and the characters all come from Python scripts run in Blender 5.2 headless mode. Nothing is modelled by hand, and running `npm run assets` rebuilds them all.
- **Made to run on a laptop.** Integrated-graphics laptops are the target, at 60 fps. The scene is about 102 draw calls and 335k triangles. The first download is 2.7 MB (audio streams in later). Graphics quality adjusts itself: if frames slow down, it lowers the resolution and simplifies distant classmates, then raises them back once the frame rate recovers.
- **Tested like a product.** The project has 1,247 unit tests. A Chrome end-to-end suite plays the whole loop on the desktop and on emulated phones (real touch events): walking, sitting, focusing, breaks, check-ins, saving, going back and forward in the browser, two open tabs, and every failure path (missing models, no WebGL, a full or broken save, missing audio). A "gate" check reads exact pixel colours, frame hashes, draw calls and frame cost for fixed camera shots on every build.
- **Reviewed for art direction.** Each visual milestone went through rounds of independent art review against reference paintings until every score reached the bar.

## Run it

You'll need Node.js 20.19+ or 22.12+.

```sh
npm install
npm run dev            # then open http://localhost:5173/
```

**Music and ambience are included**: seven tracks in `bgm/`, and the wave and rain loops in `sound/`. `npm run dev` and `npm run build` copy them into the site automatically. One-shot sound effects (sitting down, the check-in stamp, pinning a note…) are already wired up but have no files yet; drop MP3s into an `sfx/` folder to hear them. The exact file names are listed in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Deploy

```sh
npm run build          # type-check + bundle into dist/
```

`dist/` is a plain static site with relative paths, so it works from any static host and from any sub-path (GitHub Pages, Netlify, Cloudflare Pages, an nginx folder…). To preview it locally:

```sh
node tools/serve-dist.mjs                         # http://127.0.0.1:4173/
node tools/serve-dist.mjs --base /some/sub/path/  # under a sub-path
```

## Controls

| Input | Action |
|---|---|
| `W` `A` `S` `D` / arrow keys | Walk |
| Click the floor | Walk there |
| Click a seat | Walk over and sit down (study seats open the focus card). You keep the view you had: third person stays third, with the camera behind you |
| Drag | Look around (the view follows the mouse) |
| Mouse wheel | Zoom (third person) |
| `V` | Switch first / third person, also while seated (in first person the look stays at the desk; in third person the camera goes back behind you) |
| `Esc` | Close the top panel |
| `Enter` | Start focusing · save your name |
| `Ctrl` / `⌘` + `Enter` | Pin a sticky note |
| Click the tea counter / cork board | Have tea / open the share wall |
| Avatar (top left) | Open your profile: records, calendar, outfit, settings |

On a phone or tablet:

| Touch | Action |
|---|---|
| Joystick (bottom left) | Walk: a small push walks slowly, a full push at normal speed (camera-relative, like `WASD`) |
| Tap the floor | Walk there |
| Tap a seat | Walk over and sit down (study seats open the focus card), keeping the view you had |
| Tap the tea counter / cork board | Have tea / open the share wall |
| Drag with one finger | Look around (the view follows your finger) |
| Pinch | Zoom (third person) |
| One finger on the joystick, one dragging | Walk and look around at the same time |
| View button (top right) | Switch first / third person, also while seated (it is folded away while you focus, like the rest of the HUD) |

## Tests

| Command | What it does |
|---|---|
| `npm test` | Unit tests (Vitest) |
| `npx tsc --noEmit` | Type check |
| `npm run e2e` | End-to-end tests in your local Chrome (desktop, then emulated phones: `npm run e2e:mobile` runs only those) |
| `npm run gate` | Lighting, determinism and performance budget gate |
| `npm run shots` | Capture every camera shot and UI screen into `shots/` |

`e2e`, `gate` and `shots` need Chrome installed (Playwright drives it with `channel: "chrome"`); run them one at a time.

## Project layout

```
src/
  layout.ts   the one source of truth for rooms, walls, furniture and seats
  env/        renderer, palette, toon + watercolour shading, sky and sea
  world/      building shell, furniture loading and batching, picking
  avatar/     characters: skeleton, clips, outfits, the NPC crowd
  actors/     NPC simulation, seat table, line of sight
  game/       pure gameplay logic: save, timer, check-ins, pomodoro, notes
  audio/      mixer, track order, crossfades, room-aware wave filter
  app/        startup and main loop, focus flow, adaptive quality
  ui/         Preact interface (one stylesheet, one string table)
blender/      headless Blender scripts that build every model
tools/        audio copy, screenshots, gate, end-to-end tests, static server
docs/         design spec, milestone plans, art-review briefs
```

The design spec, milestone plans, the art-review notes from each round, and the full developer guide (in Chinese) are in [`docs/`](docs/DEVELOPMENT.md).

## Credits

- Interface font for English: [Nunito](https://github.com/googlefonts/nunito) by Vernon Adams, Cyreal and Jacques Le Bailly, under the [SIL Open Font License 1.1](https://openfontlicense.org). It's self-hosted through `@fontsource/nunito`. The Chinese, Japanese and Korean interfaces use system fonts.
- Music: seven original tracks made by the project owner with [Suno](https://suno.com) (`bgm/`). Wave and rain ambience: free-to-redistribute recordings (`sound/`).
- Built with [three.js](https://threejs.org), [Preact](https://preactjs.com), [Vite](https://vite.dev) and [Blender](https://www.blender.org).
