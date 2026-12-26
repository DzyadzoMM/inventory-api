// Usage: npm run user:create -- <username>
// Asks for the password twice with hidden input and creates a Worker.
import { createInterface } from "node:readline";
import { CreateWorkerError, createWorker } from "../auth.js";
import { prisma } from "../db.js";

class CliError extends Error {}

// Reads one line from a terminal without echoing it.
function readHiddenLine(prompt: string): Promise<string> {
  const input = process.stdin;
  const output = process.stderr;

  return new Promise((resolve, reject) => {
    let line = "";
    output.write(prompt);
    input.setRawMode(true);
    input.setEncoding("utf8");
    input.resume();

    const finish = (): void => {
      input.setRawMode(false);
      input.pause();
      input.off("data", onData);
      output.write("\n");
    };

    const onData = (chunk: string): void => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") {
          finish();
          resolve(line);
          return;
        }
        if (char === "\u0003" || char === "\u0004") {
          // Ctrl+C or Ctrl+D
          finish();
          reject(new CliError("Cancelled."));
          return;
        }
        if (char === "\u007f" || char === "\b") {
          line = [...line].slice(0, -1).join("");
        } else {
          line += char;
        }
      }
    };

    input.on("data", onData);
  });
}

// Reads the given number of lines from piped (non-terminal) input.
async function readPipedLines(count: number): Promise<string[]> {
  const rl = createInterface({ input: process.stdin, terminal: false });
  const lines: string[] = [];
  for await (const line of rl) {
    lines.push(line);
    if (lines.length === count) break;
  }
  rl.close();
  if (lines.length < count) {
    throw new CliError("Expected the password twice on standard input.");
  }
  return lines;
}

async function readPasswordTwice(): Promise<[string, string]> {
  if (!process.stdin.isTTY) {
    const [first, second] = await readPipedLines(2);
    return [first, second];
  }
  const first = await readHiddenLine("Password: ");
  const second = await readHiddenLine("Repeat password: ");
  return [first, second];
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length !== 1 || args[0].trim() === "") {
    throw new CliError("Usage: npm run user:create -- <username>");
  }
  const username = args[0];

  const [password, repeated] = await readPasswordTwice();
  if (password !== repeated) {
    throw new CliError("Passwords do not match.");
  }

  const worker = await createWorker({ username, password });
  console.log(`Created Worker "${worker.username}" (id ${worker.id}).`);
}

try {
  await main();
} catch (err) {
  if (err instanceof CliError || err instanceof CreateWorkerError) {
    console.error(`Error: ${err.message}`);
  } else {
    console.error(err);
  }
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
