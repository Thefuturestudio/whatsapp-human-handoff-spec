export const STATES = Object.freeze({
  BOT_ACTIVE: "BOT_ACTIVE",
  ESCALATION_PENDING: "ESCALATION_PENDING",
  HUMAN_OWNED: "HUMAN_OWNED",
  RESOLVED: "RESOLVED",
  COOLDOWN: "COOLDOWN",
});

export const REASONS = Object.freeze({
  EXPLICIT_HUMAN_REQUEST: "EXPLICIT_HUMAN_REQUEST",
  REGULATED_DOMAIN_BOUNDARY: "REGULATED_DOMAIN_BOUNDARY",
  EMERGENCY_OR_URGENT_RISK: "EMERGENCY_OR_URGENT_RISK",
  LOW_CONFIDENCE_LOOP: "LOW_CONFIDENCE_LOOP",
  NEGATIVE_SENTIMENT: "NEGATIVE_SENTIMENT",
  HUMAN_MANUAL_TAKEOVER: "HUMAN_MANUAL_TAKEOVER",
  SLA_TIMEOUT: "SLA_TIMEOUT",
});

const META_SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;

const EMERGENCY_PATTERNS = [
  /\b(emergency|urgent|bleeding|chest pain|can'?t breathe|unconscious|suicid|911|ambulance)\b/i,
  /\b(emergencia|urgencia|urgente|sangrado|dolor de pecho|no puedo respirar|inconsciente|ambulancia)\b/i,
];

const REGULATED_PATTERNS = [
  /\b(diagnos(e|is)|prescrib(e|ed)|dosage|symptom|medication|legal advice|lawsuit|sue|court order|tax evasion)\b/i,
  /\b(diagnostico|receta|dosis|sintoma|medicamento|asesoria legal|demanda|juzgado|tribunal)\b/i,
];

const EXPLICIT_HUMAN_PATTERNS = [
  /\b(speak to a human|talk to a person|real person|human agent|representative|manager|operator)\b/i,
  /\b(hablar con (un )?(humano|persona|agente|asesor)|persona real|representante|encargado|operador)\b/i,
];

const HANDOFF_MESSAGES = Object.freeze({
  en: {
    EMERGENCY_OR_URGENT_RISK:
      "If this is a medical or safety emergency, please call local emergency services immediately. I am alerting a human team member right now and pausing automated replies.",
    REGULATED_DOMAIN_BOUNDARY:
      "That question requires a qualified specialist rather than automated assistance. I am transferring this conversation to our team now and pausing automated replies.",
    EXPLICIT_HUMAN_REQUEST:
      "Understood — I am connecting you with a team member now and pausing automated replies so they can help you directly.",
    LOW_CONFIDENCE_LOOP:
      "I want to make sure you get an accurate answer, so I am handing this thread to a team member now.",
    NEGATIVE_SENTIMENT:
      "I am sorry for the frustration. I am escalating this conversation to a team member right now.",
  },
  es: {
    EMERGENCY_OR_URGENT_RISK:
      "Si se trata de una emergencia medica o de seguridad, por favor comunicate de inmediato con los servicios de emergencia locales. Estoy alertando a un miembro del equipo humano ahora mismo y pausando las respuestas automaticas.",
    REGULATED_DOMAIN_BOUNDARY:
      "Esta consulta requiere atencion directa de un especialista calificado y no de un asistente automatico. Estoy transfiriendo esta conversacion a nuestro equipo ahora y pausando las respuestas automaticas.",
    EXPLICIT_HUMAN_REQUEST:
      "Entendido: te estoy conectando con un miembro de nuestro equipo ahora mismo y pausando las respuestas automaticas para que te atiendan directamente.",
    LOW_CONFIDENCE_LOOP:
      "Quiero asegurarme de que recibas una respuesta precisa, asi que estoy transfiriendo este hilo a un miembro de nuestro equipo.",
    NEGATIVE_SENTIMENT:
      "Lamento las molestias. Estoy escalando esta conversacion de inmediato con un miembro de nuestro equipo.",
  },
});

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function createConversationState({ conversationId, lang = "en", now = new Date().toISOString() }) {
  return {
    conversationId,
    state: STATES.BOT_ACTIVE,
    lang: lang === "es" ? "es" : "en",
    botMuted: false,
    assignedHumanId: null,
    escalationReason: null,
    priority: "normal",
    lowConfidenceStreak: 0,
    lastInboundAt: now,
    escalatedAt: null,
    cooldownUntil: null,
    updatedAt: now,
    processedMessageIds: [],
    auditLog: [],
  };
}

export function isWithinMeta24hWindow(lastInboundAt, now = new Date().toISOString()) {
  const delta = Date.parse(now) - Date.parse(lastInboundAt);
  return Number.isFinite(delta) && delta >= 0 && delta < META_SESSION_WINDOW_MS;
}

export function detectEscalationTrigger({ text = "", confidence = 1.0, sentimentScore = 0, lowConfidenceStreak = 0, maxLowConfidence = 2 }) {
  const normalized = normalizeText(text);
  if (EMERGENCY_PATTERNS.some((re) => re.test(normalized))) {
    return { reason: REASONS.EMERGENCY_OR_URGENT_RISK, priority: "urgent" };
  }
  if (REGULATED_PATTERNS.some((re) => re.test(normalized))) {
    return { reason: REASONS.REGULATED_DOMAIN_BOUNDARY, priority: "high" };
  }
  if (EXPLICIT_HUMAN_PATTERNS.some((re) => re.test(normalized))) {
    return { reason: REASONS.EXPLICIT_HUMAN_REQUEST, priority: "high" };
  }
  if (sentimentScore <= -0.65) {
    return { reason: REASONS.NEGATIVE_SENTIMENT, priority: "high" };
  }
  if (confidence < 0.65 && lowConfidenceStreak + 1 >= maxLowConfidence) {
    return { reason: REASONS.LOW_CONFIDENCE_LOOP, priority: "normal" };
  }
  return null;
}

export function processInboundMessage(currentState, message, options = {}) {
  const now = options.now || new Date().toISOString();
  const maxLowConfidence = Number.isInteger(options.maxLowConfidence) ? options.maxLowConfidence : 2;
  const next = structuredClone(currentState);

  if (message.messageId && next.processedMessageIds.includes(message.messageId)) {
    return { state: next, action: "IGNORE_DUPLICATE", botReplyAllowed: false, outboundMessage: null };
  }
  if (message.messageId) {
    next.processedMessageIds = [...next.processedMessageIds.slice(-99), message.messageId];
  }

  next.lastInboundAt = now;
  next.updatedAt = now;

  // Hard invariant: once a human owns or is pending takeover, the bot MUST remain silent.
  if (next.state === STATES.HUMAN_OWNED || next.state === STATES.ESCALATION_PENDING || next.botMuted) {
    next.auditLog.push({
      at: now,
      event: "INBOUND_WHILE_MUTED",
      fromState: next.state,
      toState: next.state,
      reason: next.escalationReason,
      actor: "customer",
    });
    return {
      state: next,
      action: "FORWARD_TO_HUMAN_INBOX",
      botReplyAllowed: false,
      outboundMessage: null,
    };
  }

  // Cooldown expiry check before re-enabling automation.
  if (next.state === STATES.COOLDOWN) {
    if (next.cooldownUntil && Date.parse(now) < Date.parse(next.cooldownUntil)) {
      return {
        state: next,
        action: "FORWARD_TO_HUMAN_INBOX",
        botReplyAllowed: false,
        outboundMessage: null,
      };
    }
    const prev = next.state;
    next.state = STATES.BOT_ACTIVE;
    next.cooldownUntil = null;
    next.auditLog.push({ at: now, event: "COOLDOWN_EXPIRED", fromState: prev, toState: STATES.BOT_ACTIVE, reason: null, actor: "system" });
  }

  if (next.state === STATES.RESOLVED) {
    const prev = next.state;
    next.state = STATES.BOT_ACTIVE;
    next.escalationReason = null;
    next.assignedHumanId = null;
    next.lowConfidenceStreak = 0;
    next.auditLog.push({ at: now, event: "NEW_SESSION_REOPENED", fromState: prev, toState: STATES.BOT_ACTIVE, reason: null, actor: "customer" });
  }

  const confidence = typeof message.confidence === "number" ? message.confidence : 1.0;
  const trigger = detectEscalationTrigger({
    text: message.text,
    confidence,
    sentimentScore: typeof message.sentimentScore === "number" ? message.sentimentScore : 0,
    lowConfidenceStreak: next.lowConfidenceStreak,
    maxLowConfidence,
  });

  if (trigger) {
    const prev = next.state;
    next.state = STATES.ESCALATION_PENDING;
    next.botMuted = true;
    next.escalationReason = trigger.reason;
    next.priority = trigger.priority;
    next.escalatedAt = now;
    next.lowConfidenceStreak = 0;
    next.auditLog.push({
      at: now,
      event: "ESCALATED_TO_HUMAN",
      fromState: prev,
      toState: STATES.ESCALATION_PENDING,
      reason: trigger.reason,
      actor: "router",
    });
    const langKey = next.lang === "es" ? "es" : "en";
    return {
      state: next,
      action: "ESCALATE_AND_NOTIFY_STAFF",
      botReplyAllowed: false,
      priority: trigger.priority,
      escalationReason: trigger.reason,
      outboundMessage: HANDOFF_MESSAGES[langKey][trigger.reason],
    };
  }

  next.lowConfidenceStreak = confidence < 0.65 ? next.lowConfidenceStreak + 1 : 0;
  return {
    state: next,
    action: "ALLOW_BOT_REPLY",
    botReplyAllowed: true,
    outboundMessage: null,
  };
}

export function claimByHuman(currentState, humanId, now = new Date().toISOString()) {
  const next = structuredClone(currentState);
  const prev = next.state;
  next.state = STATES.HUMAN_OWNED;
  next.botMuted = true;
  next.assignedHumanId = humanId;
  next.updatedAt = now;
  if (!next.escalationReason) next.escalationReason = REASONS.HUMAN_MANUAL_TAKEOVER;
  next.auditLog.push({
    at: now,
    event: "HUMAN_CLAIMED",
    fromState: prev,
    toState: STATES.HUMAN_OWNED,
    reason: next.escalationReason,
    actor: humanId,
  });
  return next;
}

export function resolveByHuman(currentState, humanId, { cooldownMinutes = 30, now = new Date().toISOString() } = {}) {
  const next = structuredClone(currentState);
  const prev = next.state;
  const useCooldown = cooldownMinutes > 0;
  next.state = useCooldown ? STATES.COOLDOWN : STATES.RESOLVED;
  next.botMuted = false;
  next.assignedHumanId = null;
  next.priority = "normal";
  next.cooldownUntil = useCooldown ? new Date(Date.parse(now) + cooldownMinutes * 60 * 1000).toISOString() : null;
  next.updatedAt = now;
  next.auditLog.push({
    at: now,
    event: "HUMAN_RESOLVED",
    fromState: prev,
    toState: next.state,
    reason: null,
    actor: humanId,
  });
  return next;
}

export function checkOutboundDeliveryPolicy(currentState, now = new Date().toISOString()) {
  const withinWindow = isWithinMeta24hWindow(currentState.lastInboundAt, now);
  return {
    freeformAllowed: withinWindow,
    approvedTemplateRequired: !withinWindow,
    hoursSinceLastInbound: Number(((Date.parse(now) - Date.parse(currentState.lastInboundAt)) / 3600000).toFixed(2)),
  };
}
