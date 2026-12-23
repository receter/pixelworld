// Usage: npm run block-player -- <name>     Logs a player out and keeps them out.
//        npm run unblock-player -- <name>
//        npm run delete-player -- <name>    Deletes a player; their tiles stay,
//                                           their worlds go to the first player.
// All of them also work while the game server is running.
import { DB_FILE, Store } from "./db.ts";
import { FIRST_PLAYER } from "./seed.ts";

const [action, name] = process.argv.slice(2);
if (!name || !["block", "unblock", "delete"].includes(action)) {
  console.error("Usage: npm run block|unblock|delete-player -- <name>");
  process.exit(1);
}

const store = new Store(DB_FILE);
const player = store.findUserByName(name);
if (!player) {
  console.error(`There is no player "${name}"`);
  process.exitCode = 1;
} else if (action === "delete") {
  const heir = store.findUserByName(FIRST_PLAYER.name);
  store.deleteUser(player.id, heir?.id ?? null);
  console.log(`Deleted player "${player.name}"`);
  console.log("They could sign up again. To keep someone out, block them.");
} else {
  store.setBlocked(player.id, action === "block");
  console.log(
    `${action === "block" ? "Blocked" : "Unblocked"} player "${player.name}"`,
  );
}
store.close();
