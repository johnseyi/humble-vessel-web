// Runs one request in its own process, the way a separate server instance would.
import { post, read } from "./helpers.mjs";

const { route, body, headers } = JSON.parse(process.argv[2]);
console.error = () => {};
const { POST } = await import(`@/app/${route}/route`);
process.send("ready");
process.once("message", async () => {
  process.send(await read(await POST(post(body, headers))));
  process.disconnect();
});
