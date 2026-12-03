/** Import this FIRST in any Node entrypoint: loads .env.local then .env. */
import { config } from "dotenv";

config({ path: [".env.local", ".env"], quiet: true } as Parameters<typeof config>[0]);
