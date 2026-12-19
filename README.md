# PlasmaPong 0.7-alpha (HTML5)

Wierny port **PlasmaPong 0.7-alpha** (C++ / PixelToaster, Copyright © 2005 Studio H Software / Matthew Orlando, GNU GPL v2) do **HTML5 Canvas** — 1:1 pod względem logiki, stałych, fizyki całkowitoliczbowej, rysowania bufora pikseli oraz sterowania.

## Uruchomienie

Ponieważ projekt używa modułów ES (`<script type="module">`), uruchom go przez lokalny serwer HTTP:

```bash
cd plasmapong-html5
python -m http.server 8000
```

Następnie otwórz `http://localhost:8000` w przeglądarce.

## Sterowanie

- **Mysz** — steruje wszystkimi czterema paletkami naraz:
  - Dolna paletka porusza się zgodnie z osią X myszy, górna odwrotnie.
  - Prawa paletka porusza się zgodnie z osią Y myszy, lewa odwrotnie.
- **Spacja** — pauza / wznowienie (lub restart po przegranej).
- **Escape** — zatrzymanie gry.
- **Kliknięcie** — restart po przegranej.

## Co zostało odwzorowane 1:1 z oryginału

| Element | Oryginał (`Source/*.cpp`, `*.h`) | Port HTML5 (`src/*.js`) |
|---|---|---|
| Rozdzielczość | `640 × 480` | `640 × 480` (`ImageData` + `Uint32Array`) |
| Tytuł | `"PlasmaPong v0.5"` | `"PlasmaPong v0.5"` |
| Krok fizyki | `120 Hz` (`1.0f / PHYSICS_RATE`, cap `1.0s`) | `120 Hz` (`Math.fround(1.0 / 120)`, cap `1.0s`) |
| Kolor tła | `0x000000` | `0x000000` |
| Kolor piłki | `0xFFDD22` | `0xFFDD22` |
| Kolor paletek | `0x00FF00` | `0x00FF00` |
| Rozmiar piłki | `BALL_RADIUS = 1`, pętla `[pos-1, pos+1)` (`2×2` px) | Ident. (`2×2` px) |
| Paletki | `PADDLE_LENGTH = 40`, `MARGIN = 10`, pętla `[pos-20, pos+20]` (`41×1` / `1×41` px) | Ident. |
| Ruch piłki | Akumulator ułamkowy `fraction` + `sign(v) * (|v| % 120)` + `v / 120` | Ident. (`Math.trunc`, `sign(0) === 1`) |
| Odbicie od paletki | `do_bounce_paddle` z dzieleniem całkowitym i `relative * base_speed / extent` | Ident. |
| Wyjście poza ekran | `quit = true` | Zatrzymanie gry + ekran `GAME OVER` z opcją restartu |
| Pauza na utratę fokusu | `onActivate(bool)` | `blur` / `focus` |

## Struktura

- `index.html` — płótno `640×480` i minimalna nakładka statusu (`PAUSED` / `GAME OVER`)
- `style.css` — czarne tło, skalowanie `4:3` z `image-rendering: pixelated`, ukryty kursor
- `src/misc.js` — `Studio_H::sign` i `Studio_H::scale`
- `src/buffer.js` — `PixelToaster::Buffer<integer32>`
- `src/control.js` — `Control` i `Human`
- `src/paddle.js` — `Paddle`, `HorizPaddle`, `VertPaddle`
- `src/ball.js` — `Ball`
- `src/game.js` — główna pętla i logika `PlasmaPong`

## Licencja

GNU General Public License v2.0 — zobacz [LICENSE](LICENSE).
