import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const requestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("poll"),
    roomId: z.string().uuid(),
    after: z.number().finite().nonnegative().optional(),
  }),
  z.object({
    action: z.literal("send-text"),
    roomId: z.string().uuid(),
    clientId: z
      .string()
      .min(1)
      .max(80)
      .regex(/^[A-Za-z0-9-]+$/),
    text: z.string().trim().min(1).max(20_000),
    expiresAt: z.number().finite().positive().optional(),
  }),
]);

const jsonHeaders = { "Cache-Control": "no-store, private" };
const jsonError = (message: string, status: number) =>
  Response.json({ error: message }, { status, headers: jsonHeaders });

async function readLimitedBody(request: Request, maxBytes: number) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new RangeError("Request is too large.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

async function getAuthorizedRoom(request: Request, roomId: string) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) {
    return { response: jsonError("Cross-origin relay requests are not allowed.", 403) } as const;
  }
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return { response: jsonError("Authentication is required.", 401) } as const;

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: auth, error: authError } = await supabaseAdmin.auth.getUser(token);
  if (authError || !auth.user) {
    return { response: jsonError("The session is invalid or expired.", 401) } as const;
  }

  const { data: room, error: roomError } = await supabaseAdmin
    .from("rooms")
    .select("id")
    .eq("id", roomId)
    .or(`user_a.eq.${auth.user.id},user_b.eq.${auth.user.id}`)
    .maybeSingle();
  if (roomError || !room) {
    return { response: jsonError("The room was not found or access was denied.", 404) } as const;
  }
  return { supabaseAdmin, userId: auth.user.id } as const;
}

export const Route = createFileRoute("/api/shiwa/relay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const contentLength = Number(request.headers.get("content-length") ?? 0);
        if (contentLength > 48_000) return jsonError("Request is too large.", 413);
        if (!request.headers.get("content-type")?.includes("application/json")) {
          return jsonError("JSON content type is required.", 415);
        }

        let raw: unknown;
        try {
          raw = JSON.parse(await readLimitedBody(request, 48_000));
        } catch (error) {
          if (error instanceof RangeError) return jsonError("Request is too large.", 413);
          return jsonError("Request body is not valid JSON.", 400);
        }
        const parsed = requestSchema.safeParse(raw);
        if (!parsed.success) return jsonError("Request fields are invalid.", 400);
        const input = parsed.data;
        const authorized = await getAuthorizedRoom(request, input.roomId);
        if ("response" in authorized) return authorized.response;
        const { supabaseAdmin, userId } = authorized;

        if (input.action === "send-text") {
          const { data: existing, error: lookupError } = await supabaseAdmin
            .from("messages")
            .select("id,client_id,room_id,sender_id,kind,body,created_at,expires_at")
            .eq("room_id", input.roomId)
            .eq("client_id", input.clientId)
            .maybeSingle();
          if (lookupError) return jsonError("Could not verify the message idempotency key.", 503);
          if (existing) {
            if (existing.sender_id !== userId || existing.body !== input.text) {
              return jsonError("The idempotency key is already in use.", 409);
            }
            return Response.json({ message: existing, duplicate: true }, { headers: jsonHeaders });
          }

          const { data: message, error } = await supabaseAdmin
            .from("messages")
            .insert({
              room_id: input.roomId,
              sender_id: userId,
              client_id: input.clientId,
              kind: "text",
              body: input.text,
              expires_at: input.expiresAt ? new Date(input.expiresAt).toISOString() : null,
            })
            .select("id,client_id,room_id,sender_id,kind,body,created_at,expires_at")
            .single();
          if (error || !message) return jsonError("Could not relay this message.", 503);
          return Response.json(
            { message, duplicate: false },
            { status: 201, headers: jsonHeaders },
          );
        }

        const deadline = Date.now() + 14_000;
        do {
          let query = supabaseAdmin
            .from("messages")
            .select("*")
            .eq("room_id", input.roomId)
            .order("created_at", { ascending: true })
            .limit(100);
          if (input.after) query = query.gt("created_at", new Date(input.after).toISOString());
          const { data, error } = await query;
          if (error) return jsonError("Could not read relayed messages.", 503);
          if (data?.length) return Response.json({ messages: data }, { headers: jsonHeaders });
          if (Date.now() + 1_500 >= deadline) break;
          await new Promise((resolve) => setTimeout(resolve, 1_500));
        } while (Date.now() < deadline);
        return Response.json({ messages: [] }, { headers: jsonHeaders });
      },
    },
  },
});
