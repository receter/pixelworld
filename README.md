# Pixelworld

A multiplayer top-down pixel world in the browser. Players walk around a
tile map and build it together: every cell starts as empty black void, except
the green origin tile at `0, 0` where everyone spawns. In edit mode any cell
can be painted in a small pixel editor, marked walkable or not, and saved to a
shared tile library.

## Run it

Needs Node 24 (see `.nvmrc`). Node runs the server's TypeScript directly and
provides the SQLite database, so there is nothing else to install.

```sh
npm install
npm run dev
```

This starts the game server on port 3001 and Vite on 5173 (or the next free
port). Open the Vite URL and log in as **receter** / **12345**.

For production, build the client and let the game server serve it:

```sh
npm run build
npm start          # http://localhost:3001
```

Add more players (or reset a password) with:

```sh
npm run add-user -- <name> <password>
```

| Variable  | Default              | Purpose              |
| --------- | -------------------- | -------------------- |
| `PORT`    | `3001`               | Game server port     |
| `DB_FILE` | `data/pixelworld.db` | SQLite database file |

On first start the server creates world `world1` (32×32 px tiles), its origin
tile and the player `receter`. Delete `data/` to start over with an empty
world.

## Controls

**Play mode:** arrow keys or WASD walk, tap a direction to turn in place,
hold Shift to run. Mouse wheel or `+`/`-` zooms, `F` toggles fullscreen,
`E` switches to edit mode.

**Edit mode:** click a cell to open the tile editor, drag or use WASD to pan,
mouse wheel to zoom, `E` or `Esc` to go back to play mode. Unwalkable tiles are
tinted red.

**Tile editor:** pencil (`B`), fill (`G`), color picker (`I`), right-click or
Alt+click to pick a color, `Ctrl+Z` / `Ctrl+Shift+Z` to undo and redo,
`Ctrl+S` to place the tile, `Esc` to close. Click a library tile to paint it
into the cell you're editing.

## How it works

```
shared/protocol.ts   message types used by both sides
server/
  index.ts           HTTP server (serves dist/), WebSocket on /ws, heartbeat
  game.ts            login, rooms per world, movement and edit validation
  db.ts              SQLite schema and queries (node:sqlite)
  seed.ts            first world, origin tile and first player
  auth.ts            scrypt password hashes, session tokens
  add-user.ts        CLI for creating players
src/
  game/GameClient.ts WebSocket connection, world state, UI store
  game/GameView.ts   canvas loop: input, movement, camera, rendering
  game/sprites.ts    the player sprite
  ui/                React login screen, HUD and tile editor
```

The server decides what is valid: it checks that each step goes to a
neighbouring walkable tile, and sends a correction otherwise. Tiles travel as
base64 RGBA (32×32×4 bytes), compressed by WebSocket deflate, and are stored as
blobs. The client predicts its own movement so walking feels instant. The
origin tile always stays walkable and can't be removed, so there is always a
place to spawn.

Logging in returns a session token that the browser keeps, so a reload or a
dropped connection resumes without asking for the password again. Logging in
from a second window disconnects the first one.
