export const REPLY_CODES = Object.freeze({
  110: "Restart marker reply",
  120: "Service ready in nnn minutes",
  125: "Data connection already open; transfer starting",
  150: "File status okay; about to open data connection",
  200: "Command okay",
  202: "Command not implemented, superfluous at this site",
  211: "System status, or system help reply",
  212: "Directory status",
  213: "File status",
  214: "Help message",
  215: "NAME system type",
  220: "Service ready for new user",
  221: "Service closing control connection",
  225: "Data connection open; no transfer in progress",
  226: "Closing data connection; requested file action successful",
  227: "Entering Passive Mode",
  228: "Entering Long Passive Mode",
  229: "Entering Extended Passive Mode",
  230: "User logged in, proceed",
  231: "User logged out; service terminated",
  232: "User logged in, proceed",
  234: "AUTH command okay",
  235: "PBSZ/PROT ok",
  250: "Requested file action okay, completed",
  257: "PATHNAME created",
  331: "User name okay, need password",
  332: "Need account for login",
  350: "Requested file action pending further information",
  421: "Service not available, closing control connection",
  425: "Cannot open data connection",
  426: "Connection closed; transfer aborted",
  430: "Invalid username or password",
  434: "Requested host unavailable",
  450: "Requested file action not taken; file unavailable",
  451: "Requested action aborted: local error in processing",
  452: "Requested action not taken; insufficient storage space",
  453: "Requested action not taken; file name not allowed",
  500: "Syntax error, command unrecognized",
  501: "Syntax error in parameters or arguments",
  502: "Command not implemented",
  503: "Bad sequence of commands",
  504: "Command not implemented for that parameter",
  530: "Not logged in",
  532: "Need account for storing files",
  534: "AUTH TLS not available on this server",
  550: "Requested action not taken; file unavailable",
  551: "Requested action aborted: page type unknown",
  552: "Requested file action aborted; exceeded storage allocation",
  553: "Requested action not taken; file name not allowed",
});
export const COMMANDS = Object.freeze([
  "USER",
  "PASS",
  "ACCT",
  "CWD",
  "CDUP",
  "SMNT",
  "QUIT",
  "REIN",
  "PORT",
  "PASV",
  "TYPE",
  "STRU",
  "MODE",
  "RETR",
  "STOR",
  "STOU",
  "APPE",
  "ALLO",
  "REST",
  "RNFR",
  "RNTO",
  "ABOR",
  "DELE",
  "RMD",
  "MKD",
  "PWD",
  "LIST",
  "NLST",
  "SITE",
  "SYST",
  "STAT",
  "HELP",
  "NOOP",
  "FEAT",
  "OPTS",
  "EPSV",
  "EPRT",
  "SIZE",
  "MDTM",
  "MLSD",
  "MLST",
  "AUTH",
  "PBSZ",
  "PROT",
  "CCC",
  "CLNT",
  "HOST",
  "LANG",
  "UTF8",
  "MFMT",
  "MFCT",
  "MFF",
  "TVFS",
]);
export const FEATURES = Object.freeze([
  "UTF8",
  "MLST type*;size*;modify*;perm*;unique*;",
  "MLSD",
  "SIZE",
  "MDTM",
  "REST STREAM",
  "EPSV",
  "EPRT",
  "TVFS",
  "MFMT",
]);

export function replyText(code) {
  const text = REPLY_CODES[code];
  if (text === undefined) {
    return "Unknown reply";
  }
  return text;
}
export function replyClass(code) {
  const n = Number(code);
  if (!Number.isInteger(n)) {
    return "invalid";
  }
  if (n >= 100 && n < 200) {
    return "preliminary";
  }
  if (n >= 200 && n < 300) {
    return "success";
  }
  if (n >= 300 && n < 400) {
    return "intermediate";
  }
  if (n >= 400 && n < 500) {
    return "transient-error";
  }
  if (n >= 500 && n < 600) {
    return "permanent-error";
  }
  return "invalid";
}
export function isSuccessCode(code) {
  return replyClass(code) === "success";
}
export function isPreliminaryCode(code) {
  return replyClass(code) === "preliminary";
}
export function isIntermediateCode(code) {
  return replyClass(code) === "intermediate";
}
export function isErrorCode(code) {
  const cls = replyClass(code);
  return cls === "transient-error" || cls === "permanent-error";
}
export function isKnownCommand(name) {
  if (typeof name !== "string") {
    return false;
  }
  return COMMANDS.includes(name.toUpperCase());
}
export const DEFAULT_PORT = 21;
export const DEFAULT_DATA_PORT = 20;
export const CRLF = "\r\n";
export const MAX_COMMAND_LENGTH = 4096;
export const MAX_LINE_LENGTH = 8192;
export const DEFAULT_CHUNK_SIZE = 16384;
export const DEFAULT_TIMEOUT_MS = 10000;
export const ANONYMOUS_USER = "anonymous";

