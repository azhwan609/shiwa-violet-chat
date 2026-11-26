<!-- LOVABLE:BEGIN -->

> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.

<!-- LOVABLE:END -->

## Project rules

- Chat UI lives in `src/components/chat/`; pure message/outbox/self-destruct rules live in `src/lib/chat-state.ts`, HTTP relay/media helpers live in `src/lib/shiwa.functions.ts`, and relay endpoints live in `src/routes/api/shiwa/`.
- The composer owns its own draft state and all transcript callbacks are stable — typing must never re-render the message list.
- Authenticated rooms persist messages through Supabase; local-only rooms are not durable and their text cache is device-local. The app HTTP relay is a same-origin fallback, not an OS-level VPN tunnel; preserve room-membership validation and never expose the service-role key to browser code.
- Joker provider and web-research helpers live in `src/lib/ai-core/`; keep credentials server-side and final research URLs limited to verified search results.
