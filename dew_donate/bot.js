	
const { Client, GatewayIntentBits, EmbedBuilder } = require('discord.js');
const mysql = require('mysql2/promise');
const config = require('./config.json');


const wait = ms => new Promise(res => setTimeout(res, ms));


const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers]
});
let db;


// Connect to MySQL and create table if it does not exist
async function connectDB() {
  db = await mysql.createPool({
    host: config.mysql.host,
    user: config.mysql.user,
    password: config.mysql.password,
    database: config.mysql.database,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
  });

  await ensureDatabaseSchema();
}

// Create the players table automatically if it does not already exist
async function ensureDatabaseSchema() {
  await db.query(`
    CREATE TABLE IF NOT EXISTS players (
      idx INT NOT NULL AUTO_INCREMENT,
      id VARCHAR(32) NOT NULL,
      rank INT NOT NULL DEFAULT 0,
      joined_at DATETIME NOT NULL,
      updated_at DATETIME NULL,
      PRIMARY KEY (idx),
      UNIQUE KEY unique_player_id (id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
}


async function syncRanks() {
  const guild = await client.guilds.fetch(config.guildId);
  await guild.members.fetch();
  const now = new Date();

  for (const [id, member] of guild.members.cache) {
    const roles = Object.keys(config.rankRoleMap)
      .filter(rid => member.roles.cache.has(rid));
    if (!roles.length) continue;

    const topRole = roles.reduce((a, b) =>
      config.rankRoleMap[a] > config.rankRoleMap[b] ? a : b
    );
    const rank = config.rankRoleMap[topRole];

    const [rows] = await db.query(
      'SELECT rank FROM players WHERE id = ?', [id]
    );

    if (rows.length === 0) {
      // New donor entry
      await db.query(
        'INSERT INTO players (id, rank, joined_at) VALUES (?, ?, ?)',
        [id, rank, now]
      );
	  if (rank > 0) {
		  await postEmbed(member, rank, topRole, '🎉 New Donator Tier Unlocked!');
		  await wait(500);
		  await sendDonationLink(config.channelId);
		  await wait(500);
	  }

    } else if (rows[0].rank < rank) {
      // Rank upgrade
      await db.query(
        'UPDATE players SET rank = ?, updated_at = ? WHERE id = ?',
        [rank, now, id]
      );
	   if (rank > 0) {
		  await postEmbed(member, rank, topRole, '⬆️ Donator Upgraded');
		  await wait(500);
		  await sendDonationLink(config.channelId);
		  await wait(500);
	   }
    }
		  else if (rows[0].rank > rank) {
      // Rank downgrade (to a non-zero tier)
      await db.query(
        'UPDATE players SET rank = ?, updated_at = ? WHERE id = ?',
        [rank, now, id]
      );
	  }
  }

  // Downgrade instead of delete
  const [dbRows] = await db.query('SELECT id FROM players');
  for (const { id } of dbRows) {
    const member = guild.members.cache.get(id);
    const stillHas = member && Object.keys(config.rankRoleMap)
      .some(rid => member.roles.cache.has(rid));
    if (!stillHas) {
      await db.query(
        'UPDATE players SET rank = 0, updated_at = ? WHERE id = ?',
        [now, id]
      );
    }
  }
}

// Send embed to log channel with color, bullet-pointed bold list, and thank you footer
async function postEmbed(member, rank, topRoleId, title) {
  const channel = await client.channels.fetch(config.channelId);

  // Get role names up to current rank, sorted high→low
  const roleNames = Object.entries(config.rankRoleMap)
    .filter(([, val]) => val <= rank)
    .sort(([,a],[,b]) => b - a)
    .map(([rid]) => {
      const role = member.guild.roles.cache.get(rid);
      return role ? role.name : `Unknown Role (${rid})`;
    });

  // Format with bullet points and bold
  const formattedRoles = roleNames
    .map(name => `• **${name}**`)
    .join('\n');

  // Determine embed color from top role
  const topRole = member.guild.roles.cache.get(topRoleId);
  const color = topRole ? topRole.color : 0x00AE86;

  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .addFields(
      { name: 'Player', value: `<@${member.id}>` },
      { name: 'Roles',  value: formattedRoles }
    )
    .setFooter({ text: '❤️❤️ Thank you for supporting the server! ❤️❤️' })
    .setTimestamp();

  await channel.send({
    embeds: [embed],
    allowedMentions: { users: [], roles: [] }
  });
}

// Send donation link embed, deleting any previous one
async function sendDonationLink(channelId) {
  const channel = await client.channels.fetch(channelId);
  // fetch recent messages and delete old donation embed
  const messages = await channel.messages.fetch({ limit: 50 });
  const old = messages.find(m =>
    m.author.id === client.user.id &&
    m.embeds.length > 0 &&
    m.embeds[0].title === 'Support the Server'
  );
  if (old) await old.delete();

  const embed = new EmbedBuilder()
    .setTitle('Support the Server')
    .setDescription(
      "[Click here to donate](" + config.donationUrl + ")\n\n" +
      "Every contribution helps keep the server running smoothly. You're amazing!\n" +
      "\n" +
      ""
    )
    .setColor(0xFFD700)
    .setTimestamp();
	
	
  await channel.send({
    embeds: [embed],
    allowedMentions: { users: [], roles: [] }
  });
}

// Self-invoking main
(async () => {
  try {
    await connectDB();
    await client.login(config.token);
    await syncRanks();
    await client.destroy();
    process.exit(0);
  } catch (err) {
    console.error('Sync failed:', err);
    process.exit(1);
  }
})();