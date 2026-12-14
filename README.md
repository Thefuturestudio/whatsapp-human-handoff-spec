# whatsapp-human-handoff-spec

A production-grade, bilingual (**English + Spanish**) reliability specification, JSON Schema, and zero-dependency deterministic reference state-machine router for **WhatsApp Business AI-to-human handoff**.

Built by **[The Future Studio](https://thefuturestudio.online/best-whatsapp-automation-tool-ai-human-handoff/)** for clinics, service businesses, and regulated front offices that cannot afford silent escalation failures or bot/human double-replies.

## What's Inside

- [`SPEC.md`](SPEC.md) — Formal 5-state lifecycle (`BOT_ACTIVE`, `ESCALATION_PENDING`, `HUMAN_OWNED`, `RESOLVED`, `COOLDOWN`), deterministic safety triggers, webhook idempotency rules, and Meta 24-hour customer service window enforcement.
- [`schemas/handoff-state.schema.json`](schemas/handoff-state.schema.json) — JSON Schema (Draft 2020-12) for conversation state and audit logs.
- [`src/handoff-router.mjs`](src/handoff-router.mjs) — Zero-dependency ES module reference implementation with bilingual EN/ES triggers and handoff responses.
- [`tests/handoff.test.mjs`](tests/handoff.test.mjs) — Automated `node:test` verification suite.

## Quick Start

```bash
git clone https://github.com/Thefuturestudio/whatsapp-human-handoff-spec.git
cd whatsapp-human-handoff-spec
npm test
```

## Example Usage

```js
import {
  createConversationState,
  processInboundMessage,
  claimByHuman,
  resolveByHuman,
} from "./src/handoff-router.mjs";

let state = createConversationState({ conversationId: "wa_thread_1001", lang: "es" });

const decision = processInboundMessage(state, {
  messageId: "wamid.example.001",
  text: "Necesito hablar con una persona sobre mi cita",
});

// decision.action === "ESCALATE_AND_NOTIFY_STAFF"
// decision.botReplyAllowed === false
// decision.state.botMuted === true
state = claimByHuman(decision.state, "receptionist_01");
state = resolveByHuman(state, "receptionist_01", { cooldownMinutes: 30 });
```

## Further Reading

- English guide: [WhatsApp Automation with Reliable AI-to-Human Handoff](https://thefuturestudio.online/best-whatsapp-automation-tool-ai-human-handoff/)
- Spanish guide: [Automatizacion de WhatsApp Business en Panama](https://thefuturestudio.online/es/automatizacion-whatsapp-panama/)

## License

MIT — Copyright (c) 2026 The Future Studio Agency, LLC.
