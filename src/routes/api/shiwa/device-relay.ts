import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

/**
 * Device relay: lets two paired phones exchange messages and photos over plain HTTPS
 * when Realtime WebSockets are blocked. Every call proves device identity with a private
 * device secret (only its SHA-256 hash is stored) and room membership is checked server-side.
 */

const secret = z.string().regex(/^[a-f0-9]{64}$/);
const code = z
  .string()
  .transform((value) => value.toUpperCase().replace(/[^A-Z0-9]/g, ""))
  .pipe(z.string().regex(/^SHIWA[A-HJ-NP-Z2-9]{8}$/));
const clientId = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z0-9-]+$/);

const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("register"), secret, code }),
  z.object({ action: z.literal("pair"), secret, friendCode: code }),
  z.object({ action: z.literal("rooms"), secret }),
  z.object({ action: z.literal("reset"), secret }),
  z.object({
    action: z.literal("poll"),
    secret,
    roomId: z.string().uuid(),
    after: z.string().datetime({ offset: true }).optional(),
    seenAfter: z.string().datetime({ offset: true }).optional(),
    wait: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("send-text"),
    secret,
    roomId: z.string().uuid(),
    clientId,
    text: z.string().trim().min(1).max(20_000),
    expiresAt: z.number().finite().positive().optional(),
  }),
  z.object({
    action: z.literal("send-image"),
    secret,
    roomId: z.string().uuid(),
    clientId,
    dataUrl: z.string().max(7_500_000),
    caption: z.string().max(4_000).optional(),
    expiresAt: z.number().finite().positive().optional(),
  }),
  z.object({
    action: z.literal("send-file"),
    secret,
    roomId: z.string().uuid(),
    clientId,
    mediaKind: z.enum(["file", "audio"]),
    dataUrl: z.string().max(7_500_000),
    fileName: z.string().trim().min(1).max(160),
    durationMs: z.number().int().min(0).max(3_600_000).optional(),
    expiresAt: z.number().finite().positive().optional(),
  }),
  z.object({
    action: z.literal("seen"),
    secret,
    roomId: z.string().uuid(),
    ids: z.array(clientId).min(1).max(200),
  }),
]);

const MAX_BODY = 7_800_000;
const headers = { "Cache-Control": "no-store, private" };
const fail = (message: string, status: number) =>
  Response.json({ error: message }, { status, headers });

type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];
type RelayRow = {
  id: string;
  room_id: string;
  sender_device: string;
  client_id: string;
  kind: string;
  body: string | null;
  media_path: string | null;
  file_name: string | null;
  duration_ms?: number | null;
  created_at: string;
  expires_at: string | null;
  seen_at: string | null;
};

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function readLimitedBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      throw new RangeError("too large");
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

async function findDevice(admin: Admin, deviceSecret: string) {
  const { data } = await admin
    .from("relay_devices")
    .select("id,invite_code")
    .eq("secret_hash", await sha256(deviceSecret))
    .maybeSingle();
  return data;
}

async function memberRoom(admin: Admin, roomId: string, deviceId: string) {
  const { data } = await admin
    .from("relay_rooms")
    .select("id,device_a,device_b")
    .eq("id", roomId)
    .or(`device_a.eq.${deviceId},device_b.eq.${deviceId}`)
    .maybeSingle();
  return data;
}

async function withMediaUrls(admin: Admin, rows: RelayRow[]) {
  return Promise.all(
    rows.map(async (row) => {
      if (!row.media_path) return { ...row, media_url: null };
      const { data } = await admin.storage
        .from("chat-media")
        .createSignedUrl(
          row.media_path,
          86_400,
          row.kind === "file" && row.file_name ? { download: row.file_name } : undefined,
        );
      return { ...row, media_url: data?.signedUrl ?? null };
    }),
  );
}

