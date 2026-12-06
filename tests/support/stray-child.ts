/**
 * Child process for tests/stray.test.ts. Leaves a rejection unhandled the way web3.js's confirm does
 * (an async block nobody awaits, whose RPC read throws a 429), then says whether it is still alive.
 * With "install" as its argument it installs the keeper's handler first.
 */
import { installStrayRejectionHandler, strayRejections } from "../../keeper/stray";

if (process.argv.includes("install")) installStrayRejectionHandler((line) => console.log(`LOG ${line}`));

void (async () => {
  await new Promise((r) => setTimeout(r, 5));
  throw new Error('429 Too Many Requests: {"message":"Connection rate limits exceeded"} https://rpc.example.test/?api-key=SECRETVALUE');
})();

setTimeout(() => {
  console.log(`ALIVE ${strayRejections().count}`);
  process.exit(0);
}, 200);
