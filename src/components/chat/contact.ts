import portrait from "@/assets/shiwa-portrait.jpg.asset.json";

export type Contact = { id: string; name: string; spokenName: string; avatarUrl: string };

/** The conversation partner shown in the header and hero. */
export const SHIWA: Contact = {
  id: "shiwa",
  name: "sнιwα",
  spokenName: "SHIWA",
  avatarUrl: portrait.url,
};
