# Pixelworld

A multiplayer top-down pixel world in the browser. Players walk around a
tile map and build it together: every cell starts as empty black void, except
the green origin tile at `0, 0` where everyone spawns. In edit mode any cell
can be painted in a small pixel editor, marked walkable or not, and saved to a
shared collection of saved tiles.

## Run it

Needs Node 24 (see `.nvmrc`). Node runs the server's TypeScript directly and
provides the SQLite database, so there is nothing else to install.

The editor's icons come from Font Awesome Pro. Before the first install, add
the npm token of a Pro license to `~/.npmrc` (not to the project's `.npmrc`,
which is public):

```sh
echo "//npm.fontawesome.com/:_authToken=<token>" >> ~/.npmrc
```

```sh
npm install
npm run dev
```

This starts the game server on port 3001 and Vite on 5175 (or the next free
port). Open the Vite URL and log in as **receter** / **12345**.

Add more players (or reset a password) with:

```sh
npm run add-user -- <name> <password>
```

| Variable                | Default                 | Purpose                                                            |
| ----------------------- | ----------------------- | ------------------------------------------------------------------ |
| `PORT`                  | `3001`                  | Game server port                                                   |
| `DB_FILE`               | `data/pixelworld.db`    | SQLite database file                                               |
| `FIRST_PLAYER_PASSWORD` | `12345`                 | Password for `receter` when the database is first created          |
| `GOOGLE_CLIENT_ID`      |                         | OAuth client for Google sign-in                                    |
| `GOOGLE_CLIENT_SECRET`  |                         | Its secret                                                         |
| `PUBLIC_URL`            | `http://localhost:5175` | Address players open; no default in production                     |
| `SIGNUP_CODE`           |                         | Invite code for new players, `open` for everyone, empty for nobody |

`npm run dev` and `npm start` read these from `.env` if it exists.

On first start the server creates world `world1` (32×32 px tiles), its origin
tile and the player `receter`. Delete `data/` to start over with an empty
world.

## Sign-in with Google

Create an OAuth client of type "Web application" in the
[Google Cloud Console](https://console.cloud.google.com) with these redirect URIs,
then fill in `.env` (see `.env.example`):

- `http://localhost:5175/auth/google/callback`
- `https://pixelworld.example.com/auth/google/callback`

New players choose a name and enter the invite code. Existing players log in with
their password once and press **Connect Google**. Only Google's account id is
stored, no name or email address. Locally it only works on port 5175, because
Google has to know the exact address.

## Deploy with Docker

One container serves both the client and the WebSocket. The database lives in a
Docker volume, so it survives rebuilds.

On the server, clone the repo and choose a password for `receter`. The
development password is public, so the container won't start without your own.
For Google sign-in, set the other variables too:

```sh
cp .env.example .env     # then set FIRST_PLAYER_PASSWORD and FONTAWESOME_NPM_AUTH_TOKEN
docker compose up -d --build
```

The game now runs on `127.0.0.1:4001`, reachable only from the server itself.
Put nginx in front of it to add HTTPS, without which passwords would travel
unencrypted. Create `/etc/nginx/sites-available/pixelworld`:

```nginx
server {
    server_name pixelworld.example.com;

    gzip on;
    gzip_types text/css text/javascript application/json image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:4001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
    }
}
```

```sh
sudo ln -s /etc/nginx/sites-available/pixelworld /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d pixelworld.example.com
```

**Update** to the latest version. Players reconnect by themselves:

```sh
git pull && docker compose up -d --build
```

**Add a player** or change a password:

```sh
docker compose exec app npm run add-user -- <name> <password>
```

**Block or delete a player.** Both work while the game is running and log the
player out within 30 seconds. Their tiles stay. The worlds of a deleted player go to
the first player. A deleted player can sign up
again, a blocked one can't:

```sh
docker compose exec app npm run block-player -- <name>
docker compose exec app npm run unblock-player -- <name>
docker compose exec app npm run delete-player -- <name>
```

**Back up** the database into `./backup`:

```sh
docker compose stop
docker compose cp app:/app/data ./backup
docker compose start
```

**Bring a world you built locally.** Do this before the first
`docker compose up`. Stop the local dev server, copy your `data/` folder into
the repo folder on the server, then:

```sh
docker compose build
docker compose run --rm -v ./data:/import:ro app sh -c "cp /import/pixelworld.db* data/"
docker compose run --rm app npm run add-user -- receter <password>
docker compose up -d
```

The players come along with their local passwords, so `FIRST_PLAYER_PASSWORD`
has no effect here. That's why the third command gives `receter` a new one; do
the same for everyone else.

## Controls

**Play mode:** arrow keys or WASD walk, two of them at once diagonally; walking
into something turns to face it. Hold Shift to run. `F` interacts: a small `F` key shows where that is possible.
Tiles you can't walk on are used by facing them, walkable ones by standing on
them, and the one you face comes first. The text it shows is visible to everyone
for a few seconds, or until the player who triggered it presses `Esc`. Mouse
wheel or `+`/`-` zooms, `T` switches to edit mode.

**Worlds:** the box at the top left is the world you are in; its icon is the world's
origin tile. It opens the world menu: what you may do there, who is online, the world's subworlds ("areas" in the game), the other
worlds you can enter, and a new world of your own. A world is private until its owner
makes it public, and under Sharing they decide whether everyone may only explore or also
build. There the owner and admins also give players rights, admin, builder, visitor or
blocked, which count in all subworlds too; only the owner makes admins. `world1` is
always public, everyone can build there at first, and it belongs to the first player.
Who may not enter a world, or is blocked in `world1`, lands in `world1` or else in a
world of their own. A player can create 10 worlds and subworlds an hour and 100 a
week. A subworld, such
as `castle.dungeon` in `castle`, is created from its overworld's menu; it has the same
tile size and shares the overworld's saved tiles. A tile can be a portal (in the tile
editor, "When a player presses F"): with `F` it takes players to the origin of another world or of a
subworld of the same one. In a subworld a portal can also lead "Back": to where the
player stood when they took a portal in, or to the overworld's origin. That is why
players only enter subworlds through portals; who may build there can also enter them
from the menu. Travelling between overworlds pixelates the
screen, within one an iris closes and opens.

