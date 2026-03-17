// sync.js
import fs from 'fs/promises';
import path from 'path';
import mysql from 'mysql2/promise';
import axios from 'axios';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname  = path.dirname(__filename);

const CONFIG_PATH = path.join(__dirname, 'config.json');
const cfgRaw      = await fs.readFile(CONFIG_PATH, 'utf8');
const cfg         = JSON.parse(cfgRaw);

const SOURCES  = cfg.sources;           
const DB_CONFIG = cfg.mysql;            


async function fetchUsername(uuid) {
  const stripped = uuid.replace(/-/g, '');
  const url = `https://sessionserver.mojang.com/session/minecraft/profile/${stripped}`;
  const resp = await axios.get(url);
  return resp.data.name;
}

async function main() {
  const conn = await mysql.createConnection(DB_CONFIG);


	await conn.execute(`
	CREATE TABLE IF NOT EXISTS player_links (
	  id INT AUTO_INCREMENT PRIMARY KEY,
	  discord_id VARCHAR(32) NOT NULL,
	  mc_uuid VARCHAR(36) NOT NULL,
	  mc_username VARCHAR(32) NOT NULL,
	  UNIQUE KEY unique_link (discord_id, mc_uuid)
	)
	`);


  const seen = new Set();

  for (const sourcePath of SOURCES) {
    console.log(`\n=== Processing source: ${sourcePath} ===`);
    let list;
    try {
      const raw = await fs.readFile(sourcePath, 'utf8');
      list = JSON.parse(raw);
      if (!Array.isArray(list)) {
        console.warn(`Skipping ${sourcePath}: JSON is not an array`);
        continue;
      }
    } catch (err) {
      console.error(`Failed to read/parse ${sourcePath}:`, err.message);
      continue;
    }

    for (const entry of list) {
      const discordID = entry.discordID;
      const mcUUID    = entry.mcPlayerUUID;

      if (!discordID || !mcUUID) {
        continue; 
      }

      const key = `${discordID}:${mcUUID}`;
      if (seen.has(key)) {
        
        continue;
      }
      seen.add(key);

      
      const [rows] = await conn.execute(
        'SELECT id FROM player_links WHERE discord_id = ? AND mc_uuid = ?',
        [discordID, mcUUID]
      );
      if (rows.length) {
        console.log(`↩ skip (exists): ${discordID} / ${mcUUID}`);
        continue;
      }

      
      try {
        const mcUsername = await fetchUsername(mcUUID);
        await conn.execute(
          'INSERT INTO player_links (discord_id, mc_uuid, mc_username) VALUES (?, ?, ?)',
          [discordID, mcUUID, mcUsername]
        );
        console.log(`✅ inserted: ${discordID} / ${mcUUID} → ${mcUsername}`);
      } catch (err) {
        console.error(`❌ failed for ${discordID} / ${mcUUID}:`, err.message);
      }
    }
  }

  await conn.end();
  console.log('\nAll sources processed.');
}

main().catch(err => {
  console.error('Fatal:', err);
  process.exit(1);
});
