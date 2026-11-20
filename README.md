# Shiwa Violet Chat

Redesign the existing chat application's UI to match the uploaded reference image ("SHIWA") with 100% visual precision, while strictly preserving ALL existing backend, database, pairing, proxy, and messaging features.



STRICT RULE: Do NOT break or simplify existing functionality. This is an in-place visual redesign of the existing TanStack Start + Supabase app.



1. EXACT VISUAL IDENTITY & PALETTE:

- Background: Pure pitch black (#000000) across the entire screen (remove wallpapers/patterns).

- Accent Color: Electric purple / violet (#6C38FF / #703BF7) matching the icons and buttons in the reference screenshot.

- Typography: Bold white for primary titles/contact name, subtle light gray for placeholders, white for incoming text.



2. TOP NAVIGATION BAR (Header):

- Left to right in a single horizontal row on pure black:

  1. Purple back arrow (<).

  2. Small circular avatar with the contact's black-and-white portrait.

  3. Purple voice-call icon (keep wired to call action).

  4. Purple video-call icon (keep wired to video action).

  5. Purple settings gear icon (opens the existing typography and device settings dialog).

  6. Circular purple button with white lowercase "vpn" text (wired to the existing BLUE PROXY toggle, preserving Direct/Connecting/Connected states).



3. CONTACT HERO PROFILE AREA:

- Centered at the top of the conversation view:

  - Large circular contact profile image (using the black-and-white portrait from the reference).

  - Centered contact name directly below: "SHIWA" in bold, clean white typography.

  - Surroundings remain seamless pure black.



4. MESSAGE COMPOSER (Bottom Input):

- Rounded pill-shaped container with subtle dark-gray background (#161618 or #1F1F23):

  - Placeholder: "Message" in muted light gray.

  - Inside the right edge of the pill:

    - Purple smiley / emoji face icon (opens existing emoji picker).

    - Purple send paper-airplane icon (immediately sends message, preserving optimistic outbox queue).

- Input must stay instant and lag-free without rerendering the transcript.



5. BOTTOM ATTACHMENT TOOLBAR:

- Directly beneath the input pill, four purple action icons in a clean horizontal row:

  1. Plus (+) icon (opens attachment menu / self-destruct timer).

  2. Camera icon (opens camera capture / photo editor).

  3. Gallery icon (opens image picker).

  4. Microphone icon (activates existing voice recording / audio notes).



6. CHAT STREAM & COMPATIBILITY:

- Preserve all existing capabilities:

  - Anonymous pairing and room RLS.

  - BLUE PROXY relay for text, presence (Typing / Online), and media.

  - Swipe-to-reply with Telegram-style quote block.

  - Photo editor with arrow and annotation tools before sending.

  - Persian typography support (Vazirmatn, Estedad, Sahel, Shabnam, etc.) and auto-RTL.

  - Fast message history pagination and receipt checks.



Make sure the layout is fully responsive, safe-area padded for mobile/Android viewports, and matches the uploaded screenshot down to every icon and spacing.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://shiwa-violet-chat.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/42776a6a-af3c-4b20-9d79-b025b5a83ad1).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
