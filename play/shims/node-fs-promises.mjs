import fs from "./node-fs.mjs";
export const { readFile, writeFile, appendFile, mkdir, rm, unlink, readdir, stat, lstat, rename, copyFile, access } = fs.promises;
export default fs.promises;
