// Usage: npm run add-user -- <name> <password>
// Creates a player, or sets a new password if the name already exists.
import path from "node:path";

import { hashPassword } from "./auth.ts";
import { Store } from "./db.ts";

const [name, password] = process.argv.slice(2);
if (!name || !password) {
  console.error("Usage: npm run add-user -- <name> <password>");
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, "..");
const store = new Store(
  process.env.DB_FILE ?? path.join(root, "data", "pixelworld.db"),
);
const existing = store.findUserByName(name);
if (existing) {
  store.setPassword(existing.id, hashPassword(password));
  console.log(`Updated password for "${existing.name}"`);
} else {
  store.createUser(name, hashPassword(password));
  console.log(`Created player "${name}"`);
}
store.close();