**Menu:** your round profile picture at the top right opens the main menu. There you
draw the picture, with the same tools as the ground of a tile (only the circle shows), see how
you sign in, choose what your character looks like, connect Google, switch the
language, open the privacy policy and terms, and log out.

**Edit mode:** click a cell to open the tile editor, drag or use WASD to pan,
mouse wheel to zoom, `T` or `Esc` to go back to play mode. What players can't walk
on is tinted red. Double-click an empty cell to put the saved tile you used last there.
The tool and its settings stay while you go from cell to cell, until you close the
editor.

**Tile editor:** everything you paint appears in the world right away, for
everyone. It has two modes, and remembers in the browser which one you use:

- **Simple**, where everyone starts, has Draw, Fill and Pick color, three brush sizes,
  and one question: do players walk over the tile or bump into it? If the tile has
  something above, you can switch between Ground and Above. Saved tiles always replace
  the whole tile. A tile with more than that says so and leads to Advanced.
- **Advanced** adds the layers as tabs (Ground, Above, Solid area), more tools,
  animation, messages and portals, and the kinds of saved tiles.

Switching never changes the tile.

The editor opens on Above if the tile has something above, else on Ground. In Advanced,
the layer you are on then stays from tile to tile until you close the editor, so you can
paint a whole roof in one go. Simple shows Above on every tile that has it; if you choose
Ground, that stays until you close the editor or go to a tile with nothing above.

**Painting:** Draw (`B`), fill (`G`), color picker (`I`), right-click or Alt+click to
pick a color, `Ctrl+Z` / `Ctrl+Shift+Z` to undo and redo, `Esc` to close. Dragging
with fill fills every area it crosses. Darken (`K`)
and lighten (`L`) are for shadows and light; the layer above also has an eraser (`E`),
because only it can be transparent. These three have a strength instead of a color,
and change every pixel once per stroke. Draw, erase, darken and lighten each have
their own brush, round or square and 1 to 16 pixels wide; `[` and `]` or the scroll
wheel over the canvas make it smaller and larger. Drawing with one pixel keeps the line
one pixel wide: the extra pixels in the steps of a diagonal disappear while you draw. For
a square corner, start a new stroke there.
Select (`M`) drags out a rectangle; `Ctrl+A` selects everything. Drag the selection to
move it: above it leaves a hole, on the ground, which can't have holes,
the original stays. While something is selected, painting and filling started inside it
stay inside, and started outside stay outside. `Delete` empties the selection on the layer
above. `Ctrl+C` copies the selection, or the whole layer, to the clipboard as a picture
with one pixel per pixel, and `Ctrl+V` pastes any picture: from the other layer, another
tile, the item editor, another window or another app. A copy from pixelworld lands where
it came from, any other picture covers the tile. Drag it into place and scale it under
the canvas, then press Enter or click next to it. `Esc` cancels. The one pixel border around the tile shows the neighbouring tiles,
each side dimmed until you point at it; colors can be picked from it too, and a line drawn
from there into the tile continues in the color it starts on. In Simple,
what you paint on an animated tile goes into all its frames.

**Whole tile:** "Players on this tile" and "When a player presses F" are set once for the
tile, whatever layer you paint. With `F` a tile can show a message or be a portal; in
edit mode these tiles have a mark in their corner.

