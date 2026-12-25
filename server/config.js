// Server-side configuration. Read once at startup; editing the file requires a restart.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_CONFIG_FILE = path.join(HERE, 'config.json');

export function configFile() {
  return process.env.PANEL_CONFIG_FILE ? path.resolve(process.env.PANEL_CONFIG_FILE) : DEFAULT_CONFIG_FILE;
}

// security.require2fa defaults to false when the file/key is missing or invalid.
export function loadConfig(file = configFile()) {
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`[config] 无法读取 ${file}：${e.message}；使用默认配置（2FA 关闭）`);
  }
  return {
    file,
    security: { require2fa: raw?.security?.require2fa === true },
  };
}
