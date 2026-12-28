import { fork } from "node:child_process";
import { once } from "node:events";

const file = new URL("./instance.mjs", import.meta.url);
const setup = new URL("./setup.mjs", import.meta.url).href;

/** Sends each request from a separate process at the same moment, like separate server instances. */
export async function fromInstances(requests) {
  const children = requests.map((request) =>
    fork(file, [JSON.stringify(request)], { execArgv: ["--import", setup], silent: true })
  );
  await Promise.all(children.map((child) => once(child, "message")));
  const results = children.map((child) => once(child, "message").then(([result]) => result));
  for (const child of children) child.send("go");
  return Promise.all(results);
}