**Above:** every tile can have a second layer that is drawn over players, such as
a roof or a treetop. Erase with less than full strength to make it partly see-through.
It doesn't change where players can walk. A covered player still shows as an outline.
On a tile with a solid area, it stands there like an object, such as a fence or a
tree: players whose feet are below the bottom edge of the solid area are drawn in front
of it, the others behind it. The editor shows that line dashed.
With "Fade out when a player walks under it", the layer disappears for a player standing
under it, together with all the ones connected to it that have this set too. The same
ones are out of the way while you paint the ground or the solid area of one of these
tiles.

**Solid area:** says where players bump into the tile. "Make solid" paints what blocks
them, for example only the trunk of a tree, and "Make free" frees it again. The rest can
be walked on if the player's feet fit, 12 × 8 pixels. "Walk over it" and "Bump into it"
free or block the whole tile at once. The solid area belongs to the ground.

**Animation:** the frames of a layer show under the canvas. The plus adds a copy of the
last one, up to 12, and with the second one the layer plays them one after the other.
Click a frame to paint it. "Speed" sets the frames per second, and the previous frame
can show faintly while you paint. "Stop animating" keeps the first frame. Everyone sees
the same frame at the same time, so tiles with the same speed stay in step, for example
water over several tiles. The solid area stays the same in all frames. Animations play in
the world, also in edit mode, and in the saved tiles.

**Saved tiles:** "Save this tile" keeps a tile for everyone who builds in the world.
There are three kinds: a **whole tile** has both layers, the solid area and the
animations, a **ground** tile has the ground with its solid area, and an **above** tile
only what is above. None of them has what `F` does, which stays with the place. Click
one to put it into the cell you're editing; the newest come first, and dragging one
moves it, for everyone. In Advanced it replaces only what it has. In Simple it always
replaces the whole tile, above tiles aren't shown, and saving always keeps the whole
tile. If that replaced something you painted, Undo brings it back. The saved tile a tile
comes from has a gold border; once you change the tile, **Update** in Advanced saves the
changes into it. That, like saving under a name that exists, asks first and changes it
for everyone, even if it was another kind; only a ground and an above tile can share a
name. Tiles already painted with it stay the same.

**Items:** "Manage world items" in edit mode opens the items of the world. There you draw them,
as large as a tile and see-through where you don't paint, and choose whether players
consume them or take them with them. "Place" puts one into the cell you click next. A
cell holds one item at most, also where nobody can walk, and items lie under the layer
above. Placed items only refer to that one, so changing it there changes
all of them. To take an item away, open its cell and click "Remove item".

**Inventory:** in play mode, `F` uses an item where you would otherwise use the tile:
standing on it, or facing it if nobody can walk there. A consumable disappears, a
pickup goes into your inventory (`I`). The tile below is used the next time. "Drop"
puts one item on the cell you are standing on, if there isn't one already.

## How it works

```
shared/protocol.ts   message types used by both sides
shared/interaction.ts  which tile a player can interact with
shared/movement.ts   walking speed, hitbox and collisions
server/
  index.ts           HTTP server (serves dist/), WebSocket on /ws, heartbeat
  game.ts            login, rooms per world, movement and edit validation
  db.ts              SQLite schema and queries (node:sqlite)
  seed.ts            first world, origin tile and first player
  google.ts          sign-in with Google (OpenID Connect)
  auth.ts            scrypt password hashes, session tokens
  add-user.ts        CLI for creating players
  manage-player.ts   CLI for blocking and deleting players
src/
  game/GameClient.ts WebSocket connection, world state, UI store
  game/GameView.ts   canvas loop: input, camera, rendering
  game/Walking.ts    moves the local player
  game/sprites.ts    draws the characters and their outlines from the sheets in assets/
  game/savedTiles.ts what using a saved tile changes in a cell
  game/hitbox.ts     turns hitboxes into pixels to paint, and back
  game/roofs.ts      which top layers are hidden above the player
  game/pixelText.ts  pixel font for text inside the world
  game/interactionArt.ts  speech bubble and interaction indicator
  ui/                React login screen, HUD, tile and item editor
  i18n/              German and English texts
public/              privacy policy and terms of use in both languages
```

The server decides what is valid: it checks that there is a free way to each new
position and that nobody is too fast, and sends a correction otherwise. Tiles travel as
base64 RGBA (32×32×4 bytes), compressed by WebSocket deflate, and are stored as
blobs. The client predicts its own movement so walking feels instant. The
origin tile always stays walkable and can't be removed, so there is always a
place to spawn.

Everything in the world shares one resolution: the pixels of that world's tiles,
whatever its tile size. The client draws the scene at one canvas pixel per world
pixel, always at whole positions, and then scales it up in one step. Characters
keep their own size. They walk freely, pixel by pixel, and bump into things with a
small area around their feet.

Logging in returns a session token that the browser keeps, so a reload or a
dropped connection resumes without asking for the password again. Logging in
from a second window disconnects the first one.
