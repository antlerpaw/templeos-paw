import { base64ToBytes, bytesToBase64, randomBytes, utf8Decode, utf8Encode, wipeBytes } from "./bytes.mjs";
import { openWithKey, sealWithKey } from "./chacha.mjs";
import { deriveMasterKey } from "./kdf.mjs";
import { normalizeTags, normalizeUrl } from "./vault.mjs";
export const CSV_COLUMNS = [
  "title",
  "username",
  "password",
  "url",
  "notes",
  "totpSecret",
  "tags",
  "folder",
  "favorite",
  "type",
];
export function csvEscape(value) {
  const text = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(text)) {
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return text;
}
export function entriesToCsv(entries, folders) {
  const folderNames = new Map();
  if (folders) {
    for (const folder of folders) {
      folderNames.set(folder.id, folder.name);
    }
  }
  const lines = [];
  lines.push(CSV_COLUMNS.join(","));
  for (const entry of entries) {
    const row = [
      entry.title,
      entry.username,
      entry.password,
      entry.url,
      entry.notes,
      entry.totpSecret,
      (entry.tags || []).join(";"),
      entry.folderId ? folderNames.get(entry.folderId) || "" : "",
      entry.favorite ? "1" : "0",
      entry.type || "login",
    ];
    lines.push(row.map(csvEscape).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const source = String(text);
  while (i < source.length) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        field += ch;
        i++;
      }
    } else if (ch === '"') {
      inQuotes = true;
      i++;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      i++;
    } else if (ch === "\r") {
      i++;
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else {
      field += ch;
      i++;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => cell.trim().length > 0));
}
const HEADER_ALIASES = {
  name: "title",
  title: "title",
  account: "title",
  username: "username",
  user: "username",
  login: "username",
  email: "username",
  password: "password",
  pass: "password",
  url: "url",
  website: "url",
  site: "url",
  notes: "notes",
  note: "notes",
  comment: "notes",
  totpsecret: "totpSecret",
  totp: "totpSecret",
  otp: "totpSecret",
  tags: "tags",
  tag: "tags",
  folder: "folder",
  group: "folder",
  favorite: "favorite",
  favourite: "favorite",
  type: "type",
};
export function csvToEntries(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) {
    return [];
  }
  const headers = rows[0].map((header) => {
    const key = header.trim().toLowerCase().replace(/[^a-z]/g, "");
    return HEADER_ALIASES[key] || key;
  });
  const entries = [];
  for (let r = 1; r < rows.length; r++) {
    const record = {};
    for (let c = 0; c < headers.length; c++) {
      record[headers[c]] = rows[r][c] !== undefined ? rows[r][c] : "";
    }
    if (!record.title && !record.username && !record.url) {
      continue;
    }
    entries.push({
      title: record.title || record.url || "untitled",
      username: record.username || "",
      password: record.password || "",
      url: normalizeUrl(record.url || ""),
      notes: record.notes || "",
      totpSecret: record.totpSecret || "",
      tags: normalizeTags((record.tags || "").split(";").join(",")),
      folderName: record.folder || "",
      favorite: record.favorite === "1" || String(record.favorite).toLowerCase() === "true",
      type: record.type || "login",
    });
  }
  return entries;
}
export function entriesToJson(entries, folders) {
  return JSON.stringify({ format: "templeos-paw-export", version: 1, exportedAt: new Date().toISOString(), folders: folders || [], entries }, null, 2);
}
export function jsonToEntries(text) {
  const parsed = typeof text === "string" ? JSON.parse(text) : text;
  const list = Array.isArray(parsed) ? parsed : parsed.entries;
  if (!Array.isArray(list)) {
    throw new Error("json export has no entries array");
  }
  return list.map((entry) => ({
    title: entry.title || entry.name || "untitled",
    username: entry.username || entry.user || "",
    password: entry.password || "",
    url: normalizeUrl(entry.url || entry.website || ""),
    notes: entry.notes || "",
    totpSecret: entry.totpSecret || entry.totp || "",
    tags: normalizeTags(entry.tags),
    folderName: entry.folderName || entry.folder || "",
    favorite: Boolean(entry.favorite),
    type: entry.type || "login",
    customFields: entry.customFields || [],
  }));
}
export function detectImportFormat(text) {
  const trimmed = String(text).trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && parsed.format === "templeos-paw-encrypted-export") {
        return "encrypted-json";
      }
      return "json";
    } catch (error) {
      return "unknown";
    }
  }
  if (trimmed.includes(",") && /\n/.test(trimmed)) {
    return "csv";
  }
  return "unknown";
}
export function exportEncrypted(entries, exportPassword, options) {
  const opts = options || {};
  if (!exportPassword || String(exportPassword).length < 8) {
    throw new Error("export password must be at least 8 characters");
  }
  const salt = opts.salt || randomBytes(16, opts.rng);
  const kdfParams = opts.kdfParams || { method: "scrypt-lite", N: 1024, r: 8, p: 1, keyLength: 32 };
  const key = deriveMasterKey(exportPassword, salt, kdfParams);
  const plain = utf8Encode(entriesToJson(entries, opts.folders));
  const sealed = sealWithKey(key, randomBytes(24, opts.rng), plain, utf8Encode("encrypted-export"));
  wipeBytes(key);
  return JSON.stringify({
    format: "templeos-paw-encrypted-export",
    version: 1,
    kdf: kdfParams,
    salt: bytesToBase64(salt),
    data: bytesToBase64(sealed),
  }, null, 2);
}
export function importEncrypted(text, exportPassword) {
  const parsed = typeof text === "string" ? JSON.parse(text) : text;
  if (!parsed || parsed.format !== "templeos-paw-encrypted-export") {
    throw new Error("not an encrypted export");
  }
  const salt = base64ToBytes(parsed.salt);
  const key = deriveMasterKey(exportPassword, salt, parsed.kdf);
  let plain = null;
  try {
    plain = openWithKey(key, base64ToBytes(parsed.data), utf8Encode("encrypted-export"));
  } catch (error) {
    wipeBytes(key);
    throw new Error("invalid export password or corrupted export");
  }
  wipeBytes(key);
  return jsonToEntries(utf8Decode(plain));
}
export function importIntoVault(vault, importedEntries, options) {
  const opts = options || {};
  const strategy = opts.strategy || "skip-duplicates";
  const existing = vault.listEntries({ includeDeleted: true });
  const folderByName = new Map();
  for (const folder of vault.listFolders()) {
    folderByName.set(folder.name.toLowerCase(), folder.id);
  }
  let added = 0;
  let skipped = 0;
  let updated = 0;
  for (const imported of importedEntries) {
    let folderId = null;
    if (imported.folderName) {
      const key = imported.folderName.toLowerCase();
      if (!folderByName.has(key)) {
        const folder = vault.addFolder(imported.folderName);
        folderByName.set(key, folder.id);
      }
      folderId = folderByName.get(key);
    }
    const duplicate = existing.find((entry) => entry.title.toLowerCase() === imported.title.toLowerCase() && entry.username === imported.username && entry.url === imported.url);
    if (duplicate && strategy === "skip-duplicates") {
      skipped++;
      continue;
    }
    if (duplicate && strategy === "update-duplicates") {
      vault.updateEntry(duplicate.id, { password: imported.password, notes: imported.notes, tags: imported.tags, folderId });
      updated++;
      continue;
    }
    const created = vault.addEntry({ ...imported, folderId });
    existing.push(created);
    added++;
  }
  vault.audit.append("import_completed", { added, skipped, updated, strategy });
  return { added, skipped, updated };
}
export function exportFromVault(vault, format, options) {
  const opts = options || {};
  const entries = vault.listEntries();
  const folders = vault.listFolders();
  vault.audit.append("export_created", { format, count: entries.length });
  if (format === "csv") {
    return entriesToCsv(entries, folders);
  }
  if (format === "json") {
    return entriesToJson(entries, folders);
  }
  if (format === "encrypted-json") {
    return exportEncrypted(entries, opts.exportPassword, { folders, rng: opts.rng, salt: opts.salt, kdfParams: opts.kdfParams });
  }
  throw new Error("unknown export format: " + format);
}
