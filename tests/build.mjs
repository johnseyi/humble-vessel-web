// Production build that reads from the local WordPress stand-in instead of the real site.
import { spawn } from "node:child_process";
import { fakeWordPress } from "./helpers.mjs";

const wp = await fakeWordPress();
const build = spawn("npm", ["run", "build"], {
  stdio: "inherit",
  env: { ...process.env, WP_URL: wp.url, WP_BASIC_USER: "test-user", WP_BASIC_PASS: "test-pass", NEXT_TELEMETRY_DISABLED: "1" },
});
build.on("exit", (code) => {
  wp.close();
  process.exitCode = code ?? 1;
});
