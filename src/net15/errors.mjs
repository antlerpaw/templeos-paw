import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
export const STANZA_ERROR_TYPES = Object.freeze([
  "cancel",
  "continue",
  "modify",
  "auth",
  "wait",
]);

export const STANZA_ERRORS = Object.freeze({
  "bad-request": Object.freeze({
    condition: "bad-request",
    type: "modify",
    text: "The sender has sent XML that is malformed or that cannot be processed.",
  }),
  "conflict": Object.freeze({
    condition: "conflict",
    type: "cancel",
    text: "Access cannot be granted because an existing resource or session exists with the same name or address.",
  }),
  "feature-not-implemented": Object.freeze({
    condition: "feature-not-implemented",
    type: "cancel",
    text: "The feature requested is not implemented by the recipient or server.",
  }),
  "forbidden": Object.freeze({
    condition: "forbidden",
    type: "auth",
    text: "The requesting entity does not possess the required permissions to perform the action.",
  }),
  "gone": Object.freeze({
    condition: "gone",
    type: "modify",
    text: "The recipient or server can no longer be contacted at this address.",
  }),
  "internal-server-error": Object.freeze({
    condition: "internal-server-error",
    type: "cancel",
    text: "The server could not process the stanza because of a misconfiguration or an otherwise-undefined internal error.",
  }),
  "item-not-found": Object.freeze({
    condition: "item-not-found",
    type: "cancel",
    text: "The addressed JID or item requested cannot be found.",
  }),
  "jid-malformed": Object.freeze({
    condition: "jid-malformed",
    type: "modify",
    text: "The sending entity has provided or communicated an XMPP address that does not adhere to the appropriate syntax.",
  }),
  "not-acceptable": Object.freeze({
    condition: "not-acceptable",
    type: "modify",
    text: "The recipient or server understands the request but is refusing to process it because it does not meet criteria defined by the recipient or server.",
  }),
  "not-allowed": Object.freeze({
    condition: "not-allowed",
    type: "cancel",
    text: "The recipient or server does not allow any entity to perform the action.",
  }),
  "not-authorized": Object.freeze({
    condition: "not-authorized",
    type: "auth",
    text: "The sender must provide proper credentials before being allowed to perform the action.",
  }),
  "policy-violation": Object.freeze({
    condition: "policy-violation",
    type: "modify",
    text: "The entity has violated some local service policy.",
  }),
  "recipient-unavailable": Object.freeze({
    condition: "recipient-unavailable",
    type: "wait",
    text: "The intended recipient is temporarily unavailable.",
  }),
  "redirect": Object.freeze({
    condition: "redirect",
    type: "modify",
    text: "The recipient or server is redirecting requests for this information to another entity.",
  }),
  "registration-required": Object.freeze({
    condition: "registration-required",
    type: "auth",
    text: "The requesting entity is not authorized to access the requested service because registration is required.",
  }),
  "remote-server-not-found": Object.freeze({
    condition: "remote-server-not-found",
    type: "cancel",
    text: "A remote server or service specified as part of the address of the intended recipient does not exist.",
  }),
  "remote-server-timeout": Object.freeze({
    condition: "remote-server-timeout",
    type: "wait",
    text: "A remote server or service specified as part of the address of the intended recipient could not be contacted within a reasonable amount of time.",
  }),
  "resource-constraint": Object.freeze({
    condition: "resource-constraint",
    type: "wait",
    text: "The server or recipient lacks the system resources necessary to service the request.",
  }),
  "service-unavailable": Object.freeze({
    condition: "service-unavailable",
    type: "cancel",
    text: "The server or recipient does not currently provide the requested service.",
  }),
  "subscription-required": Object.freeze({
    condition: "subscription-required",
    type: "auth",
    text: "The requesting entity is not authorized to access the requested service because a subscription is required.",
  }),
  "undefined-condition": Object.freeze({
    condition: "undefined-condition",
    type: "cancel",
    text: "The error condition is not one of those defined by the other conditions in this list.",
  }),
  "unexpected-request": Object.freeze({
    condition: "unexpected-request",
    type: "wait",
    text: "The recipient or server understood the request but was not expecting it at this time.",
  }),
});

export class StanzaError extends Error {
  constructor(condition, options = {}) {
    const known = STANZA_ERRORS[condition];
    const type = options.type ?? (known ? known.type : "cancel");
    const text = options.text ?? (known ? known.text : condition);
    super(condition + " (" + type + "): " + text);
    this.name = "StanzaError";
    this.condition = condition;
    this.type = type;
    this.text = text;
    this.by = options.by ?? null;
    this.applicationCondition = options.applicationCondition ?? null;
  }
  toElement() {
    return buildErrorElement(this.condition, {
      type: this.type,
      text: this.text,
      by: this.by,
      applicationCondition: this.applicationCondition,
    });
  }
  static fromElement(errorElement) {
    if (!errorElement || errorElement.name !== "error") {
      return null;
    }
    let condition = "undefined-condition";
    let applicationCondition = null;
    for (const child of errorElement.children) {
      if (child.xmlns === NS.STANZAS || child.xmlns === null) {
        if (STANZA_ERRORS[child.name]) {
          condition = child.name;
        }
      } else if (applicationCondition === null) {
        applicationCondition = child.clone();
      }
    }
    const textElement = errorElement.child("text");
    return new StanzaError(condition, {
      type: errorElement.getAttr("type", "cancel"),
      text: textElement ? textElement.textContent() : undefined,
      by: errorElement.getAttr("by"),
      applicationCondition,
    });
  }
  get isRetryable() {
    return this.type === "wait";
  }
  get isAuth() {
    return this.type === "auth";
  }
}
export function buildErrorElement(condition, options = {}) {
  const known = STANZA_ERRORS[condition];
  const type = options.type ?? (known ? known.type : "cancel");
  const attrs = { type };
  if (options.by) {
    attrs.by = options.by;
  }
  if (options.code) {
    attrs.code = String(options.code);
  }
  const children = [el(condition, { xmlns: NS.STANZAS })];
  const text = options.text ?? (known ? known.text : null);
  if (text) {
    children.push(el("text", { xmlns: NS.STANZAS, "xml:lang": options.lang ?? "en" }, [], text));
  }
  if (options.applicationCondition) {
    children.push(options.applicationCondition);
  }
  return el("error", attrs, children);
}
export function errorTypeFor(condition) {
  const known = STANZA_ERRORS[condition];
  return known ? known.type : "cancel";
}
export function errorTextFor(condition) {
  const known = STANZA_ERRORS[condition];
  return known ? known.text : condition;
}
export function isKnownErrorCondition(condition) {
  return Object.hasOwn(STANZA_ERRORS, condition);
}
export function allErrorConditions() {
  return Object.keys(STANZA_ERRORS);
}
export function errorsOfType(type) {
  return Object.values(STANZA_ERRORS).filter((entry) => entry.type === type);
}
export function parseStanzaError(stanza) {
  if (!stanza) {
    return null;
  }
  const errorElement = stanza.name === "error" ? stanza : stanza.child("error");
  return StanzaError.fromElement(errorElement);
}

