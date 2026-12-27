import { modeToString, formatUnixDate, formatMdtm } from "./text.mjs";
import { formatMlsdLine, serializeReply, serializeCommand } from "./parser.mjs";
import { quotePathForReply } from "./paths.mjs";
export { serializeReply, serializeCommand };
export function formatListLine(entry, now = new Date()) {
  const mode = entry.mode ?? (entry.isDirectory ? 0o755 : 0o644);
  const permissions = modeToString(mode, entry.isDirectory);
  const links = entry.isDirectory ? 2 : 1;
  const owner = (entry.owner ?? "ftp").padEnd(8);
  const group = (entry.group ?? "ftp").padEnd(8);
  const size = String(entry.isDirectory ? 4096 : entry.size ?? 0).padStart(8);
  const date = formatUnixDate(entry.mtime ?? now, now);
  return `${permissions} ${links} ${owner} ${group} ${size} ${date} ${entry.name}`;
}
export function formatList(entries, now = new Date()) {
  const lines = entries.map((entry) => formatListLine(entry, now));
  return lines.length > 0 ? `${lines.join("\r\n")}\r\n` : "";
}
export function formatNlst(entries) {
  const names = entries.map((entry) => (typeof entry === "string" ? entry : entry.name));
  return names.length > 0 ? `${names.join("\r\n")}\r\n` : "";
}
export function formatMlsd(entries) {
  const lines = entries.map((entry) => formatMlsdLine(entry));
  return lines.length > 0 ? `${lines.join("\r\n")}\r\n` : "";
}
export function formatPwdReply(path) {
  return `${quotePathForReply(path)} is the current directory`;
}
export function formatMkdReply(path) {
  return `${quotePathForReply(path)} directory created`;
}
export function formatSizeReply(size) {
  return String(size);
}
export function formatMdtmReply(date) {
  return formatMdtm(date);
}
export function formatFeatReply(features) {
  const lines = ["Features:"];
  for (const feature of features) {
    if (typeof feature === "string") {
      lines.push(` ${feature}`);
    } else if (feature.value) {
      lines.push(` ${feature.name} ${feature.value}`);
    } else {
      lines.push(` ${feature.name}`);
    }
  }
  lines.push("End");
  return lines;
}
export function formatHelpReply(commands) {
  const lines = ["The following commands are recognized:"];
  const perLine = 8;
  for (let i = 0; i < commands.length; i += perLine) {
    lines.push(` ${commands.slice(i, i + perLine).join(" ")}`);
  }
  lines.push("Help OK");
  return lines;
}
export function formatStatReply(info) {
  const lines = [];
  lines.push(`FTP server status:`);
  lines.push(` Connected to ${info.remoteAddress ?? "127.0.0.1"}`);
  lines.push(` Logged in as ${info.user ?? "not logged in"}`);
  lines.push(` TYPE: ${info.type ?? "I"}, STRUcture: ${info.stru ?? "F"}, transfer MODE: ${info.mode ?? "S"}`);
  lines.push(` Current directory: ${info.cwd ?? "/"}`);
  if (info.dataMode) {
    lines.push(` Data connection: ${info.dataMode}`);
  }
  lines.push("End of status");
  return lines;
}
export function formatSystReply(system = "UNIX Type: L8") {
  return system;
}
export function formatTransferReply(bytes, path) {
  return `Transfer complete. ${bytes} bytes transferred for ${path}`;
}
export function formatOpeningReply(path, type) {
  const modeText = type === "A" ? "ASCII" : "BINARY";
  return `Opening ${modeText} mode data connection for ${path}`;
}
export function describeType(type, format = null) {
  if (type === "I") {
    return "Type set to I";
  }
  if (type === "A") {
    return `Type set to A${format && format !== "N" ? ` ${format}` : ""}`;
  }
  return `Type set to ${type}`;
}
export function commandHelpText(verb) {
  const help = {
    USER: "USER <username> - specify user",
    PASS: "PASS <password> - specify password",
    CWD: "CWD <directory> - change working directory",
    CDUP: "CDUP - change to parent directory",
    PWD: "PWD - print working directory",
    LIST: "LIST [path] - list directory contents",
    NLST: "NLST [path] - list names only",
    MLSD: "MLSD [path] - machine-readable listing",
    MLST: "MLST [path] - machine-readable file facts",
    RETR: "RETR <file> - retrieve file",
    STOR: "STOR <file> - store file",
    APPE: "APPE <file> - append to file",
    DELE: "DELE <file> - delete file",
    MKD: "MKD <directory> - make directory",
    RMD: "RMD <directory> - remove directory",
    RNFR: "RNFR <file> - rename from",
    RNTO: "RNTO <file> - rename to",
    PASV: "PASV - enter passive mode",
    EPSV: "EPSV - enter extended passive mode",
    PORT: "PORT h1,h2,h3,h4,p1,p2 - specify data port",
    EPRT: "EPRT |proto|host|port| - extended data port",
    TYPE: "TYPE I|A - set transfer type",
    MODE: "MODE S - set transfer mode",
    STRU: "STRU F - set file structure",
    REST: "REST <offset> - restart transfer at offset",
    SIZE: "SIZE <file> - file size",
    MDTM: "MDTM <file> - modification time",
    FEAT: "FEAT - list features",
    OPTS: "OPTS <option> - set options",
    AUTH: "AUTH <mechanism> - authentication mechanism",
    QUIT: "QUIT - close connection",
    NOOP: "NOOP - no operation",
    SYST: "SYST - system type",
    STAT: "STAT [path] - status",
    HELP: "HELP [command] - help",
    ABOR: "ABOR - abort transfer",
    REIN: "REIN - reinitialize session",
    SITE: "SITE <command> - site-specific command",
    CLNT: "CLNT <name> - client name",
    HOST: "HOST <name> - virtual host",
    LANG: "LANG <language> - language",
  };
  return help[String(verb).toUpperCase()] ?? null;
}
export function allCommandHelp() {
  const verbs = [
    "USER", "PASS", "CWD", "CDUP", "PWD", "LIST", "NLST", "MLSD", "MLST",
    "RETR", "STOR", "APPE", "DELE", "MKD", "RMD", "RNFR", "RNTO", "PASV",
    "EPSV", "PORT", "EPRT", "TYPE", "MODE", "STRU", "REST", "SIZE", "MDTM",
    "FEAT", "OPTS", "AUTH", "QUIT", "NOOP", "SYST", "STAT", "HELP", "ABOR",
    "REIN", "SITE", "CLNT", "HOST", "LANG",
  ];
  return verbs.map((verb) => commandHelpText(verb)).filter(Boolean);
}
