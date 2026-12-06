import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff, FlipHorizontal, Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import type { Contact } from "./contact";
import { formatDuration } from "./AudioPlayer";

export type CallKind = "voice" | "video";
export type CallPhase = "incoming" | "outgoing" | "active";
export type WebRtcSignalEvent = "call:offer" | "call:answer" | "call:ice";
export type WebRtcSignalPayload = {
  callId?: string;
  senderId?: string;
  description?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
};

type Props = {
  contact: Contact;
  kind: CallKind;
  phase: CallPhase;
  isInitiator: boolean;
  startedAt?: number;
  onAccept?: () => void;
  onDecline?: () => void;
  onEnd: () => void;
  onSignal: (
    handler: (event: WebRtcSignalEvent, payload: WebRtcSignalPayload) => void,
  ) => () => void;
  sendSignal: (event: WebRtcSignalEvent, payload: WebRtcSignalPayload) => Promise<boolean>;
};

function playRingtone(context: AudioContext) {
  const notes = [659.25, 783.99, 987.77, 783.99];
  const start = context.currentTime;
  notes.forEach((frequency, index) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const at = start + index * 0.18;
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency, at);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.07, at + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.16);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + 0.18);
  });
}

export function CallOverlay({
  contact,
  kind,
  phase,
  isInitiator,
  startedAt,
  onAccept,
  onDecline,
  onEnd,
  onSignal,
  sendSignal,
}: Props) {
  const durationStart = startedAt ?? Date.now();
  const [now, setNow] = useState(durationStart);
  const [mediaError, setMediaError] = useState("");
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const localVideo = useRef<HTMLVideoElement>(null);
  const remoteVideo = useRef<HTMLVideoElement>(null);
  const remoteAudio = useRef<HTMLAudioElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const remoteSetRef = useRef(false);
  const queuedCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingSignalsRef = useRef<
    Array<{ event: WebRtcSignalEvent; payload: WebRtcSignalPayload }>
  >([]);
  const activeCall = phase === "active";

  useEffect(() => {
    if (!activeCall) return;
    const localVideoElement = localVideo.current;
    const remoteVideoElement = remoteVideo.current;
    const remoteAudioElement = remoteAudio.current;
    let cancelled = false;
    const connect = async () => {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setMediaError("Calls require a secure connection and browser media support.");
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: kind === "video" ? { facingMode: "user" } : false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (localVideo.current) localVideo.current.srcObject = stream;
        const pc = new RTCPeerConnection({
          iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
        });
        peerRef.current = pc;
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
        pc.ontrack = (event) => {
          const remote = event.streams[0];
          if (!remote) return;
          if (remoteVideo.current) remoteVideo.current.srcObject = remote;
          if (remoteAudio.current) remoteAudio.current.srcObject = remote;
        };
        pc.onicecandidate = (event) => {
          if (event.candidate) void sendSignal("call:ice", { candidate: event.candidate.toJSON() });
        };
        for (const queued of pendingSignalsRef.current.splice(0)) {
          const data = queued.payload;
          if (queued.event === "call:ice") {
            const candidate = data.candidate as RTCIceCandidateInit | undefined;
            if (candidate) queuedCandidatesRef.current.push(candidate);
          } else {
            const description = data.description as RTCSessionDescriptionInit | undefined;
            if (description) {
              await pc.setRemoteDescription(description);
              remoteSetRef.current = true;
              for (const candidate of queuedCandidatesRef.current.splice(0))
                await pc.addIceCandidate(candidate);
              if (queued.event === "call:offer") {
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                await sendSignal("call:answer", { description: answer });
              }
            }
          }
        }
        if (isInitiator) {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await sendSignal("call:offer", { description: offer });
        }
      } catch (error) {
        if (cancelled) return;
        const name = error instanceof DOMException ? error.name : "";
        setMediaError(
          name === "NotAllowedError"
            ? "Allow microphone/camera access in your browser to call."
            : name === "NotFoundError"
              ? "No suitable microphone or camera was found."
              : "Could not start call media. Check device permissions and try again.",
        );
      }
    };
    void connect();
    return () => {
      cancelled = true;
      const pc = peerRef.current;
      if (pc) {
        pc.ontrack = null;
        pc.onicecandidate = null;
        pc.close();
      }
      peerRef.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      remoteSetRef.current = false;
      queuedCandidatesRef.current = [];
      pendingSignalsRef.current = [];
      if (localVideoElement) localVideoElement.srcObject = null;
      if (remoteVideoElement) remoteVideoElement.srcObject = null;
      if (remoteAudioElement) remoteAudioElement.srcObject = null;
    };
  }, [activeCall, isInitiator, kind, phase, sendSignal]);

  useEffect(() => {
    if (!activeCall) return;
    const handleSignal = async (event: WebRtcSignalEvent, payload: WebRtcSignalPayload) => {
      const pc = peerRef.current;
      if (!pc) {
        pendingSignalsRef.current.push({ event, payload });
        return;
      }
      try {
        if (event === "call:ice") {
          const candidate = payload.candidate as RTCIceCandidateInit | undefined;
          if (!candidate) return;
          if (!remoteSetRef.current) queuedCandidatesRef.current.push(candidate);
          else await pc.addIceCandidate(candidate);
        } else {
          const description = payload.description as RTCSessionDescriptionInit | undefined;
          if (!description) return;
          await pc.setRemoteDescription(description);
          remoteSetRef.current = true;
          for (const candidate of queuedCandidatesRef.current.splice(0))
            await pc.addIceCandidate(candidate);
          if (event === "call:offer") {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await sendSignal("call:answer", { description: answer });
          }
        }
      } catch (error) {
        console.warn("Call negotiation signal failed", error);
      }
    };
    const wrapped = (event: WebRtcSignalEvent, payload: WebRtcSignalPayload) => {
      void handleSignal(event, payload);
    };
    return onSignal(wrapped);
  }, [activeCall, onSignal, sendSignal]);

  useEffect(() => {
    if (phase !== "active") return;
    setNow(durationStart);
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [durationStart, phase]);

  useEffect(() => {
    if (phase !== "incoming") return;
    let context: AudioContext | undefined;
    let ringtoneTimer: ReturnType<typeof setInterval> | undefined;
    try {
      context = new AudioContext();
      void context.resume();
      playRingtone(context);
      ringtoneTimer = setInterval(() => {
        if (context?.state === "running") playRingtone(context);
      }, 2_500);
    } catch {
      // A browser may block audio until the user taps Accept or Decline.
    }
    return () => {
      if (ringtoneTimer) clearInterval(ringtoneTimer);
      void context?.close();
    };
  }, [phase]);

  const title = kind === "video" ? "Video call" : "Voice call";
  const status =
    phase === "incoming"
      ? `${title} incoming`
      : phase === "outgoing"
        ? `${title} calling…`
        : `${title} active · ${formatDuration(now - durationStart)}`;

  return (
    <div
      role="dialog"
      aria-label={`${title} with ${contact.spokenName}`}
      className="pt-safe-header pb-safe-toolbar fixed inset-0 z-50 isolate flex flex-col items-center bg-background"
    >
      <div className="relative z-10 mt-24 flex flex-col items-center">
        <div className="rounded-full p-1 animate-vpn-pulse">
          <img src={contact.avatarUrl} alt="" className="h-36 w-36 rounded-full object-cover" />
        </div>
        <h2 className="mt-6 text-3xl font-extrabold">{contact.name}</h2>
        <p className="mt-2 text-muted-foreground">{status}</p>
      </div>

      {activeCall && (
        <>
          <video
            ref={remoteVideo}
            autoPlay
            muted
            playsInline
            className={
              kind === "video"
                ? "pointer-events-none absolute inset-0 z-0 h-full w-full object-cover"
                : "hidden"
            }
            aria-label="Partner video"
          />
          <video
            ref={localVideo}
            autoPlay
            muted
            playsInline
            className={
              kind === "video"
                ? "absolute right-4 top-4 z-10 h-32 w-24 rounded-xl bg-black object-cover"
                : "hidden"
            }
            aria-label="Your video"
          />
          <audio ref={remoteAudio} autoPlay aria-label="Partner audio" />
          {mediaError && (
            <p
              role="alert"
              className="mx-5 mt-4 rounded-lg bg-destructive/10 p-3 text-center text-sm text-destructive"
            >
              {mediaError}
            </p>
          )}
        </>
      )}

      {phase === "incoming" ? (
        <div className="mt-auto mb-10 flex items-center gap-12">
          <button
            type="button"
            onClick={onDecline ?? onEnd}
            aria-label="Decline call"
            className="grid h-16 w-16 place-items-center rounded-full bg-destructive text-destructive-foreground active:scale-90"
          >
            <PhoneOff size={28} />
          </button>
          <button
            type="button"
            onClick={onAccept}
            aria-label="Accept call"
            className="grid h-16 w-16 place-items-center rounded-full bg-emerald-500 text-white active:scale-90"
          >
            <Phone size={28} />
          </button>
        </div>
      ) : (
        <div className="relative z-10 mt-auto mb-10 flex items-center gap-5">
          {activeCall && (
            <>
              <button
                type="button"
                aria-label={muted ? "Unmute microphone" : "Mute microphone"}
                onClick={() => {
                  streamRef.current?.getAudioTracks().forEach((track) => {
                    track.enabled = muted;
                  });
                  setMuted(!muted);
                }}
                className="grid h-12 w-12 place-items-center rounded-full bg-muted"
              >
                <span className="sr-only">{muted ? "Unmute microphone" : "Mute microphone"}</span>
                {muted ? <MicOff /> : <Mic />}
              </button>
              {kind === "video" && (
                <>
                  <button
                    type="button"
                    aria-label={cameraOff ? "Turn camera on" : "Turn camera off"}
                    onClick={() => {
                      streamRef.current?.getVideoTracks().forEach((track) => {
                        track.enabled = cameraOff;
                      });
                      setCameraOff(!cameraOff);
                    }}
                    className="grid h-12 w-12 place-items-center rounded-full bg-muted"
                  >
                    {cameraOff ? <CameraOff /> : <Camera />}
                  </button>
                  <button
                    type="button"
                    aria-label="Flip camera"
                    onClick={async () => {
                      const next = facingMode === "user" ? "environment" : "user";
                      try {
                        const replacement = await navigator.mediaDevices.getUserMedia({
                          video: { facingMode: next },
                          audio: false,
                        });
                        const track = replacement.getVideoTracks()[0];
                        if (!track) {
                          replacement.getTracks().forEach((item) => item.stop());
                          return;
                        }
                        const old = streamRef.current?.getVideoTracks()[0];
                        const sender = peerRef.current
                          ?.getSenders()
                          .find((item) => item.track?.kind === "video");
                        if (!sender) {
                          track.stop();
                          return;
                        }
                        track.enabled = !cameraOff;
                        await sender.replaceTrack(track);
                        if (old) {
                          streamRef.current?.removeTrack(old);
                          old.stop();
                        }
                        streamRef.current?.addTrack(track);
                        if (localVideo.current && streamRef.current)
                          localVideo.current.srcObject = streamRef.current;
                        setFacingMode(next);
                      } catch {
                        setMediaError("Could not switch cameras on this device.");
                      }
                    }}
                    className="grid h-12 w-12 place-items-center rounded-full bg-muted"
                  >
                    <FlipHorizontal />
                  </button>
                </>
              )}
            </>
          )}
          <button
            type="button"
            onClick={onEnd}
            aria-label="End call"
            className="grid h-16 w-16 place-items-center rounded-full bg-destructive text-destructive-foreground active:scale-90"
          >
            <PhoneOff size={28} />
          </button>
        </div>
      )}
    </div>
  );
}
