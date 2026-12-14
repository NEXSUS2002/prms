// Runs on the server before every request that TanStack Start handles.
import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { setResponseHeaders } from "@tanstack/react-start/server";
import { newNonce, securityHeaders } from "~/lib/csp";
import { publicChainConfig } from "~/server/chain.server";

/** Sets the security headers and hands the page's nonce to the router (src/router.tsx), which puts it on every inline script. */
const securityHeadersMiddleware = createMiddleware({ type: "request" }).server(async ({ next }) => {
  const nonce = newNonce();
  setResponseHeaders(new Headers(securityHeaders({ nonce, rpcUrl: publicChainConfig().rpcUrl, production: process.env.NODE_ENV === "production" })));
  return next({ context: { nonce } });
});

export const startInstance = createStart(() => ({
  requestMiddleware: [
    // The check TanStack Start applies by itself when no middleware is configured: server functions may only be called
    // from PRMS's own pages, not by a form or script on another site using the user's cookie.
    createCsrfMiddleware({ filter: (ctx) => ctx.handlerType === "serverFn" }),
    securityHeadersMiddleware,
  ],
}));
