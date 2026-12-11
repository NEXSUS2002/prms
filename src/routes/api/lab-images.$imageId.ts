import { createFileRoute } from "@tanstack/react-router";
import { auth } from "~/lib/auth.server";
import { loadActor, requirePasswordChanged } from "~/server/actor.server";
import { labImage } from "~/server/lab.server";
import { AppError } from "~/server/util.server";

// An image attached to a laboratory result (FR6). It is served on its own address, so that an <img> can show it
// and a click can open it full size, and only when it is looked at, so the timeline itself stays small.
// lab.server.ts decides who may see it: the patient and the ordering physician.
const plain = (status: number, message: string) =>
  new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export const Route = createFileRoute("/api/lab-images/$imageId")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        try {
          const session = await auth.api.getSession({ headers: request.headers });
          if (!session) return plain(401, "Please sign in.");
          const actor = await loadActor(session.user.id);
          // The same rule as every server call (run() in session.server.ts): nothing before a temporary password is replaced.
          requirePasswordChanged(actor);
          const img = await labImage(actor, params.imageId);
          return new Response(new Uint8Array(img.bytes), {
            headers: {
              "content-type": img.type,
              "content-length": String(img.bytes.length),
              "content-disposition": `inline; filename="${img.name}"`,
              // A health record: never kept in a shared or public cache, nor in the browser after the page closes.
              "cache-control": "private, no-store",
              // The browser must treat the bytes as the stated image type and nothing else.
              "x-content-type-options": "nosniff",
              "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
            },
          });
        } catch (e) {
          if (e instanceof AppError) return plain(e.status, e.message);
          console.error(e);
          return plain(500, "Something went wrong on the server. Please try again.");
        }
      },
    },
  },
});
