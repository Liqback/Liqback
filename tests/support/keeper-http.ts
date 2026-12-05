/**
 * Starts the keeper's HTTP server on a free port, the way production runs it (tsx), for
 * tests/limits.test.ts. The parent sets a throwaway store path and no keeper key, so nothing
 * here can sign or spend. Prints "PORT <n>" once listening.
 */
import type { AddressInfo } from "node:net";
import { startServer } from "../../keeper/server";

const server = startServer(0);
server.on("listening", () => console.log(`PORT ${(server.address() as AddressInfo).port}`));