export function BadRequestError(options = {}) {
  return new StanzaError("bad-request", options);
}
export function isBadRequest(error) {
  return Boolean(error) && error.condition === "bad-request";
}
export function ConflictError(options = {}) {
  return new StanzaError("conflict", options);
}
export function isConflict(error) {
  return Boolean(error) && error.condition === "conflict";
}
export function FeatureNotImplementedError(options = {}) {
  return new StanzaError("feature-not-implemented", options);
}
export function isFeatureNotImplemented(error) {
  return Boolean(error) && error.condition === "feature-not-implemented";
}
export function ForbiddenError(options = {}) {
  return new StanzaError("forbidden", options);
}
export function isForbidden(error) {
  return Boolean(error) && error.condition === "forbidden";
}
export function GoneError(options = {}) {
  return new StanzaError("gone", options);
}
export function isGone(error) {
  return Boolean(error) && error.condition === "gone";
}
export function InternalServerErrorError(options = {}) {
  return new StanzaError("internal-server-error", options);
}
export function isInternalServerError(error) {
  return Boolean(error) && error.condition === "internal-server-error";
}
export function ItemNotFoundError(options = {}) {
  return new StanzaError("item-not-found", options);
}
export function isItemNotFound(error) {
  return Boolean(error) && error.condition === "item-not-found";
}
export function JidMalformedError(options = {}) {
  return new StanzaError("jid-malformed", options);
}
export function isJidMalformed(error) {
  return Boolean(error) && error.condition === "jid-malformed";
}
export function NotAcceptableError(options = {}) {
  return new StanzaError("not-acceptable", options);
}
export function isNotAcceptable(error) {
  return Boolean(error) && error.condition === "not-acceptable";
}
export function NotAllowedError(options = {}) {
  return new StanzaError("not-allowed", options);
}
export function isNotAllowed(error) {
  return Boolean(error) && error.condition === "not-allowed";
}
export function NotAuthorizedError(options = {}) {
  return new StanzaError("not-authorized", options);
}
export function isNotAuthorized(error) {
  return Boolean(error) && error.condition === "not-authorized";
}
export function PolicyViolationError(options = {}) {
  return new StanzaError("policy-violation", options);
}
export function isPolicyViolation(error) {
  return Boolean(error) && error.condition === "policy-violation";
}
export function RecipientUnavailableError(options = {}) {
  return new StanzaError("recipient-unavailable", options);
}
export function isRecipientUnavailable(error) {
  return Boolean(error) && error.condition === "recipient-unavailable";
}
export function RedirectError(options = {}) {
  return new StanzaError("redirect", options);
}
export function isRedirect(error) {
  return Boolean(error) && error.condition === "redirect";
}
export function RegistrationRequiredError(options = {}) {
  return new StanzaError("registration-required", options);
}
export function isRegistrationRequired(error) {
  return Boolean(error) && error.condition === "registration-required";
}
export function RemoteServerNotFoundError(options = {}) {
  return new StanzaError("remote-server-not-found", options);
}
export function isRemoteServerNotFound(error) {
  return Boolean(error) && error.condition === "remote-server-not-found";
}
export function RemoteServerTimeoutError(options = {}) {
  return new StanzaError("remote-server-timeout", options);
}
export function isRemoteServerTimeout(error) {
  return Boolean(error) && error.condition === "remote-server-timeout";
}
export function ResourceConstraintError(options = {}) {
  return new StanzaError("resource-constraint", options);
}
export function isResourceConstraint(error) {
  return Boolean(error) && error.condition === "resource-constraint";
}
export function ServiceUnavailableError(options = {}) {
  return new StanzaError("service-unavailable", options);
}
export function isServiceUnavailable(error) {
  return Boolean(error) && error.condition === "service-unavailable";
}
export function SubscriptionRequiredError(options = {}) {
  return new StanzaError("subscription-required", options);
}
export function isSubscriptionRequired(error) {
  return Boolean(error) && error.condition === "subscription-required";
}
export function UndefinedConditionError(options = {}) {
  return new StanzaError("undefined-condition", options);
}
export function isUndefinedCondition(error) {
  return Boolean(error) && error.condition === "undefined-condition";
}
export function UnexpectedRequestError(options = {}) {
  return new StanzaError("unexpected-request", options);
}
export function isUnexpectedRequest(error) {
  return Boolean(error) && error.condition === "unexpected-request";
}
