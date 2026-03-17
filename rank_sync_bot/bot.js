// bot.js
import mysql from "mysql2/promise";
import fs from "fs/promises";
import path from "path";
import { Rcon } from "rcon-client";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const cfgPath = path.join(__dirname, "bot-config.json");
  const cfg = JSON.parse(await fs.readFile(cfgPath, "utf-8"));

  const { mysql: dbCfg, instances, commandDelayMs, rankNames } = cfg;

  // --- MYSQL SAME AS BEFORE ---
  const db = await mysql.createConnection(dbCfg);

  const [rows] = await db.execute(`
    SELECT
      p.id           AS discord_id,
      p.rank         AS rank_level,
      l.mc_username  AS mc_username
    FROM dew_donate.players               AS p
    JOIN dew_linked_accounts.player_links AS l
      ON p.id = l.discord_id
  `);

  await db.end();

  const allRanks = Object.keys(rankNames);

  for (const inst of instances) {
    console.log(`\n🔌 [${inst.name}] RCON ${inst.host}:${inst.rconPort}`);

    let rcon;

    try {
      rcon = await Rcon.connect({
        host: inst.host,
        port: inst.rconPort,
        password: inst.rconPassword,
      });
    } catch (err) {
      console.error(`RCON failed:`, err.message);
      continue;
    }

    for (const { mc_username, rank_level } of rows) {

      const cmds = [];

      const rankStr = String(rank_level);

      if (rankNames[rankStr]) {

        // remove all ranks first
        for (const r of allRanks) {
          cmds.push(
            `ftbranks remove ${mc_username} ${rankNames[r]}`
          );
        }

        // add correct rank
        cmds.push(
          `ftbranks add ${mc_username} ${rankNames[rankStr]}`
        );

      } else {

        // remove all ranks
        for (const r of allRanks) {
          cmds.push(
            `ftbranks remove ${mc_username} ${rankNames[r]}`
          );
        }

        // add rank 0 if exists
        if (rankNames["0"]) {
          cmds.push(
            `ftbranks add ${mc_username} ${rankNames["0"]}`
          );
        }
      }

      for (const cmd of cmds) {

        try {
          const res = await rcon.send(cmd);
          console.log(`→ ${cmd}`);
          if (res) console.log(res);
        } catch (err) {
          console.log(`ERR ${cmd}`);
        }

        await sleep(commandDelayMs);
      }
    }

    await rcon.end();
  }

  console.log("Done");
}

main();