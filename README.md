# PlasmaPong 0.7-alpha (HTML5 + Multiplayer)

Wierny port **PlasmaPong 0.7-alpha** (C++ / PixelToaster, Copyright © 2005 Studio H Software / Matthew Orlando, GNU GPL v2) do **HTML5 Canvas** — z opcją gry **1:1 solo** oraz **multiplayer online do 4 graczy z poczekalnią** (Cloudflare Workers + Durable Objects).

## Uruchomienie frontendu (solo + multiplayer)

```bash
cd plasmapong-html5
python -m http.server 8000
```

Otwórz `http://localhost:8000` w przeglądarce.

## Uruchomienie / deploy serwera multiplayer (Cloudflare Workers + Durable Objects)

Backend znajduje się w katalogu [`worker/`](worker/):

```bash
cd plasmapong-html5/worker
npm install

# lokalnie (ws://localhost:8787)
npm run dev

# deploy na Cloudflare (otrzymasz adres wss://plasmapong-multiplayer.<subdomena>.workers.dev)
npm run deploy
```

Po wdrożeniu wklej adres `wss://...workers.dev` w polu **SERVER URL (WORKER WS)** w panelu Multiplayer (adres zapisuje się w `localStorage`).

## Tryby gry

### Solo (1:1 z oryginału)
- **Mysz** — steruje wszystkimi czterema paletkami naraz (górna i lewa są odwrócone).
- **Spacja** — pauza / wznowienie (lub restart po przegranej).
- **Escape** — powrót do menu.

### Multiplayer (do 4 graczy + AI)
- **Utwórz pokój** (`CREATE ROOM`) lub **dołącz kodem** (`JOIN ROOM` / link `?room=KOD`).
- **Poczekalnia**: 4 sloty (`TOP`, `BOTTOM`, `LEFT`, `RIGHT`). Kliknij wolny slot, aby zmienić stronę. Wolne miejsca przejmuje **AI BOT**.
- **Twoja paletka** w trybie multiplayer jest podświetlona na żółto (`#FFDD22`), pozostałe na zielono (`#00FF00`).
- **Fizyka serwerowa (120 Hz)** działa w Durable Object (`GameRoom`) — każdy gracz dostaje identyczny stan gry (~30 Hz snapshoty).

## Co zostało odwzorowane 1:1 z oryginału

| Element | Oryginał (`Source/*.cpp`, `*.h`) | Port HTML5 (`src/*.js` & `worker/src/index.js`) |
|---|---|---|
| Rozdzielczość | `640 × 480` | `640 × 480` (`ImageData` + `Uint32Array`) |
| Tytuł | `"PlasmaPong v0.5"` | `"PlasmaPong v0.5"` |
| Krok fizyki | `120 Hz` (`1.0f / PHYSICS_RATE`, cap `1.0s`) | `120 Hz` (`Math.fround(1.0 / 120)`, cap `1.0s`) |
| Kolor tła / piłki / paletek | `0x000000` / `0xFFDD22` / `0x00FF00` | Ident. (w MP własna paletka `0xFFDD22`) |
| Rozmiar piłki | `BALL_RADIUS = 1` (`2×2` px) | Ident. (`2×2` px) |
| Paletki | `PADDLE_LENGTH = 40`, `MARGIN = 10` (`41×1` / `1×41` px) | Ident. |
| Ruch piłki | Akumulator ułamkowy `fraction` + `sign(v) * (|v| % 120)` + `v / 120` | Ident. (`Math.trunc`, `sign(0) === 1`) |
| Odbicie od paletki | `do_bounce_paddle` z dzieleniem całkowitym | Ident. |

## Struktura

- `index.html`, `style.css` — płótno `640×480`, menu, formularz pokoju, poczekalnia i HUD
- `src/misc.js`, `src/buffer.js`, `src/control.js`, `src/paddle.js`, `src/ball.js` — wierny port klas C++
- `src/multiplayer.js` — klient WebSocket (`MultiplayerClient`)
- `src/game.js` — pętla solo 1:1, logika poczekalni i render multiplayer
- `worker/wrangler.jsonc`, `worker/package.json`, `worker/src/index.js` — Cloudflare Worker + Durable Object (`GameRoom`)

## Licencja

GNU General Public License v2.0 — zobacz [LICENSE](LICENSE).
