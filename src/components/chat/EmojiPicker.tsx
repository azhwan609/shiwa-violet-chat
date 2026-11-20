import { memo } from "react";

const EMOJIS = (
  "😀 😃 😄 😁 😆 😅 😂 🤣 🥲 😊 😇 🙂 😉 😌 😍 🥰 😘 😗 😙 😚 😋 😛 😜 🤪 😝 🤗 🤭 🤫 🤔 🤐 😐 😑 " +
  "😶 😏 😒 🙄 😬 😮‍💨 🤥 😔 😪 😴 😷 🤒 🥵 🥶 😵 🤯 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 " +
  "😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 💀 💩 🤡 👻 👽 🤖 😺 😸 😹 😻 😼 😽 🙀 😿 😾 " +
  "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💯 💢 💥 💫 💦 💨 🔥 ✨ ⭐ 🌙 ☀️ 🌹 🌸 🍀 " +
  "👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👋 🙌 👏 🙏 💪 🫶 🤝 ✋ 👀 💋 🎉 🎁 🎂 ☕ 🍕 🍓 🎶 📷 📍 ✅ ❌ ⚡ 🌈 🕊️"
).split(" ");

export const EmojiPicker = memo(function EmojiPicker({ onPick }: { onPick: (e: string) => void }) {
  return (
    <div className="scrollbar-none grid max-h-64 grid-cols-8 gap-0.5 overflow-y-auto p-1">
      {EMOJIS.map((e) => (
        <button
          key={e}
          type="button"
          onClick={() => onPick(e)}
          className="grid h-9 w-9 place-items-center rounded-lg text-[22px] leading-none transition-colors hover:bg-accent active:scale-90"
        >
          {e}
        </button>
      ))}
    </div>
  );
});
