import { homedir } from "node:os";
import { join } from "node:path";
import { readSnapshot } from "../src/reflect.js";

const home = process.env.DAUGHTER_HOME ?? join(homedir(), "daughter");
console.log(readSnapshot(home).text);
