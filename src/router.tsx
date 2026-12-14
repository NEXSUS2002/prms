import { createRouter } from "@tanstack/react-router";
import { createIsomorphicFn, getGlobalStartContext } from "@tanstack/react-start";
import { routeTree } from "./routeTree.gen";

/**
 * The page's Content-Security-Policy nonce (src/lib/csp.ts). On the server it comes from the request middleware in
 * src/start.ts; in the browser, from the csp-nonce meta tag the server wrote, so both render the same tags.
 */
const cspNonce = createIsomorphicFn()
  .server((): string | undefined => {
    try {
      return (getGlobalStartContext() as { nonce?: string } | undefined)?.nonce;
    } catch {
      return undefined;
    }
  })
  .client((): string | undefined => document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.content || undefined);

export function getRouter() {
  return createRouter({
    routeTree,
    ssr: { nonce: cspNonce() },
    defaultPreload: false,
    scrollRestoration: true,
    defaultErrorComponent: ({ error }) => (
      <div className="vp" style={{ minHeight: "100vh", padding: 32 }}>
        <div className="banner banner-danger" role="alert">
          <div>
            <b>Something went wrong.</b> {error instanceof Error ? error.message : String(error)}
          </div>
        </div>
      </div>
    ),
    defaultNotFoundComponent: () => (
      <div className="vp" style={{ minHeight: "100vh", padding: 32 }}>
        <h1 className="h1">Page not found</h1>
        <p className="lede">
          <a className="link" href="/">
            Back to sign in
          </a>
        </p>
      </div>
    ),
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
