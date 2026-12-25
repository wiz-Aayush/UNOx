// Start the game server:  node src/start.ts
import { networkInterfaces } from "node:os";
import { startServer } from "./server.ts";

const port = Number(process.env.PORT ?? 3000);

try {
  await startServer(port);
  console.log("\nUNOx is running!\n");
  console.log(`  On this computer:   http://localhost:${port}`);
  for (const list of Object.values(networkInterfaces())) {
    for (const address of list ?? []) {
      if (address.family === "IPv4" && !address.internal) {
        console.log(`  On the same Wi-Fi:  http://${address.address}:${port}`);
      }
    }
  }
  console.log("\nKeep this window open while you play. Press Ctrl + C to stop.\n");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") {
    console.error(`\nThe game is already running in another terminal. Open http://localhost:${port}, or close that terminal first.\n`);
    process.exit(1);
  }
  throw error;
}
