// Lets Node run the TypeScript routes directly, and blocks every connection that is not local.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import net from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = new URL("../", import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    const inApp = context.parentURL?.startsWith(root.href) && !context.parentURL.includes("/node_modules/");
    if (inApp && /^next\/\w+$/.test(specifier)) return next(`${specifier}.js`, context);
    if (inApp && (specifier.startsWith("@/") || specifier.startsWith("."))) {
      const url = specifier.startsWith("@/")
        ? new URL(specifier.slice(2), root)
        : new URL(specifier, context.parentURL);
      const file = fileURLToPath(url);
      if (!existsSync(file) && existsSync(`${file}.ts`)) return next(pathToFileURL(`${file}.ts`).href, context);
      return next(url.href, context);
    }
    return next(specifier, context);
  },
});

const isLocal = (host) => ["127.0.0.1", "localhost", "::1"].includes(host);

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const { hostname } = new URL(input instanceof Request ? input.url : input);
  if (!isLocal(hostname)) throw new Error(`Blocked test request to ${hostname}`);
  return realFetch(input, init);
};

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const host = typeof options === "object" ? options.host : args[1];
  if (host && !isLocal(host)) throw new Error(`Blocked test connection to ${host}`);
  return realConnect.apply(this, args);
};
