CREATE TABLE public.relay_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  secret_hash text NOT NULL UNIQUE,
  invite_code text NOT NULL UNIQUE CHECK (invite_code ~ '^SHIWA[A-HJ-NP-Z2-9]{8}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.relay_devices TO service_role;
ALTER TABLE public.relay_devices ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.relay_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_a uuid NOT NULL REFERENCES public.relay_devices(id) ON DELETE CASCADE,
  device_b uuid NOT NULL REFERENCES public.relay_devices(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (device_a < device_b),
  UNIQUE (device_a, device_b)
);
GRANT ALL ON public.relay_rooms TO service_role;
ALTER TABLE public.relay_rooms ENABLE ROW LEVEL SECURITY;
CREATE INDEX relay_rooms_device_b_idx ON public.relay_rooms (device_b, created_at DESC);
CREATE INDEX relay_rooms_device_a_idx ON public.relay_rooms (device_a, created_at DESC);

CREATE TABLE public.relay_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.relay_rooms(id) ON DELETE CASCADE,
  sender_device uuid NOT NULL,
  client_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('text', 'image')),
  body text,
  media_path text,
  file_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  seen_at timestamptz,
  UNIQUE (room_id, client_id)
);
GRANT ALL ON public.relay_messages TO service_role;
ALTER TABLE public.relay_messages ENABLE ROW LEVEL SECURITY;
CREATE INDEX relay_messages_room_created_idx ON public.relay_messages (room_id, created_at);
CREATE INDEX relay_messages_room_seen_idx ON public.relay_messages (room_id, seen_at);