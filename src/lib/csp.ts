// Security headers sent with every page (threat model, section 5: "Limits of a web wallet").
//
// The built-in wallet holds an open key in the page's memory, so a script injected into the page (through a bug that
// lets someone else's text be run as code) could read it or the passphrase. The Content-Security-Policy below lets
// the browser run only PRMS's own script files and the inline scripts that carry this response's random nonce, and
// lets the page connect only to PRMS itself and the blockchain node. An injected script therefore does not run, and
// one that did could not send what it read anywhere else.

/** A fresh random value for each page; an inline script runs only if it carries this exact value. */
export function newNonce(): string {
  return btoa(String.fromCharCode(...globalThis.crypto.getRandomValues(new Uint8Array(16))));
}

export function contentSecurityPolicy(nonce: string, rpcUrl: string): string {
  let rpc = "";
  try {
    rpc = new URL(rpcUrl).origin;
  } catch {
    // no blockchain node configured: the page may connect to PRMS only
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    // React writes style attributes (style={{ … }}); styles cannot run code, so inline styles are allowed.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:", // blob: shows a laboratory image before it is uploaded
    "font-src 'self'",
    `connect-src 'self'${rpc ? " " + rpc : ""}`, // the wallet sends signed transactions to the node directly
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'", // no other site may show PRMS in a frame and trick a user into typing the passphrase
  ].join("; ");
}

export function securityHeaders(opts: { nonce: string; rpcUrl: string; production: boolean }): Record<string, string> {
  return {
    // Only in production: the development server injects its own inline scripts for hot reloading.
    ...(opts.production ? { "Content-Security-Policy": contentSecurityPolicy(opts.nonce, opts.rpcUrl) } : {}),
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  };
}