export const Route = createFileRoute("/api/shiwa/device-relay")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const origin = request.headers.get("origin");
        if (origin && origin !== new URL(request.url).origin) {
          return fail("Cross-origin relay requests are not allowed.", 403);
        }
        if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) {
          return fail("Request is too large.", 413);
        }
        if (!request.headers.get("content-type")?.includes("application/json")) {
          return fail("JSON content type is required.", 415);
        }
        let raw: unknown;
        try {
          raw = JSON.parse(await readLimitedBody(request));
        } catch (error) {
          return error instanceof RangeError
            ? fail("Request is too large.", 413)
            : fail("Request body is not valid JSON.", 400);
        }
        const parsed = requestSchema.safeParse(raw);
        if (!parsed.success) return fail("Request fields are invalid.", 400);
        const input = parsed.data;
        const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");

        if (input.action === "register") {
          const secretHash = await sha256(input.secret);
          const { data: owner } = await admin
            .from("relay_devices")
            .select("id,secret_hash")
            .eq("invite_code", input.code)
            .maybeSingle();
          if (owner && owner.secret_hash !== secretHash) {
            return fail("This invite key belongs to another device.", 409);
          }
          const { data: device, error } = await admin
            .from("relay_devices")
            .upsert(
              { secret_hash: secretHash, invite_code: input.code, last_seen_at: new Date().toISOString() },
              { onConflict: "secret_hash" },
            )
            .select("id")
            .single();
          if (error || !device) return fail("Could not register this device.", 503);
          return Response.json({ deviceId: device.id }, { headers });
        }

        const device = await findDevice(admin, input.secret);
        if (!device) return fail("This device is not registered.", 401);

        if (input.action === "pair") {
          const { data: friend } = await admin
            .from("relay_devices")
            .select("id")
            .eq("invite_code", input.friendCode)
            .maybeSingle();
          if (!friend) return fail("Invite key not found.", 404);
          if (friend.id === device.id) return fail("You cannot pair with your own key.", 400);
          const [deviceA, deviceB] = [device.id, friend.id].sort() as [string, string];
          const { data: room, error } = await admin
            .from("relay_rooms")
            .upsert({ device_a: deviceA, device_b: deviceB }, { onConflict: "device_a,device_b" })
            .select("id,created_at")
            .single();
          if (error || !room) return fail("Could not create the secure room.", 503);
          return Response.json({ roomId: room.id, deviceId: device.id }, { headers });
        }

        if (input.action === "rooms") {
          const { data: room } = await admin
            .from("relay_rooms")
            .select("id,created_at")
            .or(`device_a.eq.${device.id},device_b.eq.${device.id}`)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          return Response.json({ room: room ?? null, deviceId: device.id }, { headers });
        }

        if (input.action === "reset") {
          // A reset invite starts fresh: drop this device's rooms, their messages (cascade) and media.
          const { data: rooms } = await admin
            .from("relay_rooms")
            .select("id")
            .or(`device_a.eq.${device.id},device_b.eq.${device.id}`);
          for (const old of rooms ?? []) {
            const folder = `relay/${old.id}`;
            const { data: files } = await admin.storage.from("chat-media").list(folder, { limit: 1000 });
            if (files?.length) {
              await admin.storage.from("chat-media").remove(files.map((f) => `${folder}/${f.name}`));
            }
          }
          if (rooms?.length) {
            const { error } = await admin
              .from("relay_rooms")
              .delete()
              .in(
                "id",
                rooms.map((r) => r.id),
              );
            if (error) return fail("Could not clear the old chats.", 503);
          }
          return Response.json({ ok: true, cleared: rooms?.length ?? 0 }, { headers });
        }

        const room = await memberRoom(admin, input.roomId, device.id);
        if (!room) return fail("The room was not found or access was denied.", 404);

        if (
          input.action === "send-text" ||
          input.action === "send-image" ||
          input.action === "send-file"
        ) {
          const { data: existing } = await admin
            .from("relay_messages")
            .select("*")
            .eq("room_id", room.id)
            .eq("client_id", input.clientId)
            .maybeSingle();
          if (existing) {
            if (existing.sender_device !== device.id) return fail("Message key already in use.", 409);
            const [message] = await withMediaUrls(admin, [existing as RelayRow]);
            return Response.json({ message, duplicate: true }, { headers });
          }
          let mediaPath: string | null = null;
          let fileName: string | null = null;
          if (input.action === "send-image") {
            const match = input.dataUrl.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
            if (!match?.[1] || !match[2]) return fail("Photo data is invalid.", 400);
            const mime = match[1];
            const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
            const ext = mime.split("/")[1]!.replace("jpeg", "jpg");
            mediaPath = `relay/${room.id}/${input.clientId}.${ext}`;
            fileName = `photo.${ext}`;
            const { error: uploadError } = await admin.storage
              .from("chat-media")
              .upload(mediaPath, bytes, { contentType: mime, upsert: true });
            if (uploadError) return fail("Could not store this photo.", 503);
          }
          if (input.action === "send-file") {
            const match = input.dataUrl.match(/^data:([a-zA-Z0-9.+-]+\/[a-zA-Z0-9.+-]+)?(?:;[^,;]*)*;base64,([A-Za-z0-9+/=]+)$/);
            if (!match?.[2]) return fail("File data is invalid.", 400);
            const mime = match[1] || "application/octet-stream";
            const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
            const safeName = input.fileName.replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(-100) || "file";
            mediaPath = `relay/${room.id}/${input.clientId}-${safeName}`;
            fileName = input.fileName;
            const { error: uploadError } = await admin.storage
              .from("chat-media")
              .upload(mediaPath, bytes, { contentType: mime, upsert: true });
            if (uploadError) return fail("Could not store this file.", 503);
          }
          const { data: message, error } = await admin
            .from("relay_messages")
            .insert({
              room_id: room.id,
              sender_device: device.id,
              client_id: input.clientId,
              kind:
                input.action === "send-image"
                  ? "image"
                  : input.action === "send-file"
                    ? input.mediaKind
                    : "text",
              body:
                input.action === "send-image"
                  ? input.caption || null
                  : input.action === "send-file"
                    ? null
                    : input.text,
              duration_ms: input.action === "send-file" ? (input.durationMs ?? null) : null,
              media_path: mediaPath,
              file_name: fileName,
              expires_at: input.expiresAt ? new Date(input.expiresAt).toISOString() : null,
            })
            .select("*")
            .single();
          if (error || !message) return fail("Could not relay this message.", 503);
          const [withUrl] = await withMediaUrls(admin, [message as RelayRow]);
          return Response.json({ message: withUrl, duplicate: false }, { status: 201, headers });
        }

        if (input.action === "seen") {
          await admin
            .from("relay_messages")
            .update({ seen_at: new Date().toISOString() })
            .eq("room_id", room.id)
            .neq("sender_device", device.id)
            .is("seen_at", null)
            .in("client_id", input.ids);
          return Response.json({ ok: true }, { headers });
        }

        // poll: new partner/own messages after the cursor plus seen receipts for my messages.
        const deadline = Date.now() + (input.wait ? 10_000 : 0);
        while (true) {
          let messageQuery = admin.from("relay_messages").select("*").eq("room_id", room.id);
          messageQuery = input.after
            ? messageQuery.gt("created_at", input.after).order("created_at", { ascending: true }).limit(100)
            : messageQuery.order("created_at", { ascending: false }).limit(60);
          let seenQuery = admin
            .from("relay_messages")
            .select("client_id,seen_at")
            .eq("room_id", room.id)
            .eq("sender_device", device.id)
            .not("seen_at", "is", null)
            .order("seen_at", { ascending: true })
            .limit(200);
          if (input.seenAfter) seenQuery = seenQuery.gt("seen_at", input.seenAfter);
          const [messagesResult, seenResult] = await Promise.all([messageQuery, seenQuery]);
          if (messagesResult.error || seenResult.error) return fail("Could not read the relay.", 503);
          const rows = (messagesResult.data as RelayRow[]).slice();
          if (!input.after) rows.reverse();
          const seen = seenResult.data ?? [];
          if (rows.length || seen.length || Date.now() + 400 >= deadline) {
            return Response.json(
              { deviceId: device.id, messages: await withMediaUrls(admin, rows), seen },
              { headers },
            );
          }
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      },
    },
  },
});
