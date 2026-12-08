/** Prints a summary of the match journal. Usage: node dist/journal-report.js [path/to/journal.jsonl] */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { summariseJournal, type JournalLine } from "./journal.js";

const file = process.argv[2] ?? join(process.env["DATA_DIR"] ?? join(homedir(), ".local/share/frost"), "journal.jsonl");
let text = "";
try {
  text = readFileSync(file, "utf8");
} catch {
  process.stdout.write(`No journal at ${file} yet.\n`);
  process.exit(0);
}
const lines: JournalLine[] = [];
for (const row of text.split("\n")) {
  if (!row) continue;
  try {
    lines.push(JSON.parse(row) as JournalLine);
  } catch {
    // A torn line from a crash: skip it.
  }
}
process.stdout.write(`${summariseJournal(lines)}\n`);
