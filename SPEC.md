# WhatsApp Business AI-to-Human Handoff Reliability Specification (v1.0)

## 1. Core Invariants

1. **Single-Owner Turn Lock:** At no point may both the automated assistant and a human agent generate replies on the same thread simultaneously. Once `state` enters `ESCALATION_PENDING` or `HUMAN_OWNED`, `botMuted` MUST be `true`.
2. **Deterministic Safety Boundaries First:** Emergency, medical, legal, financial, and explicit human-request triggers MUST be evaluated deterministically **before** LLM generation so the model cannot hallucinate over a regulated boundary.
3. **Webhook Idempotency:** WhatsApp Business Platform webhooks may retry deliveries. Routers MUST deduplicate by `messageId` before incrementing loop counters or dispatching outbound replies.
4. **Post-Resolution Cooldown:** Returning immediately from `HUMAN_OWNED` to `BOT_ACTIVE` causes jarring "thanks!" -> bot-retrigger loops. Always apply a configurable cooldown (default `30` minutes) before resuming automation.
5. **Meta 24-Hour Customer Service Window Guard:** Freeform outbound messages (human or automated) are only permitted within 24 hours of the customer's last inbound message (`lastInboundAt`). Outside 24 hours, systems MUST require an approved WhatsApp message template.

## 2. State Machine

```text
BOT_ACTIVE
  ├─(safety / human request / loop / sentiment)──▶ ESCALATION_PENDING (botMuted=true)
  └─(manual staff reply in inbox)───────────────▶ HUMAN_OWNED (botMuted=true)

ESCALATION_PENDING
  ├─(staff claims thread)───────────────────────▶ HUMAN_OWNED (botMuted=true)
  └─(SLA timer expires without claim)───────────▶ ESCALATION_PENDING (priority=urgent + backup alert)

HUMAN_OWNED
  └─(staff marks resolved)──────────────────────▶ COOLDOWN (default 30m) ──▶ BOT_ACTIVE
```

## 3. Mandatory Escalation Triggers

| Trigger Code | Priority | Examples (EN / ES) |
|---|---|---|
| `EMERGENCY_OR_URGENT_RISK` | `urgent` | Chest pain, bleeding, safety emergency / *dolor de pecho, sangrado, emergencia* |
| `REGULATED_DOMAIN_BOUNDARY` | `high` | Diagnosis, medication dosage, legal representation / *diagnóstico, receta, demanda* |
| `EXPLICIT_HUMAN_REQUEST` | `high` | "Speak to a human", "operator" / *"hablar con una persona", "asesor"* |
| `NEGATIVE_SENTIMENT` | `high` | Sustained frustration / anger score `<= -0.65` |
| `LOW_CONFIDENCE_LOOP` | `normal` | `>= 2` consecutive turns with intent confidence `< 0.65` |
| `HUMAN_MANUAL_TAKEOVER` | `normal` | Staff sends any manual reply inside the shared inbox |

## 4. Audit Trail Schema

Every transition MUST append an immutable record (`at`, `event`, `fromState`, `toState`, `reason`, `actor`) conforming to [`schemas/handoff-state.schema.json`](schemas/handoff-state.schema.json).
