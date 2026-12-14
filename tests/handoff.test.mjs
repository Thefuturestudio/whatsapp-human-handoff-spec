import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  STATES,
  REASONS,
  createConversationState,
  processInboundMessage,
  claimByHuman,
  resolveByHuman,
  checkOutboundDeliveryPolicy,
} from "../src/handoff-router.mjs";

describe("whatsapp-human-handoff-spec reference router", () => {
  it("allows routine scheduling questions in BOT_ACTIVE", () => {
    const s0 = createConversationState({ conversationId: "wa_demo_01", lang: "en", now: "2026-12-14T10:00:00Z" });
    const r1 = processInboundMessage(s0, { messageId: "m1", text: "What hours are you open tomorrow?", confidence: 0.94 }, { now: "2026-12-14T10:01:00Z" });
    assert.equal(r1.action, "ALLOW_BOT_REPLY");
    assert.equal(r1.botReplyAllowed, true);
    assert.equal(r1.state.state, STATES.BOT_ACTIVE);
  });

  it("immediately escalates and mutes bot on Spanish emergency or regulated medical queries", () => {
    const s0 = createConversationState({ conversationId: "wa_demo_02", lang: "es", now: "2026-12-14T10:00:00Z" });
    const r1 = processInboundMessage(s0, { messageId: "m2", text: "Tengo un sangrado fuerte y dolor de pecho, que dosis tomo?" }, { now: "2026-12-14T10:01:00Z" });
    assert.equal(r1.action, "ESCALATE_AND_NOTIFY_STAFF");
    assert.equal(r1.escalationReason, REASONS.EMERGENCY_OR_URGENT_RISK);
    assert.equal(r1.priority, "urgent");
    assert.equal(r1.state.botMuted, true);
    assert.match(r1.outboundMessage, /emergencia/i);

    // Follow-up customer message while escalated MUST NOT re-trigger the bot
    const r2 = processInboundMessage(r1.state, { messageId: "m3", text: "Hola, siguen ahi?" }, { now: "2026-12-14T10:02:00Z" });
    assert.equal(r2.action, "FORWARD_TO_HUMAN_INBOX");
    assert.equal(r2.botReplyAllowed, false);
  });

  it("breaks consecutive low-confidence loops and prevents duplicate webhook processing", () => {
    let state = createConversationState({ conversationId: "wa_demo_03", lang: "en", now: "2026-12-14T10:00:00Z" });
    const r1 = processInboundMessage(state, { messageId: "dup1", text: "Unclear custom request", confidence: 0.42 }, { now: "2026-12-14T10:01:00Z" });
    assert.equal(r1.botReplyAllowed, true);
    assert.equal(r1.state.lowConfidenceStreak, 1);

    // Duplicate webhook replay
    const dup = processInboundMessage(r1.state, { messageId: "dup1", text: "Unclear custom request", confidence: 0.42 }, { now: "2026-12-14T10:01:05Z" });
    assert.equal(dup.action, "IGNORE_DUPLICATE");

    // Second low-confidence message triggers handoff
    const r2 = processInboundMessage(r1.state, { messageId: "dup2", text: "Still not sure what you mean", confidence: 0.35 }, { now: "2026-12-14T10:02:00Z" });
    assert.equal(r2.action, "ESCALATE_AND_NOTIFY_STAFF");
    assert.equal(r2.escalationReason, REASONS.LOW_CONFIDENCE_LOOP);
  });

  it("enforces human lock, cooldown window, and Meta 24-hour outbound template guard", () => {
    const s0 = createConversationState({ conversationId: "wa_demo_04", lang: "en", now: "2026-12-14T10:00:00Z" });
    const claimed = claimByHuman(s0, "staff_ana", "2026-12-14T10:05:00Z");
    assert.equal(claimed.state, STATES.HUMAN_OWNED);
    assert.equal(claimed.botMuted, true);

    const duringHuman = processInboundMessage(claimed, { messageId: "m10", text: "Thanks Ana!" }, { now: "2026-12-14T10:06:00Z" });
    assert.equal(duringHuman.botReplyAllowed, false);

    const resolved = resolveByHuman(duringHuman.state, "staff_ana", { cooldownMinutes: 30, now: "2026-12-14T10:10:00Z" });
    assert.equal(resolved.state, STATES.COOLDOWN);

    // Still inside 30-minute cooldown -> stays human-routed
    const inCooldown = processInboundMessage(resolved, { messageId: "m11", text: "One quick follow-up" }, { now: "2026-12-14T10:20:00Z" });
    assert.equal(inCooldown.botReplyAllowed, false);

    // After cooldown expires -> bot safely resumes
    const afterCooldown = processInboundMessage(resolved, { messageId: "m12", text: "Can I book next Tuesday?" }, { now: "2026-12-14T11:00:00Z" });
    assert.equal(afterCooldown.botReplyAllowed, true);
    assert.equal(afterCooldown.state.state, STATES.BOT_ACTIVE);

    // Meta 24-hour window check
    const within24 = checkOutboundDeliveryPolicy(afterCooldown.state, "2026-12-15T10:59:00Z");
    assert.equal(within24.freeformAllowed, true);
    const past24 = checkOutboundDeliveryPolicy(afterCooldown.state, "2026-12-15T11:05:00Z");
    assert.equal(past24.freeformAllowed, false);
    assert.equal(past24.approvedTemplateRequired, true);
  });
});
