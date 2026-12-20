# ChessOgram

**ChessOgram** is a free, static chess analysis and practice website. It runs as a client-side app on GitHub Pages and uses Stockfish in a browser worker.

## Features

- Guest access, plus local register/login profiles.
- Import recent public games by Chess.com username through its read-only Published Data API.
- Paste a PGN or upload a `.pgn` file.
- Move-by-move Stockfish evaluations, best continuation hints, and move-quality estimates.
- A cinematic “Brilliant” moment when the site's own heuristic detects a strong engine move that offers a valuable piece and remains sound.
- Six local Stockfish training-bot presets with approximate Elo targets.
- Responsive layouts, custom SVG chess-piece assets, and local study statistics.

## Important behavior and limitations

### No server means local-only profiles

Register/login is stored in the browser's `localStorage`; passwords are derived with PBKDF2 before being saved. These are **not cloud accounts**. Profiles do not sync between browsers or devices, and there is no email verification or password recovery. Clearing browser storage removes the local profiles and their saved statistics. Guest mode does not require an account.

### Public game imports

Username import reads public game archives from `https://api.chess.com/pub/`. It does not ask for a Chess.com password and cannot read private games. The app reads only the latest three archive URLs to keep requests sequential and modest. The public API may cache data and may rate-limit requests. If a browser or network blocks the API request, use the PGN paste/file import instead.

ChessOgram is an independent project. It is not affiliated with, endorsed by, or sponsored by Chess.com. The Chess.com name is used only to identify the optional public-game data source. ChessOgram uses its own interface, board palette, SVG pieces, move labels, and sound-free cinematic effects.

### Stockfish and move labels

The site uses the **Stockfish 19 lite single-threaded WebAssembly build**. It runs locally in the browser after the engine files load. The lite build is smaller than the full engine and does not use multiple threads; search speed depends on the device. The bot Elo values are approximate training targets, not certified ratings.

“Brilliant” is an original ChessOgram heuristic, not an official Chess.com classification. It currently requires the played move to match the engine's top move, to stay within a small evaluation-loss threshold, and to leave a valuable piece capturable. This is a deliberately narrow signal, not a claim that every brilliant chess idea will be detected.

Do not use engine assistance during live rated games or where a platform's fair-play rules prohibit it.

## Publish at `https://chessogram.org`

1. Create a new **public GitHub repository** and upload the contents of this folder to its root. Keep `.github/workflows/deploy.yml`, `CNAME`, and `.nojekyll` in place.
2. In the repository, open **Settings → Pages**. Set the build and deployment source to **GitHub Actions**.
3. Make sure the repository's default branch is `main` or `master`, then push. The workflow downloads the two Stockfish engine files, assembles the site, and deploys it to GitHub Pages.
4. In **Settings → Pages → Custom domain**, enter `chessogram.org` and save it. Do this before adding the DNS records. GitHub also requires the custom domain to be configured in repository settings; the `CNAME` file alone does not set it up.
5. In your domain registrar's DNS panel, point the apex (`@`) at GitHub Pages. Add all four IPv4 A records: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, and `185.199.111.153`. If your DNS provider supports IPv6, add the four AAAA records: `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, and `2606:50c0:8003::153`. Optionally create `www` as a CNAME to `<your-github-username>.github.io`. Wait for DNS propagation and GitHub verification, then enable **Enforce HTTPS** when it becomes available.

The deployed website's public address will be `https://chessogram.org`; the GitHub repository is only the source/deployment host. You must own or control the `chessogram.org` domain and configure its DNS. The repository workflow cannot purchase or configure the domain for you.

Official setup reference: <https://docs.github.com/pages/configuring-a-custom-domain-for-your-github-pages-site>.

## Preview locally

The app uses browser modules and a Web Worker, so serve the folder over HTTP rather than opening `index.html` as a `file://` page.

```bash
# From the project folder, download the engine files once:
bash scripts/fetch-engine.sh

# Start a local static server:
python -m http.server 8000
```

Then open `http://localhost:8000`.

On GitHub Actions, the workflow fetches Stockfish automatically, so you do not need to commit the engine's generated `.js` and `.wasm` files to the repository.

## Project structure

```text
.
├── index.html
├── CNAME
├── assets/
│   ├── css/styles.css
│   ├── js/app.js
│   ├── js/engine.js
│   ├── engine/                 # downloaded by the publish workflow
│   └── pieces/                 # custom SVG piece and brand assets
├── scripts/fetch-engine.sh
└── .github/workflows/deploy.yml
```

## Third-party components

- [Stockfish.js](https://github.com/nmrugg/stockfish.js) — GPL-3.0; downloaded as a version-pinned browser worker and WASM file by the workflow.
- [chess.js](https://github.com/jhlywa/chess.js) — BSD-2-Clause; loaded as an ES module from jsDelivr.
- DM Sans and Space Grotesk — loaded from Google Fonts.

See `LICENSE` and `THIRD_PARTY_NOTICES.md` for license information.
