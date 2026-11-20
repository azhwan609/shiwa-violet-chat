-- Invite codes: one per user, valid until the owner resets it.
CREATE TABLE public.invites (
  owner_id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.invites TO authenticated;
GRANT ALL ON public.invites TO service_role;
ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Owners read their own invite" ON public.invites
  FOR SELECT TO authenticated USING (owner_id = auth.uid());

-- Two-person rooms.
CREATE TABLE public.rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a uuid NOT NULL,
  user_b uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rooms_distinct_users CHECK (user_a <> user_b),
  CONSTRAINT rooms_pair_unique UNIQUE (user_a, user_b)
);
GRANT SELECT ON public.rooms TO authenticated;
GRANT ALL ON public.rooms TO service_role;
ALTER TABLE public.rooms ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read their rooms" ON public.rooms
  FOR SELECT TO authenticated USING (auth.uid() = user_a OR auth.uid() = user_b);

CREATE OR REPLACE FUNCTION public.is_room_member(_room uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.rooms r
    WHERE r.id = _room AND (r.user_a = auth.uid() OR r.user_b = auth.uid())
  );
$$;

-- Messages.
CREATE TABLE public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL DEFAULT auth.uid(),
  client_id text,
  kind text NOT NULL DEFAULT 'text' CHECK (kind IN ('text','image','audio','file')),
  body text,
  media_path text,
  file_name text,
  duration_ms integer,
  reply_to jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);
CREATE INDEX messages_room_created_idx ON public.messages (room_id, created_at DESC);
GRANT SELECT, INSERT, DELETE ON public.messages TO authenticated;
GRANT ALL ON public.messages TO service_role;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Members read live messages" ON public.messages
  FOR SELECT TO authenticated
  USING (public.is_room_member(room_id) AND (expires_at IS NULL OR expires_at > now()));
CREATE POLICY "Members send as themselves" ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (sender_id = auth.uid() AND public.is_room_member(room_id));
CREATE POLICY "Senders delete their messages" ON public.messages
  FOR DELETE TO authenticated USING (sender_id = auth.uid());

-- Code generator: 8 chars, no look-alike characters.
CREATE OR REPLACE FUNCTION public.generate_invite_code()
RETURNS text LANGUAGE plpgsql VOLATILE SET search_path = public, extensions AS $$
DECLARE
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  bytes bytea := extensions.gen_random_bytes(8);
  result text := '';
BEGIN
  FOR i IN 0..7 LOOP
    result := result || substr(alphabet, (get_byte(bytes, i) % length(alphabet)) + 1, 1);
  END LOOP;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_my_invite()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  c text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  SELECT code INTO c FROM public.invites WHERE owner_id = uid;
  IF c IS NOT NULL THEN RETURN c; END IF;
  LOOP
    BEGIN
      c := public.generate_invite_code();
      INSERT INTO public.invites (owner_id, code) VALUES (uid, c);
      RETURN c;
    EXCEPTION WHEN unique_violation THEN
      SELECT code INTO c FROM public.invites WHERE owner_id = uid;
      IF c IS NOT NULL THEN RETURN c; END IF;
    END;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_my_invite()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  c text;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  LOOP
    BEGIN
      c := public.generate_invite_code();
      INSERT INTO public.invites (owner_id, code) VALUES (uid, c)
      ON CONFLICT (owner_id) DO UPDATE SET code = EXCLUDED.code, updated_at = now();
      RETURN c;
    EXCEPTION WHEN unique_violation THEN
      -- collided with another user's code; try again
    END;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_with_code(_code text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  uid uuid := auth.uid();
  owner uuid;
  a uuid;
  b uuid;
  rid uuid;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'not signed in'; END IF;
  SELECT owner_id INTO owner FROM public.invites
    WHERE code = upper(regexp_replace(coalesce(_code, ''), '[^A-Za-z0-9]', '', 'g'));
  IF owner IS NULL THEN RAISE EXCEPTION 'invalid code'; END IF;
  IF owner = uid THEN RAISE EXCEPTION 'own code'; END IF;
  a := least(owner, uid);
  b := greatest(owner, uid);
  SELECT id INTO rid FROM public.rooms WHERE user_a = a AND user_b = b;
  IF rid IS NULL THEN
    INSERT INTO public.rooms (user_a, user_b) VALUES (a, b)
    ON CONFLICT (user_a, user_b) DO NOTHING
    RETURNING id INTO rid;
    IF rid IS NULL THEN
      SELECT id INTO rid FROM public.rooms WHERE user_a = a AND user_b = b;
    END IF;
  END IF;
  RETURN rid;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.generate_invite_code() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_my_invite() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.reset_my_invite() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.join_with_code(text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_room_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_invite() TO authenticated;
GRANT EXECUTE ON FUNCTION public.reset_my_invite() TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_with_code(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_room_member(uuid) TO authenticated;

ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
ALTER PUBLICATION supabase_realtime ADD TABLE public.rooms;

-- Private media, folder = room id.
CREATE POLICY "Room members read media" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'chat-media' AND public.is_room_member(((storage.foldername(name))[1])::uuid));
CREATE POLICY "Room members upload media" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-media' AND public.is_room_member(((storage.foldername(name))[1])::uuid));