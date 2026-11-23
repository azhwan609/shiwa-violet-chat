import "../components/chat/chat-controls.css";
import { createFileRoute } from "@tanstack/react-router";
import { ChatScreen } from "@/components/chat/ChatScreen";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "SHIWA — Chat" },
      {
        name: "description",
        content:
          "A private, pitch-black chat with SHIWA: messages, photos, voice notes and replies.",
      },
      { property: "og:title", content: "SHIWA — Chat" },
      {
        property: "og:description",
        content:
          "A private, pitch-black chat with SHIWA: messages, photos, voice notes and replies.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ChatScreen,
});
