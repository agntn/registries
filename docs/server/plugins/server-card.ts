import { serverCardHook } from "@agntn/tools/toolkit";
import { serverInfo } from "../../../src/server-info.ts";
import { siteTools } from "../utils/registries-mcp";

/** Docus sees the page tools but misses the registries added by the handler. */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook("agent-discovery:mcp-server-card", serverCardHook(serverInfo, siteTools()));
});
