# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Pixelworld is a multiplayer top-down pixel world that players build together in the browser. See [README.md](README.md) for controls, environment variables and the Docker deployment.

## Commands

```bash
npm run dev        # Game server (node --watch, port 3001) and Vite together
npm run build      # Type-check everything and build the client into dist/
npm start          # Game server only; also serves dist/
npm run lint       # ESLint
npm run format     # Prettier
npx tsc -b         # Type-check all three projects (app, node, server)
npm run add-user -- <name> <password>   # Create a player or reset a password
npm run block-player -- <name>          # Also unblock-player and delete-player
```

There is no test framework. Type-check with `npx tsc -b` (the pre-push hook does too), not `npx tsc --noEmit`: the root `tsconfig.json` only has references, so that checks nothing.

`npm run dev` uses the real world in `data/pixelworld.db`. To try something without touching it, run a second instance with its own database and port (Vite's proxy follows `PORT`):

```bash
PORT=3996 DB_FILE=/tmp/pixelworld-test.db npm run dev
```

A new database gets world `world1` and player `receter` / `12345`. Each player can only be connected once: logging in again disconnects the other window.

## Architecture

Three parts: `shared/` (message types), `server/` and `src/` (client). All communication is JSON over one WebSocket at `/ws`, typed by `ClientMessage` and `ServerMessage` in `shared/protocol.ts`. A new feature usually starts there, then gets a case in `GameServer.handleMessage` and one in `GameClient.handle`.

**Server.** Node runs the TypeScript directly, without a build. In `server/` and `shared/` that means only erasable syntax (no enums or parameter properties), `.ts` extensions in imports, and `import type` for types. Message contents are untrusted and validated by hand in `server/game.ts`. All SQL is in `Store` in `server/db.ts`, using the synchronous `node:sqlite`. The schema is only `CREATE TABLE IF NOT EXISTS`, so a new column on an existing table also needs an `addMissingColumn` call in the `Store` constructor.

**Google sign-in.** `server/google.ts` handles `/auth/google` and its callback, the only HTTP routes besides static files. The result is a short-lived ticket in an HttpOnly cookie that the server reads when the WebSocket opens; the URL hash only tells `GameClient.start` what to do. From there it is WebSocket messages (`google`, `signup`, `connectGoogle`) and the same session tokens as password logins. It only works on the address in `PUBLIC_URL`, so not on a second instance.

**Account.** The profile picture opens `MainMenu`, a `SidePanel` like the editors, which takes the place of the other panels while it is open. The picture is `AVATAR_SIZE`² opaque pixels in `users.avatar`, null until drawn (`defaultAvatar` makes one from the name); only the circle of a round brush of that size shows. It is edited live like a tile and sent with `setAvatar`; players in the same world get it with `PlayerState` and `playerAvatar`. The menu also chooses the character, one of `CHARACTERS` in `shared/characters.ts` (`users.character`, null for the default), sent with `setCharacter` and `playerCharacter`. Every character is a sheet in `src/assets` with the same layout and feet, listed in `SHEETS` in `src/game/sprites.ts` with where its head starts; a new one needs both lists and a name in the translations.

**Worlds.** A world named `castle` is an overworld, `castle.dungeon` one of its subworlds; `shared/worlds.ts` holds the naming and the rights. Owner, public setting, `world_members` and the tile library belong to the overworld and count for its subworlds, which have its tile size; deleting a player gives their worlds to the first player. The server works out a player's `Access` (`GameServer.accessFor`) from fresh rows, never from `Room.world`, which keeps only what can't change. Edits need `canBuild`, checked for all `BUILDING` messages in `handleMessage`. Going to another world is `leave` plus `enter`, and the welcome carries an `arrival`. The client starts the effect as soon as it asks (`GameClient.depart`, also for a portal it sees in front of the player), the server answers `travelling` before the welcome, and the screen stays black, saying it is loading, until the welcome is there; an error or no answer within 5 s brings the old world back. `GameClient.onArrival` lets `GameView` keep the last picture of the old world for the effect (pixelating between overworlds, an iris within one). A login into a world the player may not enter goes to `homeFor` instead: `MAIN_WORLD` (`world1`), else a world of their own, else any they may enter. The seed makes `world1` open to building and owned by the first player, and keeps it public, which can't be changed. After a change of rights, `recheck` updates everyone in that overworld, and `sendAway` moves who may no longer be there, also through `homeFor`. Creating worlds and subworlds is limited per player (`WORLD_LIMITS`, counted from `worlds.created_by`). The world menu and the account menu are `UiState.menu`, so only one is open; the world menu is a `SidePanel` on the left, in place of the world widget, which is hidden while it is open. It opens on the world the player is in (`WorldMenu`); `WorldSharing` (rights, for the owner and admins) and `WorldSwitcher` (other worlds) are pages that lead back to it. Players never read "subworld" or "overworld": the texts say area and main map, and the role `player` is called visitor.

**Languages.** All texts players see are in `src/i18n/en.ts` and `de.ts` and shown with react-intl; ids are type-checked, so a missing translation doesn't compile. The server never sends sentences, only an `ErrorCode`, whose text is the message `notice.<code>`. The debug info that development shows under the world widget (`DebugInfo`, `import.meta.env.DEV`) is for developers only and isn't translated; builds leave it out.

**Legal pages.** The privacy policy and terms are static pages in `public/`, each in English (`privacy.html`, `terms.html`) and German (the same names in `de/`). URLs are always English, whatever the language of the page. Change both languages together. The privacy policy lists exactly what is stored, so update it when a feature stores, logs or shares something new about players.

**Client state.** `GameClient` owns the socket and the client's copy of the world, and is created once in `App.tsx`. It has two kinds of state:

- `UiState` is immutable and read by React through `useSyncExternalStore`.
- `tiles`, `others` and `me` are mutable and read directly by the canvas. React only learns about tile changes through the `tilesVersion` counter.

**Canvas.** `GameView` runs the game loop: input, camera and drawing.

**Movement.** Players are at whole world pixels, everything else (tiles, texts, interaction targets) at cells; `cellAt` converts. A player's position is the center of their hitbox, around the feet. `Walking` moves the local player immediately, one pixel and one axis at a time, and reports the position every 50 ms and before every change of direction. The server relies on that: `canMove` accepts a move only if a way exists that never goes back, and answers others with a `position` message. Both sides use the rules in `shared/movement.ts`, so change collisions and speeds only there; the speeds are whole pixels per frame at 60 and 120 Hz, and both axes of a diagonal step together. Walking straight into an edge that the middle of the hitbox is already past slides sideways around it (`nudge`, up to half the hitbox). Anything that makes `Walking` turn back within one report has to call `syncPlayer` first, like `nudge` does when it slides the other way. Walking into something without moving shows the push frames, for the own player only. Dust comes from everyone's positions in `countSteps` (`dust.ts`), when they start after standing or turn back. Positions are saved every few seconds and when a player leaves, not on every move.

**Live editing.** The tile editor has no draft: `GameClient.editTile` changes the local tile immediately and sends it, throttled per cell. Only changes travel, to keep the bandwidth low: `shared/patch.ts` works out a `TilePatch` (the pixels that changed in each frame as runs, and the settings that changed) and applies one, the same on both sides. A tile that wasn't there goes whole with `setTile`. The server applies a `patchTile` to what it has and broadcasts what that changed (`tilePatched`) to everyone including the sender, with `by` set to the editor's player id; a new tile goes out whole (`tile`). For each cell with edits of ours on their way, the client keeps the server's tile as far as it knows (`CellEdits`) and the changes it sent; every broadcast is applied to that, and ours that the server hasn't answered yet go on top again (`rebase`), because the server applies them after it. So two players painting the same tile both keep their pixels, and all clients end up with the same tile. An edit the server doesn't apply is answered with `editRefused` and what the cell holds. After a reconnect into the same world, what we changed since the last known server state is applied to what the server has now and sent again. Before anything that can lead to another world (menu, portal), `flushEdits` sends what is still throttled. The profile picture is sent the same way, as runs (`patchAvatar`, `playerAvatarPatched`). An edit refused because someone else's came first (the tile was removed, or the frames changed) isn't shown as an error: ours goes out again against what the server has, whole if the tile is gone.

**Interactions.** A tile's `interaction` is null or an object with a `kind`, `text` or `portal`, stored as JSON. A portal leads to the origin of another overworld or of a subworld of the same one (`isPortalTarget`); the editor only applies valid targets, because the server refuses the whole tile otherwise. In a subworld its `world` can be null, the way back: going through a portal into a subworld saves where the player stood in `subworld_entries`, per player and subworld, and `GameServer.goBack` returns there if they still fit (`fitsAt`), else to the overworld's origin. So that the entry is known, only builders enter subworlds directly (`mayJoinDirectly`, for the menu and logins); others only rejoin one they came into through a portal. `interactionTarget` in `shared/interaction.ts` holds the rules for what a player can interact with, an item lying in the cell before the tile's interaction; the client uses it for the indicator and the server to act, so `interact` messages carry no target. Facing and standing are as wide as the hitbox, so being a few pixels off still counts, but the cells of its middle come first (`candidates`). The indicator always sits in the middle of the cell it would trigger. The client keeps a press of `F` for `INTERACT_BUFFER_MS` and acts when there is a target, never into another world. Texts in the world belong to the server: it alone starts and ends them (`Room.showText`, `hideTexts`), so clients never run their own timers for them.

**Drawing order.** Bottom layers, items, dust, then players together with the top layers of tiles that aren't walkable, sorted by the players' feet and the top layers' `footLine` (the bottom edge of the hitbox), then the other top layers (roofs), the outlines of covered players, then edit marks, names, the interaction indicator and texts. Anything that can be under a roof is drawn before the roofs. `hiddenRoof` in `src/game/roofs.ts` decides which top layers are left out; that depends on the own player, and on the cell whose bottom layer is being painted, and never affects the server.

**Painting.** `PaintCanvas`, `ToolOptions`, `ColorPicker`, `usePaintTools` and `useSelection` in `src/ui/` know nothing about tiles, so the item editor uses them too. Both editors are inside a `SidePanel`. Colors are always opaque and replace what is there; only the eraser and deleting a selection make pixels (partly) transparent. Tools with a strength change a pixel only once per stroke. Bottom layers are always opaque. The hitbox is edited like a third layer (`EditLayer`), as a mask: the pencil blocks, the eraser frees. Copying and pasting go through the system clipboard as PNG at one pixel per pixel (`clipboard.ts`); the last copy is also in `localStorage`, so pasting it in any window puts it back where it was. Pasting blends by opacity. The tile editor keeps its `usePaintTools` above the editor of one cell, so the tool stays from cell to cell; undo and the rest belong to the cell. Over the canvas the wheel changes the brush size, one step per notch, collected on trackpads; dragging the fill tool fills every area it crosses (`fillLine`).

**Library.** A library tile holds one layer (`LibraryContent`), and using it never changes the other one. The hitbox belongs to the bottom layer.

**Animation.** Each layer can have an `Animation`: a speed and up to `MAX_FRAMES - 1` frames after its own pixels, which stay the first frame, so whatever only shows one picture (the world icon) shows that. The database keeps the frames after the first as one blob (`frames`/`fps`, `top_frames`/`top_fps`). Client tiles have a canvas per frame, and `canvasAt` in `src/game/animation.ts` picks the one due at `Date.now()`, so everyone sees the same frame. The hitbox and the foot line don't change between frames. In the tile editor the selected frame is per layer and not an undo step; undo steps hold the whole tile, frames included.

**Items.** An `Item` is drawn once per world; a `PlacedItem` is a cell with the id of one, at most one per cell, with or without a tile. Nothing copies the item's picture, so everything changes with it. Unlike tiles, items have a draft that is only sent when saving. `UiState.itemView` says what is open behind the "Manage world items" button; after saving and placing, the client waits for the server's answer before it moves on. Picking up and dropping happen on the server, which then sends the whole inventory.

**One resolution.** Everything inside the world is drawn in world pixels (the pixels of that world's tiles, whose size differs per world) at whole positions into a small scene canvas, which is then scaled up once. Never draw directly to the screen canvas, use smooth shapes or `fillText`, or scale sprites to the tile size. Text inside the world goes through `pixelText.ts`.

**Rules that span client and server**

- A cell without a tile is empty, black and not walkable.
- The origin tile (0, 0) is the spawn point: it can't be removed and is always walkable.
- A tile's `hitbox` (one bit per pixel) is only set when it isn't walkable and blocks only partly. Use `solidPart` to find out what blocks in a cell, not `walkable`, which also decides how a tile is interacted with.
- The top layer is only for looks: it never changes walking or interactions.
- Tile pixels are RGBA, base64 in messages and blobs in the database. Their length depends on the world's tile size, as do library tiles, so the library belongs to one world.
