var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// server.ts
var import_express = __toESM(require("express"), 1);
var import_path = __toESM(require("path"), 1);
var import_fs = __toESM(require("fs"), 1);
var import_vite = require("vite");
var import_genai = require("@google/genai");
process.on("unhandledRejection", (reason, promise) => {
  console.error("[CRITICAL-WARN] Unhandled Rejection at promise:", promise, "reason:", reason);
});
process.on("uncaughtException", (error) => {
  console.error("[CRITICAL-WARN] Uncaught Exception thrown:", error);
});
var aiInstance = null;
function getGeminiClient() {
  if (!aiInstance) {
    const key = process.env.GEMINI_API_KEY;
    if (key && key !== "MY_GEMINI_API_KEY" && key.trim() !== "") {
      aiInstance = new import_genai.GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build"
          }
        }
      });
    }
  }
  return aiInstance;
}
var activeDiscordClient = null;
var activeDiscordBotConfig = null;
var activeDiscordBotStatus = "offline";
var activeDiscordBotError = null;
var activeDiscordBotLogs = [];
function addLiveBotLog(message, level = "INFO") {
  const time = (/* @__PURE__ */ new Date()).toLocaleTimeString();
  const logLine = `[${time}] ${level === "INFO" ? "" : `[${level}] `}${message}`;
  activeDiscordBotLogs.push(logLine);
  if (activeDiscordBotLogs.length > 150) {
    activeDiscordBotLogs.shift();
  }
  console.log(`[DiscordBot] ${logLine}`);
}
async function stopDiscordBot() {
  if (activeDiscordClient) {
    try {
      activeDiscordClient.destroy();
      addLiveBotLog("Offline sequence engaged. Discord client destroyed successfully.", "INFO");
    } catch (err) {
      console.error("Destroy Discord Bot Client Error:", err);
    }
    activeDiscordClient = null;
  }
  activeDiscordBotStatus = "offline";
}
async function startDiscordBot(token, clientId, botPayload) {
  const {
    config,
    commands,
    welcome,
    ticket,
    staffApp,
    security,
    rulesBot,
    leaveConfig,
    suggestion,
    report,
    warning,
    autoResponse,
    giveaway,
    levelConfig,
    reactionRoles,
    voiceStats
  } = botPayload;
  const parseColor = (colorValue, defaultVal = 3447003) => {
    if (!colorValue) return defaultVal;
    if (typeof colorValue === "number") return colorValue;
    const cleaned = colorValue.toString().replace(/[^0-9a-fA-F]/g, "");
    if (!cleaned) return defaultVal;
    const parsed = parseInt(cleaned, 16);
    return isNaN(parsed) ? defaultVal : parsed;
  };
  await stopDiscordBot();
  activeDiscordBotStatus = "logging_in";
  activeDiscordBotError = null;
  addLiveBotLog(`Start request initiated for Bot Profile: ${config?.name || "SystemAI"}.`, "INFO");
  try {
    const {
      Client,
      GatewayIntentBits,
      PermissionFlagsBits,
      EmbedBuilder,
      ActionRowBuilder,
      ButtonBuilder,
      ButtonStyle,
      ModalBuilder,
      TextInputBuilder,
      TextInputStyle,
      StringSelectMenuBuilder,
      StringSelectMenuOptionBuilder,
      AttachmentBuilder,
      Partials
    } = await import("discord.js");
    const { REST } = await import("@discordjs/rest");
    const { Routes } = await import("discord-api-types/v10");
    addLiveBotLog("Compiling and packaging slash command manifests for Discord Gateway API...", "SETUP");
    const deployList = [];
    for (const cmd of commands || []) {
      if (cmd.type === "slash") {
        const cleanName = cmd.trigger.replace("/", "").toLowerCase().trim();
        deployList.push({
          name: cleanName,
          description: cmd.description || "Custom interactive command"
        });
      }
    }
    if (ticket && ticket.enabled) {
      deployList.push({ name: "setup-tickets", description: "Spawns the Support Ticket embedded board inside a channel." });
    }
    if (staffApp && staffApp.enabled) {
      deployList.push({ name: "setup-staff", description: "Spawns the Staff recruitment submission board." });
    }
    if (security && security.enabled && security.verificationEnabled) {
      deployList.push({ name: "setup-verify", description: "Spawns the Security Captcha profile verification card." });
    }
    if (rulesBot && rulesBot.enabled) {
      deployList.push({ name: "setup-rules", description: "Spawns the server categorized laws embedded list." });
    }
    if (leaveConfig && leaveConfig.enabled) {
      deployList.push({ name: "setup-hr", description: "Spawns the HR Leave request dashboard button." });
    }
    if (suggestion && suggestion.enabled) {
      deployList.push({ name: "setup-suggestions", description: "Spawns the Suggestions interactive board with submit button." });
    }
    const rest = new REST({ version: "10" }).setToken(token);
    addLiveBotLog(`Pushing ${deployList.length} slash commands registering to Discord API...`, "SETUP");
    await rest.put(
      Routes.applicationCommands(clientId),
      { body: deployList }
    );
    addLiveBotLog("Slash commands registered successfully with Discord global API scope!", "SETUP");
    const client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildPresences
      ],
      partials: [Partials.Channel]
    });
    client.on("error", (error) => {
      addLiveBotLog(`Discord connection or API request error: ${error.message || error}`, "ERROR");
      console.error("Discord client error:", error);
    });
    const messageTimestamps = /* @__PURE__ */ new Map();
    client.once("ready", () => {
      activeDiscordBotStatus = "online";
      activeDiscordBotConfig = {
        tag: client.user?.tag || "Bot#0000",
        avatar: client.user?.displayAvatarURL({ forceStatic: true }),
        guildsCount: client.guilds.cache.size,
        latency: client.ws.ping
      };
      addLiveBotLog(`Connected securely! Logged in as: ${client.user?.tag}`, "READY");
      const activityMap = { "PLAYING": 0, "STREAMING": 1, "LISTENING": 2, "WATCHING": 3 };
      client.user?.setPresence({
        activities: [{
          name: config?.activityName || "with developers!",
          type: activityMap[config?.activityType || "PLAYING"] || 0
        }],
        status: config?.status || "online"
      });
    });
    client.on("guildMemberAdd", async (member) => {
      if (!welcome || !welcome.enabled) return;
      try {
        const welcomeChanId = welcome.channelId;
        const channel = member.guild.channels.cache.get(welcomeChanId);
        if (channel) {
          const uP = (text) => {
            if (!text) return "";
            return text.replace(/{user}/g, member.toString()).replace(/{username}/g, member.user.username).replace(/{memberCount}/g, member.guild.memberCount.toString());
          };
          const pTitle = uP(welcome.welcomeTitle || "Welcome {username}");
          const pMsg = uP(welcome.welcomeMessage || "Welcome {user} to our community!");
          const welcomeEmbed = new EmbedBuilder().setTitle(pTitle).setDescription(pMsg).setColor(parseColor(welcome.embedColor, 5793266)).setThumbnail(member.user.displayAvatarURL({ forceStatic: true })).setFooter({ text: `Member #${member.guild.memberCount} \u2022 ${welcome.botName || "Welcome System"}` }).setTimestamp();
          if (welcome.bannerUrl) {
            welcomeEmbed.setImage(welcome.bannerUrl);
          }
          await channel.send({ content: member.toString(), embeds: [welcomeEmbed] });
          addLiveBotLog(`Welcomer card broadcasted for new user: ${member.user.tag}`, "EVENT");
        }
        if (welcome.dmGreeting && welcome.dmMessage) {
          const dmText = welcome.dmMessage.replace(/{user}/g, member.toString()).replace(/{username}/g, member.user.username).replace(/{memberCount}/g, member.guild.memberCount.toString());
          await member.send({ content: dmText }).catch(() => {
          });
        }
      } catch (err) {
        addLiveBotLog(`Welcomer system logical fault: ${err.message}`, "ERROR");
      }
    });
    const renderPlaceholders = (text, interactionOrMessage, isInteraction = false) => {
      if (!text) return "";
      const user = isInteraction ? interactionOrMessage.user : interactionOrMessage.author;
      const channel = interactionOrMessage.channel;
      const guild = interactionOrMessage.guild;
      return text.replace(/{user}/g, user.toString()).replace(/{username}/g, user.username).replace(/{channel}/g, channel ? channel.name : "dm").replace(/{memberCount}/g, guild ? guild.memberCount.toString() : "1").replace(/{time}/g, (/* @__PURE__ */ new Date()).toUTCString());
    };
    const makeEmbedFromCommand = (cmd, interactionOrMsg, isInteraction = false) => {
      const p = (txt) => renderPlaceholders(txt, interactionOrMsg, isInteraction);
      const customEmbed = new EmbedBuilder().setTitle(p(cmd.embedTitle || "")).setDescription(p(cmd.embedDescription || "")).setColor(parseColor(cmd.embedColor, 5793266)).setTimestamp();
      if (cmd.embedThumbnail) customEmbed.setThumbnail(cmd.embedThumbnail);
      if (cmd.embedImage) customEmbed.setImage(cmd.embedImage);
      if (cmd.embedFooter) customEmbed.setFooter({ text: p(cmd.embedFooter) });
      if (cmd.embedFields && cmd.embedFields.length > 0) {
        customEmbed.addFields(cmd.embedFields.map((f) => ({
          name: p(f.name),
          value: p(f.value),
          inline: !f.inline ? false : f.inline
        })));
      }
      return customEmbed;
    };
    client.on("messageCreate", async (message) => {
      if (message.author.bot || !message.guild) return;
      const content = message.content.trim();
      const prefix = config?.prefix || "!";
      if (suggestion && suggestion.enabled) {
        const rawInput = (suggestion.channelId || "").toString().trim();
        const matchDigits = rawInput.match(/\d+/);
        const cleanSugId = matchDigits ? matchDigits[0] : rawInput.toLowerCase();
        const isSuggestionsChannel = cleanSugId && (message.channel.id === cleanSugId || message.channel.name.toLowerCase() === cleanSugId || message.channel.name.toLowerCase().includes(cleanSugId) || cleanSugId.includes(message.channel.name.toLowerCase()));
        if (isSuggestionsChannel && content.length > 0) {
          try {
            await message.delete().catch(() => {
            });
            const suggestEmbed = new EmbedBuilder().setTitle("\u{1F4A1} \u0627\u0642\u062A\u0631\u0627\u062D \u062C\u062F\u064A\u062F | New Suggestion").setDescription(content).setColor(parseColor(suggestion.embedColor, 15859727)).setTimestamp();
            if (suggestion.anonymous) {
              suggestEmbed.setAuthor({ name: "\u0639\u0636\u0648 \u0645\u0633\u0627\u0647\u0645 | Anonymous Member" });
            } else {
              suggestEmbed.setAuthor({
                name: message.author.tag,
                iconURL: message.author.displayAvatarURL()
              });
            }
            suggestEmbed.setFooter({ text: suggestion.botName || "Suggestions Bot" });
            if (suggestion.bannerUrl) {
              const cleanedBanner = suggestion.bannerUrl.trim();
              if (cleanedBanner.startsWith("http://") || cleanedBanner.startsWith("https://")) {
                suggestEmbed.setImage(cleanedBanner);
              }
            }
            const sentMsg = await message.channel.send({ embeds: [suggestEmbed] });
            addLiveBotLog(`Generated fresh suggestion embed from ${suggestion.anonymous ? "Anonymous" : message.author.tag} in target channel.`, "EVENT");
            if (suggestion.autoReact) {
              await sentMsg.react("\u{1F44D}").catch(() => {
              });
              await sentMsg.react("\u{1F44E}").catch(() => {
              });
            }
            return;
          } catch (err) {
            console.error("Error creating suggestion inside live bot:", err);
            addLiveBotLog(`Error post suggestion: ${err.message}`, "ERROR");
          }
        }
      }
      if (security && security.enabled) {
        if (security.spamProtectionEnabled) {
          const now = Date.now();
          const userLogs = messageTimestamps.get(message.author.id) || [];
          const recentLogs = userLogs.filter((ts) => now - ts < 6e4);
          recentLogs.push(now);
          messageTimestamps.set(message.author.id, recentLogs);
          const maxLimit = security.maxMessagesPerMinute || 6;
          if (recentLogs.length > maxLimit) {
            await message.delete().catch(() => {
            });
            message.channel.send(`\u26A0\uFE0F ${message.author} \u064A\u0631\u062C\u0649 \u0627\u0644\u062A\u0648\u0642\u0641 \u0639\u0646 \u0627\u0644\u0633\u0628\u0627\u0645 \u0648\u062A\u0643\u0631\u0627\u0631 \u0627\u0644\u0631\u0633\u0627\u0626\u0644! (Anti-Spam active)`).then((m) => setTimeout(() => m.delete().catch(() => {
            }), 5e3));
            addLiveBotLog(`Deleted spam message and protected channels from user: ${message.author.tag}`, "AUTOMOD");
            if (security.logsChannelId) {
              const logChan = message.guild.channels.cache.get(security.logsChannelId);
              if (logChan) {
                logChan.send({
                  embeds: [
                    new EmbedBuilder().setTitle("\u{1F6A8} \u062A\u062D\u0630\u064A\u0631 \u0646\u0638\u0627\u0645 \u0627\u0644\u0633\u064A\u0643\u064A\u0648\u0631\u062A\u064A: \u0633\u0628\u0627\u0645 \u0645\u0641\u0631\u0637").setDescription(`\u0627\u0644\u0639\u0636\u0648 ${message.author} (${message.author.tag}) \u062A\u062C\u0627\u0648\u0632 \u062D\u062F \u0627\u0644\u0625\u0631\u0633\u0627\u0644 \u0645\u0639 \u062A\u0635\u0641\u064A\u0629 \u0631\u0633\u0627\u0644\u062A\u0647 \u0627\u0644\u0645\u0632\u0639\u062C\u0629.`).setColor(15158332).setTimestamp()
                  ]
                }).catch(() => {
                });
              }
            }
            return;
          }
        }
        if (security.wordFilterEnabled && security.badWordsList && security.badWordsList.length > 0) {
          const containsBadWord = security.badWordsList.some((badWord) => {
            const regex = new RegExp(`\\b${badWord}\\b`, "i");
            return regex.test(content) || content.toLowerCase().includes(badWord.toLowerCase());
          });
          if (containsBadWord) {
            await message.delete().catch(() => {
            });
            message.channel.send(`\u26A0\uFE0F ${message.author} \u064A\u064F\u0645\u0646\u0639 \u0627\u0633\u062A\u062E\u062F\u0627\u0645 \u0627\u0644\u0643\u0644\u0645\u0627\u062A \u0627\u0644\u0646\u0627\u0628\u064A\u0629 \u0648\u0627\u0644\u0634\u062A\u0627\u0626\u0645 \u062F\u0627\u062E\u0644 \u0647\u0630\u0627 \u0627\u0644\u0633\u064A\u0631\u0641\u0631!`).then((m) => setTimeout(() => m.delete().catch(() => {
            }), 5e3));
            addLiveBotLog(`Filtered forbidden swear words from chatter: ${message.author.tag}`, "AUTOMOD");
            if (security.logsChannelId) {
              const logChan = message.guild.channels.cache.get(security.logsChannelId);
              if (logChan) {
                logChan.send({
                  embeds: [
                    new EmbedBuilder().setTitle("\u{1F6A8} \u062A\u0635\u0641\u064A\u0629 \u062C\u0645\u0644 \u0628\u0630\u064A\u0626\u0629").setDescription(`\u062D\u0630\u0641 \u0631\u0633\u0627\u0644\u0629 \u062A\u062D\u062A\u0648\u064A \u0639\u0644\u0649 \u0639\u0628\u0627\u0631\u0627\u062A \u0645\u0645\u0646\u0648\u0639\u0629 \u0645\u0646 \u0627\u0644\u0639\u0636\u0648 ${message.author} (${message.author.tag})`).addFields({ name: "\u0645\u062D\u062A\u0648\u0649 \u0627\u0644\u0631\u0633\u0627\u0644\u0629 \u0627\u0644\u0623\u0635\u0644\u064A", value: content }).setColor(15158332).setTimestamp()
                  ]
                }).catch(() => {
                });
              }
            }
            return;
          }
        }
        if (security.linkFilterEnabled) {
          const linkRegex = /(https?:\/\/[^\s]+|discord\.gg\/[^\s]+)/i;
          const isAdmin = message.member?.permissions.has(PermissionFlagsBits.Administrator);
          if (linkRegex.test(content) && !isAdmin) {
            await message.delete().catch(() => {
            });
            message.channel.send(`\u26A0\uFE0F ${message.author} \u064A\u064F\u0645\u0646\u0639 \u0646\u0634\u0631 \u0627\u0644\u0631\u0648\u0627\u0628\u0637 \u0627\u0644\u062E\u0627\u0631\u062C\u064A\u0629 \u0623\u0648 \u0627\u0644\u062F\u0639\u0648\u0627\u062A \u0627\u0644\u0625\u0639\u0644\u0627\u0646\u064A\u0629 \u0647\u0646\u0627!`).then((m) => setTimeout(() => m.delete().catch(() => {
            }), 5e3));
            addLiveBotLog(`Deleted external link advertising invite from: ${message.author.tag}`, "AUTOMOD");
            if (security.logsChannelId) {
              const logChan = message.guild.channels.cache.get(security.logsChannelId);
              if (logChan) {
                logChan.send({
                  embeds: [
                    new EmbedBuilder().setTitle("\u{1F6A8} \u062D\u0645\u0627\u064A\u0629 \u0627\u0644\u0631\u0648\u0627\u0628\u0637 \u0648\u0627\u0644\u062F\u0639\u0627\u064A\u0627\u062A").setDescription(`\u062A\u0645 \u062D\u0630\u0641 \u0631\u0627\u0628\u0637 \u063A\u064A\u0631 \u0645\u0635\u0631\u062D \u0628\u0647 \u0645\u0646 \u0627\u0644\u0639\u0636\u0648 ${message.author} (${message.author.tag}).`).addFields({ name: "\u0631\u0627\u0628\u0637 \u0627\u0644\u0645\u062E\u0627\u0644\u0641\u0629 \u0627\u0644\u0645\u0643\u062A\u0648\u0628", value: content }).setColor(15158332).setTimestamp()
                  ]
                }).catch(() => {
                });
              }
            }
            return;
          }
        }
      }
      if (!content.startsWith(prefix)) return;
      const args = content.slice(prefix.length).split(/ +/);
      const commandName = args.shift()?.toLowerCase();
      if (!commandName) return;
      if (commandName === "setup-tickets" && ticket?.enabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        const hasTypes = ticket.ticketTypes && ticket.ticketTypes.length > 0;
        let row;
        if (hasTypes) {
          const selectMenu = new StringSelectMenuBuilder().setCustomId("open_ticket_select").setPlaceholder("\u{1F4E5} \xB7 \u0627\u062E\u062A\u0631 \u0646\u0648\u0639 \u0627\u0644\u062A\u0630\u0643\u0631\u0629 | Select Support Category...").addOptions(
            ticket.ticketTypes.map(
              (typ) => new StringSelectMenuOptionBuilder().setLabel(typ.name).setValue(typ.id).setDescription(typ.description || `${typ.name} Support`).setEmoji(typ.emoji || "\u{1F3AB}")
            )
          );
          row = new ActionRowBuilder().addComponents(selectMenu);
        } else {
          row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("open_ticket").setLabel(ticket.buttonLabel || "\u0641\u062A\u062D \u062A\u0630\u0643\u0631\u0629 | Open Ticket \u{1F4E9}").setStyle(ButtonStyle.Primary)
          );
        }
        const chanEmbed = new EmbedBuilder().setTitle(ticket.panelTitle || "\u{1F3AB} \u0646\u0638\u0627\u0645 \u0641\u062A\u062D \u0627\u0644\u062A\u0630\u0627\u0643\u0631").setDescription(ticket.panelDescription || "\u0627\u0636\u063A\u0637 \u0639\u0644\u0649 \u0627\u0644\u0632\u0631 \u0623\u062F\u0646\u0627\u0647 \u0628\u0627\u0644\u062A\u0648\u0627\u0635\u0644 \u0623\u0648 \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0645\u062E\u0635\u0635\u0629 \u0644\u0644\u062A\u0648\u062C\u064A\u0647 \u0627\u0644\u0645\u0631\u064A\u062D \u0648\u062A\u0641\u0627\u062F\u064A \u0627\u0644\u062A\u0639\u0637\u064A\u0644.").setColor(parseColor(ticket.embedColor, 3447003));
        if (ticket.bannerUrl) {
          chanEmbed.setImage(ticket.bannerUrl);
        }
        if (ticket.botName) chanEmbed.setFooter({ text: ticket.botName });
        await message.channel.send({ embeds: [chanEmbed], components: [row] });
        addLiveBotLog(`Placed support ticket panel (${hasTypes ? "select menu" : "button"}) on channel: ${message.channel?.name}`, "COMMAND");
        return;
      }
      if (commandName === "setup-verify" && security?.enabled && security.verificationEnabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId("verify_user").setLabel(security.verificationButtonLabel || "\u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u062D\u0633\u0627\u0628 (Verify Profile) \u2705").setStyle(ButtonStyle.Success)
        );
        const secEmbed = new EmbedBuilder().setTitle("\u{1F510} \u0628\u0648\u0627\u0628\u0629 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0628\u0634\u0631\u064A \u0627\u0644\u0622\u0645\u0646 (Server Verification Gate)").setDescription("\u0623\u0647\u0644\u0627\u064B \u0628\u0643 \u0641\u064A \u062D\u0645\u0627\u064A\u0629 \u0627\u0644\u0633\u064A\u0631\u0641\u0631! \u0644\u0645\u0646\u0639 \u062F\u062E\u0648\u0644 \u0627\u0644\u062D\u0633\u0627\u0628\u0627\u062A \u0627\u0644\u0648\u0647\u0645\u064A\u0629 \u0648\u0627\u0644\u0633\u0628\u0627\u0645 \u0628\u0648\u062A\u0633\u060C \u0645\u0646 \u0641\u0636\u0644\u0643 \u0627\u0636\u063A\u0637 \u0639\u0644\u0649 \u0632\u0631 \u062A\u0641\u0639\u064A\u0644 \u0648\u062A\u0623\u0643\u064A\u062F \u0627\u0644\u062D\u0645\u0627\u064A\u0629 \u0644\u062A\u062A\u0645\u0643\u0646 \u0645\u0646 \u0627\u0644\u0648\u0635\u0648\u0644 \u0644\u0628\u0627\u0642\u064A \u0627\u0644\u0642\u0646\u0648\u0627\u062A \u0648\u0627\u0644\u0645\u062D\u0627\u062F\u062B\u0629 \u0623\u0648\u0646\u0644\u0627\u064A\u0646.").setColor(parseColor(security.embedColor, 3447003));
        if (security.bannerUrl) {
          secEmbed.setImage(security.bannerUrl);
        }
        await message.channel.send({ embeds: [secEmbed], components: [row] });
        addLiveBotLog(`Placed Verification Capture gate panel on channel: ${message.channel?.name}`, "COMMAND");
        return;
      }
      if (commandName === "setup-staff" && staffApp?.enabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId("apply_staff").setLabel("\u062A\u0642\u062F\u064A\u0645 \u0639\u0644\u0649 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u{1F6E1}\uFE0F Apply for Staff").setStyle(ButtonStyle.Success)
        );
        const recruitmentEmbed = new EmbedBuilder().setTitle("\u{1F6E1}\uFE0F \u062A\u0642\u062F\u064A\u0645 \u0637\u0644\u0628\u0627\u062A \u0627\u0644\u0627\u0646\u0636\u0645\u0627\u0645 \u0644\u0637\u0627\u0642\u0645 \u0627\u0644\u0625\u062F\u0627\u0631\u0629").setDescription("\u0625\u0630\u0627 \u0643\u0646\u062A \u062A\u062C\u062F \u0641\u064A \u0646\u0641\u0633\u0643 \u0627\u0644\u0643\u0641\u0627\u0621\u0629\u060C \u0627\u0644\u062E\u0628\u0631\u0629 \u0648\u0627\u0644\u0627\u0644\u062A\u0632\u0627\u0645 \u0644\u0645\u0633\u0627\u0639\u062F\u062A\u0646\u0627 \u0641\u064A \u062A\u0646\u0638\u064A\u0645 \u0634\u0624\u0648\u0646 \u0627\u0644\u0633\u064A\u0631\u0641\u0631\u060C \u064A\u0631\u062C\u0649 \u0627\u0644\u0636\u063A\u0637 \u0639\u0644\u0649 \u0632\u0631 \u0627\u0644\u062A\u0642\u062F\u064A\u0645 \u0648\u0627\u0644\u0625\u062C\u0627\u0628\u0629 \u0639\u0644\u0649 \u0627\u0644\u0627\u0633\u062A\u0628\u064A\u0627\u0646.").setColor(parseColor(staffApp.embedColor, 3066993));
        if (staffApp.botName) recruitmentEmbed.setFooter({ text: staffApp.botName });
        if (staffApp.bannerUrl) {
          recruitmentEmbed.setImage(staffApp.bannerUrl);
        }
        await message.channel.send({ embeds: [recruitmentEmbed], components: [row] });
        addLiveBotLog(`Placed Administration recruitment submission board on channel: ${message.channel?.name}`, "COMMAND");
        return;
      }
      if (commandName === "setup-suggestions" && suggestion?.enabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId("submit_suggestion_btn").setLabel("\u062A\u0642\u062F\u064A\u0645 \u0627\u0642\u062A\u0631\u0627\u062D \u062C\u062F\u064A\u062F \u{1F4A1} Submit Suggestion").setStyle(ButtonStyle.Primary)
        );
        const sugEmbed = new EmbedBuilder().setTitle("\u{1F4A1} \u0644\u0648\u062D\u0629 \u0627\u0644\u0645\u0642\u062A\u0631\u062D\u0627\u062A \u0648\u0627\u0644\u062A\u0631\u0642\u064A\u0627\u062A \u0627\u0644\u062A\u0641\u0627\u0639\u0644\u064A\u0629").setDescription("\u0623\u0647\u0644\u0627\u064B \u0628\u0643! \u064A\u0645\u0643\u0646\u0643 \u0627\u0644\u0645\u0633\u0627\u0647\u0645\u0629 \u0641\u064A \u062A\u0637\u0648\u064A\u0631 \u0648\u062A\u062D\u0633\u064A\u0646 \u0627\u0644\u0633\u064A\u0631\u0641\u0631 \u0639\u0628\u0631 \u062A\u0642\u062F\u064A\u0645 \u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A\u0643 \u0648\u0622\u0631\u0627\u0626\u0643 \u0645\u0628\u0627\u0634\u0631\u0629. \u0627\u0636\u063A\u0637 \u0639\u0644\u0649 \u0627\u0644\u0632\u0631 \u0623\u062F\u0646\u0627\u0647 \u0644\u0643\u062A\u0627\u0628\u0629 \u0627\u0642\u062A\u0631\u0627\u062D\u0643.").setColor(parseColor(suggestion.embedColor, 15859727));
        if (suggestion.botName) sugEmbed.setFooter({ text: suggestion.botName });
        if (suggestion.bannerUrl) sugEmbed.setImage(suggestion.bannerUrl);
        await message.channel.send({ embeds: [sugEmbed], components: [row] });
        addLiveBotLog(`Placed Interactive suggestions panel on channel: ${message.channel?.name}`, "COMMAND");
        return;
      }
      if (commandName === "setup-rules" && rulesBot?.enabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        const mainEmbed = new EmbedBuilder().setTitle("\u2696\uFE0F \u062F\u0633\u062A\u0648\u0631 \u0648\u0642\u0648\u0627\u0646\u064A\u0646 \u0627\u0644\u0633\u064A\u0631\u0641\u0631 \u0627\u0644\u0631\u0633\u0645\u064A\u0629").setDescription("\u064A\u0631\u062C\u0649 \u0627\u062E\u062A\u064A\u0627\u0631 \u0627\u0644\u0642\u0633\u0645 \u0623\u0648 \u0644\u0627\u0626\u062D\u0629 \u0627\u0644\u0642\u0648\u0627\u0646\u064A\u0646 \u0627\u0644\u062A\u064A \u062A\u0648\u062F \u0645\u0631\u0627\u062C\u0639\u062A\u0647\u0627 \u0645\u0646 \u062E\u0644\u0627\u0644 \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0645\u0646\u0633\u062F\u0644\u0629 \u0641\u064A \u0627\u0644\u0623\u0633\u0641\u0644 \u0644\u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0628\u0646\u0648\u062F \u0648\u0627\u0644\u062A\u0639\u0644\u064A\u0645\u0627\u062A \u0628\u0643\u0644 \u0633\u0644\u0627\u0633\u0629.").setColor(parseColor(rulesBot.embedColor, 10181046));
        if (rulesBot.botName) {
          mainEmbed.setFooter({ text: rulesBot.botName });
        }
        if (rulesBot.bannerUrl) {
          mainEmbed.setImage(rulesBot.bannerUrl);
        }
        const options = (rulesBot.categories || []).map(
          (cat) => new StringSelectMenuOptionBuilder().setLabel(cat.name || "\u0642\u0633\u0645 \u0627\u0644\u0642\u0648\u0627\u0646\u064A\u0646").setValue(cat.id).setEmoji(cat.icon || "\u{1F4DC}")
        );
        if (options.length === 0) {
          options.push(
            new StringSelectMenuOptionBuilder().setLabel("\u0644\u0627 \u062A\u0648\u062C\u062F \u0623\u0642\u0633\u0627\u0645 \u062D\u0627\u0644\u064A\u0627\u064B").setValue("none").setEmoji("\u26A0\uFE0F")
          );
        }
        const selectMenu = new StringSelectMenuBuilder().setCustomId("select_rules_category").setPlaceholder("\u0627\u062E\u062A\u0631 \u0627\u0644\u0642\u0633\u0645 \u0627\u0644\u0645\u0637\u0644\u0648\u0628 \u0642\u0631\u0627\u0621\u062A\u0647 | Select Category \u{1F4DC}").addOptions(options);
        const row = new ActionRowBuilder().addComponents(selectMenu);
        await message.channel.send({ embeds: [mainEmbed], components: [row] });
        addLiveBotLog("Generated rules panel with select category dropdown menu successfully in Discord.", "COMMAND");
        return;
      }
      if (commandName === "setup-hr" && leaveConfig?.enabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId("hr_apply_leave").setLabel("\u0637\u0644\u0628 \u0625\u062C\u0627\u0632\u0629 \u0645\u0624\u0642\u062A\u0629 \u{1F334}").setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId("hr_apply_resignation").setLabel("\u062A\u0642\u062F\u064A\u0645 \u0637\u0644\u0628 \u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0629 \u{1F6AA}").setStyle(ButtonStyle.Danger)
        );
        const hrEmbed = new EmbedBuilder().setTitle("\u{1F334} \u0634\u0624\u0648\u0646 \u0627\u0644\u0645\u0648\u0638\u0641\u064A\u0646 \u0648\u0627\u0644\u0625\u062C\u0627\u0632\u0627\u062A \u0648\u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0627\u062A").setDescription("\u062E\u0627\u0635 \u0628\u062A\u0642\u062F\u064A\u0645 \u0631\u063A\u0628\u0627\u062A \u0627\u0644\u0625\u062C\u0627\u0632\u0627\u062A \u0627\u0644\u0645\u0624\u0642\u062A\u0629 \u0623\u0648 \u062A\u0642\u062F\u064A\u0645 \u0637\u0644\u0628\u0627\u062A \u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0629 \u0627\u0644\u0631\u0633\u0645\u064A\u0629 \u0643\u0639\u0636\u0648 \u0641\u064A \u0627\u0644\u0625\u062F\u0627\u0631\u0629. \u0627\u0646\u0642\u0631 \u0641\u0648\u0642 \u0627\u0644\u0632\u0631 \u0627\u0644\u0645\u0646\u0627\u0633\u0628 \u0644\u0644\u0628\u062F\u0621.").setColor(parseColor(leaveConfig.embedColor, 1752220));
        if (leaveConfig.bannerUrl) {
          hrEmbed.setImage(leaveConfig.bannerUrl);
        }
        await message.channel.send({ embeds: [hrEmbed], components: [row] });
        addLiveBotLog(`Placed HR staffing separate panels with separate buttons on channel: ${message.channel?.name}`, "COMMAND");
        return;
      }
      const userCmd = (commands || []).find((c) => c.type === "prefix" && c.trigger.toLowerCase().trim() === commandName);
      if (userCmd) {
        addLiveBotLog(`Executed prefix command: ${prefix}${commandName} [User: ${message.author.tag}]`, "COMMAND");
        if (userCmd.responseType === "text") {
          const processed = renderPlaceholders(userCmd.responseText, message, false);
          await message.channel.send(processed);
        } else if (userCmd.responseType === "embed") {
          const embed = makeEmbedFromCommand(userCmd, message, false);
          await message.channel.send({ embeds: [embed] });
        } else if (userCmd.responseType === "ai") {
          await message.channel.sendTyping();
          try {
            const aiClient = getGeminiClient();
            if (!aiClient) {
              await message.channel.send("\u{1F916} AI cognitive system is currently offline. Provide GEMINI_API_KEY in the Settings.");
              return;
            }
            const prompt = `Act as simulated Discord Bot named "${config?.name}". Custom instruction constraints: "${userCmd.responseText}". Response to this chatting text in a witty, immersive Discord style: "${content}"`;
            const output = await aiClient.models.generateContent({
              model: "gemini-3.5-flash",
              contents: [{ role: "user", parts: [{ text: prompt }] }]
            });
            await message.channel.send(output.text || "I was unable to structure thoughts.");
          } catch (err) {
            await message.channel.send("\u274C Error indexing Gemini matrix core.");
          }
        }
      }
    });
    client.on("interactionCreate", async (interaction) => {
      try {
        if (interaction.isChatInputCommand()) {
          const { commandName } = interaction;
          addLiveBotLog(`Executed Slash command: /${commandName} [User: ${interaction.user.tag}]`, "COMMAND");
          if (commandName === "setup-tickets" && ticket?.enabled) {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
              return interaction.reply({ content: "\u274C \u0644\u0627 \u062A\u0645\u062A\u0644\u0643 \u0635\u0644\u0627\u062D\u064A\u0627\u062A \u0643\u0627\u0641\u064A\u0629 \u0644\u062A\u0647\u064A\u0626\u0629 \u0648\u0625\u0639\u062F\u0627\u062F \u0647\u0630\u0627 \u0627\u0644\u0646\u0638\u0627\u0645.", ephemeral: true });
            }
            const hasTypes = ticket.ticketTypes && ticket.ticketTypes.length > 0;
            let row;
            if (hasTypes) {
              const selectMenu = new StringSelectMenuBuilder().setCustomId("open_ticket_select").setPlaceholder("\u{1F4E5} \xB7 \u0627\u062E\u062A\u0631 \u0646\u0648\u0639 \u0627\u0644\u062A\u0630\u0643\u0631\u0629 | Select Support Category...").addOptions(
                ticket.ticketTypes.map(
                  (typ) => new StringSelectMenuOptionBuilder().setLabel(typ.name).setValue(typ.id).setDescription(typ.description || `${typ.name} Support`).setEmoji(typ.emoji || "\u{1F3AB}")
                )
              );
              row = new ActionRowBuilder().addComponents(selectMenu);
            } else {
              row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId("open_ticket").setLabel(ticket.buttonLabel || "\u0641\u062A\u062D \u062A\u0630\u0643\u0631\u0629 | Open Ticket \u{1F4E9}").setStyle(ButtonStyle.Primary)
              );
            }
            const chanEmbed = new EmbedBuilder().setTitle(ticket.panelTitle || "\u{1F3AB} \u0646\u0638\u0627\u0645 \u0641\u062A\u062D \u0627\u0644\u062A\u0630\u0627\u0643\u0631").setDescription(ticket.panelDescription || "\u0627\u0636\u063A\u0637 \u0639\u0644\u0649 \u0627\u0644\u0632\u0631 \u0623\u062F\u0646\u0627\u0647 \u0628\u0627\u0644\u062A\u0648\u0627\u0635\u0644 \u0623\u0648 \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0645\u062E\u0635\u0635\u0629 \u0644\u0644\u062A\u0648\u062C\u064A\u0647 \u0627\u0644\u0645\u0631\u064A\u062D \u0648\u062A\u0641\u0627\u062F\u064A \u0627\u0644\u062A\u0639\u0637\u064A\u0644.").setColor(parseColor(ticket.embedColor, 3447003));
            if (ticket.bannerUrl) {
              chanEmbed.setImage(ticket.bannerUrl);
            }
            if (ticket.botName) chanEmbed.setFooter({ text: ticket.botName });
            await interaction.reply({ embeds: [chanEmbed], components: [row] });
            return;
          }
          if (commandName === "setup-staff" && staffApp?.enabled) {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
              return interaction.reply({ content: "\u274C \u0644\u0627 \u062A\u0645\u062A\u0644\u0643 \u0627\u0644\u0631\u062A\u0628\u0629 \u0627\u0644\u0639\u0633\u0643\u0631\u064A\u0629 \u0627\u0644\u0643\u0627\u0641\u064A\u0629 \u0644\u062A\u0639\u064A\u064A\u0646 \u0627\u0644\u0628\u0648\u0631\u062F.", ephemeral: true });
            }
            const row = new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId("apply_staff").setLabel("\u062A\u0642\u062F\u064A\u0645 \u0639\u0644\u0649 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u{1F6E1}\uFE0F Apply for Staff").setStyle(ButtonStyle.Success)
            );
            const embed = new EmbedBuilder().setTitle("\u{1F6E1}\uFE0F \u062A\u0642\u062F\u064A\u0645 \u0637\u0644\u0628\u0627\u062A \u0627\u0644\u0627\u0646\u0636\u0645\u0627\u0645 \u0644\u0637\u0627\u0642\u0645 \u0627\u0644\u0625\u062F\u0627\u0631\u0629").setDescription("\u0625\u0630\u0627 \u0643\u0646\u062A \u062A\u062C\u062F \u0641\u064A \u0646\u0641\u0633\u0643 \u0627\u0644\u0643\u0641\u0627\u0621\u0629 \u0648\u0627\u0644\u0627\u0644\u062A\u0632\u0627\u0645 \u0644\u0645\u0633\u0627\u0639\u062F\u062A\u0646\u0627\u060C \u0627\u0636\u063A\u0637 \u0639\u0644\u0649 \u0632\u0631 \u0627\u0644\u062A\u0642\u062F\u064A\u0645 \u0623\u062F\u0646\u0627\u0647.").setColor(parseColor(staffApp.embedColor, 3066993));
            if (staffApp.botName) embed.setFooter({ text: staffApp.botName });
            if (staffApp.bannerUrl) {
              embed.setImage(staffApp.bannerUrl);
            }
            await interaction.reply({ embeds: [embed], components: [row] });
            return;
          }
          if (commandName === "setup-verify" && security?.enabled && security.verificationEnabled) {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
              return interaction.reply({ content: "\u274C \u062D\u0645\u0627\u064A\u0629 \u0627\u0644\u0643\u0627\u0628\u062A\u0634\u0627 \u0645\u062D\u0635\u0648\u0631\u0629 \u0644\u0644\u0625\u0645\u0628\u0631\u0627\u0637\u0648\u0631 \u0648\u0627\u0644\u0645\u0634\u0631\u0641 \u0627\u0644\u0639\u0627\u0645 \u0641\u0642\u0637.", ephemeral: true });
            }
            const row = new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId("verify_user").setLabel(security.verificationButtonLabel || "\u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u062D\u0633\u0627\u0628 (Verify Profile) \u2705").setStyle(ButtonStyle.Success)
            );
            const embed = new EmbedBuilder().setTitle("\u{1F510} \u0628\u0648\u0627\u0628\u0629 \u0627\u0644\u062A\u062D\u0642\u0642 \u0627\u0644\u0628\u0634\u0631\u064A \u0627\u0644\u0622\u0645\u0646 (Server Verification Gate)").setDescription("\u0627\u0636\u063A\u0637 \u0639\u0644\u0649 \u0632\u0631 \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u0644\u062A\u0623\u0643\u064A\u062F \u062D\u0645\u0627\u064A\u062A\u0643 \u0648\u0645\u0646\u062D\u0643 \u0627\u0644\u0631\u062A\u0628\u0629 \u062A\u0644\u0642\u0627\u0626\u064A\u0627\u064B.").setColor(parseColor(security.embedColor, 3447003));
            if (security.bannerUrl) {
              embed.setImage(security.bannerUrl);
            }
            await interaction.reply({ embeds: [embed], components: [row] });
            return;
          }
          if (commandName === "setup-rules" && rulesBot?.enabled) {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return;
            const mainEmbed = new EmbedBuilder().setTitle("\u2696\uFE0F \u062F\u0633\u062A\u0648\u0631 \u0648\u0642\u0648\u0627\u0646\u064A\u0646 \u0627\u0644\u0633\u064A\u0631\u0641\u0631 \u0627\u0644\u0631\u0633\u0645\u064A\u0629").setDescription("\u064A\u0631\u062C\u0649 \u0627\u062E\u062A\u064A\u0627\u0631 \u0627\u0644\u0642\u0633\u0645 \u0623\u0648 \u0644\u0627\u0626\u062D\u0629 \u0627\u0644\u0642\u0648\u0627\u0646\u064A\u0646 \u0627\u0644\u062A\u064A \u062A\u0648\u062F \u0645\u0631\u0627\u062C\u0639\u062A\u0647\u0627 \u0645\u0646 \u062E\u0644\u0627\u0644 \u0627\u0644\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0645\u0646\u0633\u062F\u0644\u0629 \u0641\u064A \u0627\u0644\u0623\u0633\u0641\u0644 \u0644\u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0628\u0646\u0648\u062F \u0648\u0627\u0644\u062A\u0639\u0644\u064A\u0645\u0627\u062A \u0628\u0643\u0644 \u0633\u0644\u0627\u0633\u0629.").setColor(parseColor(rulesBot.embedColor, 10181046));
            if (rulesBot.botName) {
              mainEmbed.setFooter({ text: rulesBot.botName });
            }
            if (rulesBot.bannerUrl) {
              mainEmbed.setImage(rulesBot.bannerUrl);
            }
            const options = (rulesBot.categories || []).map(
              (cat) => new StringSelectMenuOptionBuilder().setLabel(cat.name || "\u0642\u0633\u0645 \u0627\u0644\u0642\u0648\u0627\u0646\u064A\u0646").setValue(cat.id).setEmoji(cat.icon || "\u{1F4DC}")
            );
            if (options.length === 0) {
              options.push(
                new StringSelectMenuOptionBuilder().setLabel("\u0644\u0627 \u062A\u0648\u062C\u062F \u0623\u0642\u0633\u0627\u0645 \u062D\u0627\u0644\u064A\u0627\u064B").setValue("none").setEmoji("\u26A0\uFE0F")
              );
            }
            const selectMenu = new StringSelectMenuBuilder().setCustomId("select_rules_category").setPlaceholder("\u0627\u062E\u062A\u0631 \u0627\u0644\u0642\u0633\u0645 \u0627\u0644\u0645\u0637\u0644\u0648\u0628 \u0642\u0631\u0627\u0621\u062A\u0647 | Select Category \u{1F4DC}").addOptions(options);
            const row = new ActionRowBuilder().addComponents(selectMenu);
            await interaction.reply({ embeds: [mainEmbed], components: [row] });
            addLiveBotLog("Generated rules panel with select category dropdown menu via slash command successfully in Discord.", "COMMAND");
            return;
          }
          if (commandName === "setup-suggestions" && suggestion?.enabled) {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
              return interaction.reply({ content: "\u274C \u0644\u0627 \u062A\u0645\u062A\u0644\u0643 \u0635\u0644\u0627\u062D\u064A\u0627\u062A \u0643\u0627\u0641\u064A\u0629 \u0644\u062A\u0647\u064A\u0626\u0629 \u0648\u0625\u0639\u062F\u0627\u062F \u0647\u0630\u0627 \u0627\u0644\u0646\u0638\u0627\u0645.", ephemeral: true });
            }
            const row = new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId("submit_suggestion_btn").setLabel("\u062A\u0642\u062F\u064A\u0645 \u0627\u0642\u062A\u0631\u0627\u062D \u062C\u062F\u064A\u062F \u{1F4A1} Submit Suggestion").setStyle(ButtonStyle.Primary)
            );
            const sugEmbed = new EmbedBuilder().setTitle("\u{1F4A1} \u0644\u0648\u062D\u0629 \u0627\u0644\u0645\u0642\u062A\u0631\u062D\u0627\u062A \u0648\u0627\u0644\u062A\u0631\u0642\u064A\u0627\u062A \u0627\u0644\u062A\u0641\u0627\u0639\u0644\u064A\u0629").setDescription("\u0623\u0647\u0644\u0627\u064B \u0628\u0643! \u064A\u0645\u0643\u0646\u0643 \u0627\u0644\u0645\u0633\u0627\u0647\u0645\u0629 \u0641\u064A \u062A\u0637\u0648\u064A\u0631 \u0648\u062A\u062D\u0633\u064A\u0646 \u0627\u0644\u0633\u064A\u0631\u0641\u0631 \u0639\u0628\u0631 \u062A\u0642\u062F\u064A\u0645 \u0627\u0642\u062A\u0631\u0627\u062D\u0627\u062A\u0643 \u0648\u0622\u0631\u0627\u0626\u0643 \u0645\u0628\u0627\u0634\u0631\u0629. \u0627\u0636\u063A\u0637 \u0639\u0644\u0649 \u0627\u0644\u0632\u0631 \u0623\u062F\u0646\u0627\u0647 \u0644\u0643\u062A\u0627\u0628\u0629 \u0627\u0642\u062A\u0631\u0627\u062D\u0643.").setColor(parseColor(suggestion.embedColor, 15859727));
            if (suggestion.botName) sugEmbed.setFooter({ text: suggestion.botName });
            if (suggestion.bannerUrl) sugEmbed.setImage(suggestion.bannerUrl);
            await interaction.reply({ embeds: [sugEmbed], components: [row] });
            addLiveBotLog(`Placed Interactive suggestions panel on channel via slash command: ${interaction.channel?.name}`, "COMMAND");
            return;
          }
          if (commandName === "setup-hr" && leaveConfig?.enabled) {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return;
            const row = new ActionRowBuilder().addComponents(
              new ButtonBuilder().setCustomId("hr_apply_leave").setLabel("\u0637\u0644\u0628 \u0625\u062C\u0627\u0632\u0629 \u0645\u0624\u0642\u062A\u0629 \u{1F334}").setStyle(ButtonStyle.Primary),
              new ButtonBuilder().setCustomId("hr_apply_resignation").setLabel("\u062A\u0642\u062F\u064A\u0645 \u0637\u0644\u0628 \u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0629 \u{1F6AA}").setStyle(ButtonStyle.Danger)
            );
            const embed = new EmbedBuilder().setTitle("\u{1F334} \u0634\u0624\u0648\u0646 \u0627\u0644\u0645\u0648\u0638\u0641\u064A\u0646 \u0648\u0627\u0644\u0625\u062C\u0627\u0632\u0627\u062A \u0648\u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0627\u062A").setDescription("\u062E\u0627\u0635 \u0628\u062A\u0642\u062F\u064A\u0645 \u0631\u063A\u0628\u0627\u062A \u0627\u0644\u0625\u062C\u0627\u0632\u0627\u062A \u0627\u0644\u0645\u0624\u0642\u062A\u0629 \u0623\u0648 \u062A\u0642\u062F\u064A\u0645 \u0637\u0644\u0628\u0627\u062A \u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0629 \u0627\u0644\u0631\u0633\u0645\u064A\u0629 \u0643\u0639\u0636\u0648 \u0641\u064A \u0627\u0644\u0625\u062F\u0627\u0631\u0629. \u0627\u0646\u0642\u0631 \u0641\u0648\u0642 \u0627\u0644\u0632\u0631 \u0627\u0644\u0645\u0646\u0627\u0633\u0628 \u0644\u0644\u0628\u062F\u0621.").setColor(parseColor(leaveConfig.embedColor, 1752220));
            if (leaveConfig.bannerUrl) {
              embed.setImage(leaveConfig.bannerUrl);
            }
            await interaction.reply({ embeds: [embed], components: [row] });
            return;
          }
          const cleanName = commandName.toLowerCase().trim();
          const userCmd = (commands || []).find((c) => c.type === "slash" && c.trigger.replace("/", "").toLowerCase().trim() === cleanName);
          if (userCmd) {
            if (userCmd.responseType === "text") {
              const reply = renderPlaceholders(userCmd.responseText, interaction, true);
              await interaction.reply({ content: reply });
            } else if (userCmd.responseType === "embed") {
              const embed = makeEmbedFromCommand(userCmd, interaction, true);
              await interaction.reply({ embeds: [embed] });
            } else if (userCmd.responseType === "ai") {
              await interaction.deferReply();
              try {
                const aiClient = getGeminiClient();
                if (!aiClient) {
                  await interaction.editReply({ content: "\u{1F916} Gemini core is offline! Hook up Process.env.GEMINI_API_KEY inside Settings." });
                  return;
                }
                const prompt = `Act as simulated Discord Bot named "${config?.name}". Custom instruction constraints: "${userCmd.responseText}". Respond to this user query: "/${commandName}" in an engaging Discord style.`;
                const output = await aiClient.models.generateContent({
                  model: "gemini-3.5-flash",
                  contents: [{ role: "user", parts: [{ text: prompt }] }]
                });
                await interaction.editReply({ content: output.text || "Cannot query thoughts." });
              } catch (err) {
                await interaction.editReply({ content: "\u274C Mindcore connection fault error." });
              }
            }
          }
        }
        if (interaction.isButton()) {
          const { customId } = interaction;
          if (customId === "verify_user") {
            await interaction.deferReply({ ephemeral: true });
            try {
              let role = interaction.guild?.roles.cache.find((r) => r.name.toLowerCase() === "member" || r.name === "\u0627\u0644\u0623\u0639\u0636\u0627\u0621" || r.name === "\u0639\u0636\u0648");
              if (!role) {
                role = await interaction.guild?.roles.create({
                  name: "Member",
                  color: "#3498db",
                  reason: "Automated verified member role generation"
                }).catch(() => void 0);
              }
              if (role) {
                await interaction.member.roles.add(role);
                await interaction.editReply({ content: security?.verificationSuccessMessage || "\u062A\u0647\u0627\u0646\u064A\u0646\u0627! \u062A\u0645 \u062A\u0641\u0639\u064A\u0644 \u062D\u0633\u0627\u0628\u0643 \u0648\u0645\u0646\u062D\u0643 \u0631\u062A\u0628\u0629 \u0627\u0644\u0623\u0639\u0636\u0627\u0621 \u0648\u0632\u0648\u0627\u0644 \u0627\u0644\u062D\u0638\u0631 \u0623\u0648\u062A\u0648\u0645\u0627\u062A\u064A\u0643\u064A\u064B\u0627. \u2705" });
                addLiveBotLog(`Security verification successful, member role granted: ${interaction.user.tag}`, "EVENT");
              } else {
                await interaction.editReply({ content: "\u26A0\uFE0F \u0644\u0645 \u0623\u0633\u062A\u0637\u0639 \u0627\u0644\u0639\u062B\u0648\u0631 \u0639\u0644\u0649 \u0631\u062A\u0628\u0629 \u0627\u0644\u0639\u0636\u0648 (Member) \u0644\u062A\u0639\u064A\u064A\u0646\u0647\u0627 \u0644\u0643 \u062D\u0627\u0644\u064A\u064B\u0627." });
              }
            } catch (err) {
              await interaction.editReply({ content: "\u274C \u0644\u0645 \u062A\u0645\u062A\u0644\u0643 \u0635\u0644\u0627\u062D\u064A\u0629 \u0643\u0627\u0641\u064A\u0629 \u0644\u062A\u0633\u064A\u064A\u0631 \u0627\u0644\u0631\u062A\u0628\u0629! \u062A\u0623\u0643\u062F \u0645\u0646 \u0633\u062D\u0628 \u0631\u062A\u0628\u0629 \u0627\u0644\u0628\u0648\u062A \u0644\u0644\u0623\u0639\u0644\u0649 \u0641\u0648\u0642 \u0631\u062A\u0628\u0629 \u0627\u0644\u0623\u0639\u0636\u0627\u0621 \u0641\u064A \u0625\u0639\u062F\u0627\u062F\u0627\u062A \u0631\u062A\u0628 \u0627\u0644\u0633\u064A\u0631\u0641\u0631!" });
            }
            return;
          }
          if (customId === "open_ticket") {
            await interaction.deferReply({ ephemeral: true });
            try {
              const roomName = `\u{1F3AB}-\u062A\u0630\u0643\u0631\u0629-${interaction.user.username.toLowerCase()}`;
              const exists = interaction.guild?.channels.cache.find((c) => c.name === roomName);
              if (exists) {
                return interaction.editReply({ content: `\u26A0\uFE0F \u0644\u062F\u064A\u0643 \u062A\u0630\u0643\u0631\u0629 \u062F\u0639\u0645 \u0641\u0646\u064A \u0645\u0641\u062A\u0648\u062D\u0629 \u062D\u0627\u0644\u064A\u0627\u064B \u0644\u0644\u062D\u062F\u064A\u062B: ${exists}` });
              }
              const room = await interaction.guild?.channels.create({
                name: roomName,
                type: 0,
                // Text Channel
                permissionOverwrites: [
                  {
                    id: interaction.guild.id,
                    deny: [PermissionFlagsBits.ViewChannel]
                    // Hide for everyone
                  },
                  {
                    id: interaction.user.id,
                    allow: [
                      PermissionFlagsBits.ViewChannel,
                      PermissionFlagsBits.SendMessages,
                      PermissionFlagsBits.EmbedLinks,
                      PermissionFlagsBits.ReadMessageHistory
                    ]
                  }
                ]
              });
              const categoryPrefix = ticket?.ticketCategoryName || "\u062A\u0630\u0627\u0643\u0631 \u0627\u0644\u062F\u0639\u0645 Open Tickets";
              let cat = interaction.guild?.channels.cache.get(categoryPrefix);
              if (!cat) {
                cat = interaction.guild?.channels.cache.find((c) => c.name.toLowerCase().includes(categoryPrefix.toLowerCase()) && c.type === 4);
              }
              if (cat && room) {
                await room.setParent(cat.id).catch(() => {
                });
              }
              const closeRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId("close_ticket").setLabel("\u0625\u063A\u0644\u0627\u0642 \u0627\u0644\u062A\u0630\u0643\u0631\u0629 \u{1F512} Close Ticket").setStyle(ButtonStyle.Danger)
              );
              const ticketEmbed = new EmbedBuilder().setTitle(ticket?.panelTitle || "\u062A\u0630\u0643\u0631\u0629 \u0627\u0644\u062F\u0639\u0645 \u0627\u0644\u0645\u0641\u062A\u0648\u062D\u0629").setDescription(`\u0645\u0631\u062D\u0628\u0627\u064B \u0628\u0643 \u064A\u0627 ${interaction.user}!

${ticket?.welcomeMessage || "\u0633\u064A\u062A\u0648\u0627\u0635\u0644 \u0645\u0639\u0643 \u0643\u0627\u0628\u062A\u0646 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u0642\u0631\u064A\u0628\u0627\u064B \u0628\u0645\u062C\u0631\u062F \u062A\u0648\u0641\u0631\u0647. \u064A\u0631\u062C\u0649 \u062A\u0648\u0636\u064A\u062D \u0627\u0633\u062A\u0641\u0633\u0627\u0631\u0643."}`).setColor(3447003).setTimestamp();
              if (ticket?.botName) ticketEmbed.setFooter({ text: ticket.botName });
              if (room) {
                await room.send({
                  content: `${interaction.user} | @here`,
                  embeds: [ticketEmbed],
                  components: [closeRow]
                });
              }
              await interaction.editReply({ content: `\u2705 \u062A\u0645 \u0625\u0646\u0634\u0627\u0621 \u062A\u0630\u0643\u0631\u0629 \u0627\u0644\u062F\u0639\u0645 \u0627\u0644\u0641\u0646\u064A \u0627\u0644\u062E\u0627\u0635\u0629 \u0628\u0643 \u0628\u0646\u062C\u0627\u062D! \u062A\u0648\u062C\u0647 \u0625\u0644\u064A\u0647\u0627 \u0647\u0646\u0627: ${room}` });
              addLiveBotLog(`New privatized Support Channel ticket room opened for: ${interaction.user.tag}`, "EVENT");
            } catch (err) {
              await interaction.editReply({ content: "\u274C \u0644\u0645 \u064A\u0645\u0644\u0643 \u0627\u0644\u0628\u0648\u062A \u0635\u0644\u0627\u062D\u064A\u0627\u062A \u0643\u0627\u0641\u064A\u0629 \u0644\u0625\u0646\u0634\u0627\u0621 \u0648\u0625\u0639\u062F\u0627\u062F \u063A\u0631\u0641 \u0627\u0644\u062A\u0630\u0627\u0643\u0631!" });
            }
            return;
          }
          if (customId === "close_ticket") {
            await interaction.reply({ content: "\u{1F512} \u062C\u0627\u0631\u064A \u0642\u0631\u0627\u0621\u0629 \u0627\u0644\u0631\u0633\u0627\u0626\u0644\u060C \u062A\u0648\u0644\u064A\u062F \u0645\u0644\u0641 \u0627\u0644\u0623\u0631\u0634\u064A\u0641 \u0648\u0625\u063A\u0644\u0627\u0642 \u0627\u0644\u063A\u0631\u0641\u0629 \u0646\u0647\u0627\u0626\u064A\u064B\u0627 \u0628\u0639\u062F 5 \u062B\u0648\u0627\u0646\u064D..." });
            try {
              let transcriptText = `==================================================
`;
              transcriptText += `\u{1F4DC} TICKET TRANSCRIPT (\u0623\u0631\u0650\u0634\u064A\u0641 \u0627\u0644\u0645\u062D\u0627\u062F\u062B\u0629 \u0644\u063A\u0631\u0641\u0629 \u0627\u0644\u062A\u0630\u0643\u0631\u0629)
`;
              transcriptText += `==================================================
`;
              transcriptText += `\u0627\u0633\u0645 \u0627\u0644\u063A\u0631\u0641\u0629 (Channel Name): ${interaction.channel.name}
`;
              transcriptText += `\u0623\u063A\u0644\u0642\u062A \u0628\u0648\u0627\u0633\u0637\u0629 (Closed By): ${interaction.user.tag} (${interaction.user.id})
`;
              transcriptText += `\u062A\u0627\u0631\u064A\u062E \u0627\u0644\u0625\u063A\u0644\u0627\u0642 (Closed At): ${(/* @__PURE__ */ new Date()).toLocaleString("ar-EG")}
`;
              transcriptText += `==================================================

`;
              try {
                const fetchedMessages = await interaction.channel.messages.fetch({ limit: 100 });
                const sorted = Array.from(fetchedMessages.values()).reverse();
                for (const msg of sorted) {
                  const timestamp = msg.createdAt ? new Date(msg.createdAt).toLocaleString("ar-EG") : "Unknown";
                  const author = msg.author ? `${msg.author.tag} (${msg.author.id})` : "System/Unknown";
                  let msgContent = msg.content || "";
                  if (msg.attachments && msg.attachments.size > 0) {
                    const attachmentsUrls = Array.from(msg.attachments.values()).map((a) => a.url).join(", ");
                    msgContent += ` [\u0627\u0644\u0645\u0631\u0641\u0642\u0627\u062A: ${attachmentsUrls}]`;
                  }
                  if (msg.embeds && msg.embeds.length > 0) {
                    const embedsText = msg.embeds.map((emb) => {
                      let text = `[Embed: `;
                      if (emb.title) text += `Title: ${emb.title} | `;
                      if (emb.description) text += `Description: ${emb.description}`;
                      text += `]`;
                      return text;
                    }).join(" ");
                    msgContent += ` ${embedsText}`;
                  }
                  transcriptText += `[${timestamp}] ${author}:
  ${msgContent}

`;
                }
              } catch (fetchErr) {
                transcriptText += `\u26A0\uFE0F \u0641\u0634\u0644 \u062C\u0644\u0628 \u0631\u0633\u0627\u0626\u0644 \u0627\u0644\u0645\u062D\u0627\u062F\u062B\u0629 \u0627\u0644\u0643\u0627\u0645\u0644\u0629: ${fetchErr.message || fetchErr}
`;
              }
              transcriptText += `
==================================================
`;
              transcriptText += `\u0646\u0647\u0627\u064A\u0629 \u0645\u0644\u0641 \u0627\u0644\u0623\u0631\u0634\u064A\u0641 (End of Ticket Transcript)
`;
              transcriptText += `==================================================
`;
              const buffer = Buffer.from(transcriptText, "utf-8");
              const attachment = new AttachmentBuilder(buffer, { name: `transcript-${interaction.channel.name}.txt` });
              if (ticket?.logChannelId) {
                const logChan = interaction.guild?.channels.cache.get(ticket.logChannelId);
                if (logChan) {
                  await logChan.send({
                    embeds: [
                      new EmbedBuilder().setTitle("\u{1F4CB} \u0623\u0631\u0634\u064A\u0641 \u0648\u0625\u063A\u0644\u0627\u0642 \u062A\u0630\u0643\u0631\u0629").setDescription(`\u062A\u0645 \u0625\u063A\u0644\u0627\u0642 \u0627\u0644\u063A\u0631\u0641\u0629 **${interaction.channel.name}** \u0628\u0648\u0627\u0633\u0637\u0629 **${interaction.user.tag}**.

\u{1F4C2} \u062A\u0645 \u0625\u0631\u0641\u0627\u0642 \u0633\u062C\u0644 \u0627\u0644\u0623\u0631\u0634\u064A\u0641 \u0627\u0644\u0643\u0627\u0645\u0644 (Transcript.txt) \u0623\u062F\u0646\u0627\u0647 \u0644\u0644\u0645\u0631\u0627\u062C\u0639\u0629 \u0627\u0644\u0625\u062F\u0627\u0631\u064A\u0629 \u0648\u0633\u062C\u0644\u0627\u062A \u0627\u0644\u0623\u0631\u0634\u0641\u0629.`).setColor(15158332).setTimestamp()
                    ],
                    files: [attachment]
                  }).catch(() => {
                  });
                }
              }
            } catch (err) {
            }
            setTimeout(async () => {
              await interaction.channel?.delete().catch(() => {
              });
            }, 5e3);
            addLiveBotLog(`Closed support room: ${interaction.channel.name}`, "EVENT");
            return;
          }
          if (customId === "submit_suggestion_btn") {
            if (!suggestion || !suggestion.enabled) {
              return interaction.reply({ content: "\u26A0\uFE0F \u0646\u0638\u0627\u0645 \u0627\u0644\u0645\u0642\u062A\u0631\u062D\u0627\u062A \u0645\u0639\u0637\u0644 \u0648\u0645\u063A\u0644\u0642 \u062D\u0627\u0644\u064A\u0627\u064B.", ephemeral: true });
            }
            const modal = new ModalBuilder().setCustomId("submit_suggestion_modal").setTitle("\u062A\u0642\u062F\u064A\u0645 \u0627\u0642\u062A\u0631\u0627\u062D \u062C\u062F\u064A\u062F \u{1F4A1}");
            const input = new TextInputBuilder().setCustomId("suggestion_text_input").setLabel("\u0627\u0643\u062A\u0628 \u0627\u0642\u062A\u0631\u0627\u062D\u0643 \u0628\u0627\u0644\u062A\u0641\u0635\u064A\u0644 | Type your suggestion:").setPlaceholder("\u064A\u0631\u062C\u0649 \u0643\u062A\u0627\u0628\u0629 \u0645\u0642\u062A\u0631\u062D\u0643 \u0627\u0644\u0641\u0639\u0627\u0644 \u0647\u0646\u0627 \u0644\u0645\u0633\u0627\u0639\u062F\u062A\u0646\u0627 \u0641\u064A \u062A\u0637\u0648\u064A\u0631 \u0627\u0644\u0633\u064A\u0631\u0641\u0631...").setStyle(TextInputStyle.Paragraph).setRequired(true);
            const row = new ActionRowBuilder().addComponents(input);
            modal.addComponents(row);
            await interaction.showModal(modal);
            return;
          }
          if (customId === "apply_staff") {
            if (!staffApp || !staffApp.enabled) {
              return interaction.reply({ content: "\u26A0\uFE0F \u0627\u0644\u062A\u0642\u062F\u064A\u0645 \u0645\u063A\u0644\u0642 \u0648\u0645\u062D\u062C\u0648\u0628 \u062D\u0627\u0644\u064A\u0627\u064B.", ephemeral: true });
            }
            const rQ = staffApp.questions || [];
            if (rQ.length === 0) {
              return interaction.reply({ content: "\u26A0\uFE0F \u0644\u0645 \u064A\u062A\u0645 \u0625\u0639\u062F\u0627\u062F \u0627\u0633\u062A\u0628\u064A\u0627\u0646 \u0623\u0633\u0626\u0644\u0629 \u0644\u0644\u0628\u0648\u062A.", ephemeral: true });
            }
            const modal = new ModalBuilder().setCustomId("staff_app_modal").setTitle("\u0637\u0644\u0628 \u0627\u0644\u0627\u0646\u0636\u0645\u0627\u0645 \u0644\u0637\u0627\u0642\u0645 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u{1F6E1}\uFE0F");
            const rows = [];
            rQ.slice(0, 5).forEach((q, idx) => {
              const input = new TextInputBuilder().setCustomId(`q_${idx}`).setLabel(q.length > 45 ? q.slice(0, 42) + "..." : q).setPlaceholder("\u0627\u0643\u062A\u0628 \u0625\u062C\u0627\u0628\u062A\u0643 \u0627\u0644\u0648\u0627\u0636\u062D\u0629 \u0647\u0646\u0627...").setStyle(TextInputStyle.Paragraph).setRequired(true);
              rows.push(new ActionRowBuilder().addComponents(input));
            });
            modal.addComponents(rows);
            await interaction.showModal(modal);
            return;
          }
          if (customId === "hr_apply_leave") {
            if (!leaveConfig || !leaveConfig.enabled) {
              return interaction.reply({ content: "\u26A0\uFE0F \u062A\u0642\u062F\u064A\u0645 \u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0627\u062A \u0648\u0627\u0644\u0625\u062C\u0627\u0632\u0627\u062A \u0645\u0639\u0637\u0644 \u062D\u0627\u0644\u064A\u0627\u064B.", ephemeral: true });
            }
            const modal = new ModalBuilder().setCustomId("hr_leave_modal").setTitle("\u062A\u0642\u062F\u064A\u0645 \u0637\u0644\u0628 \u0625\u062C\u0627\u0632\u0629 \u0645\u0624\u0642\u062A\u0629 \u{1F334}");
            const rInput = new TextInputBuilder().setCustomId("leave_reason").setLabel("\u0627\u0644\u0633\u0628\u0628 \u0627\u0644\u0641\u0639\u0644\u064A \u0648\u0627\u0644\u0645\u062F\u0629 \u0627\u0644\u0645\u0642\u062A\u0631\u062D\u0629 \u0644\u0644\u0625\u062C\u0627\u0632\u0629").setPlaceholder("\u062D\u062F\u062F \u0645\u062F\u0629 \u063A\u064A\u0627\u0628\u0643 \u0648\u0638\u0631\u0648\u0641 \u0627\u0644\u0625\u062C\u0627\u0632\u0629 \u0628\u0627\u0644\u062A\u0641\u0635\u064A\u0644...").setRequired(true).setStyle(TextInputStyle.Paragraph);
            modal.addComponents(
              new ActionRowBuilder().addComponents(rInput)
            );
            await interaction.showModal(modal);
            return;
          }
          if (customId === "hr_apply_resignation") {
            if (!leaveConfig || !leaveConfig.enabled) {
              return interaction.reply({ content: "\u26A0\uFE0F \u062A\u0642\u062F\u064A\u0645 \u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0627\u062A \u0648\u0627\u0644\u0625\u062C\u0627\u0632\u0627\u062A \u0645\u0639\u0637\u0644 \u062D\u0627\u0644\u064A\u0627\u064B.", ephemeral: true });
            }
            const modal = new ModalBuilder().setCustomId("hr_resignation_modal").setTitle("\u062A\u0642\u062F\u064A\u0645 \u0637\u0644\u0628 \u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0629 \u0627\u0644\u0631\u0633\u0645\u064A\u0629 \u{1F6AA}");
            const rInput = new TextInputBuilder().setCustomId("resignation_reason").setLabel("\u0627\u0644\u0623\u0633\u0628\u0627\u0628 \u0627\u0644\u0641\u0639\u0627\u0644\u0629 \u0644\u062A\u0642\u062F\u064A\u0645 \u0637\u0644\u0628 \u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0629").setPlaceholder("\u064A\u0631\u062C\u0649 \u0643\u062A\u0627\u0628\u0629 \u0623\u0633\u0628\u0627\u0628 \u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0629 \u0648\u062A\u0648\u0636\u064A\u062D \u0631\u063A\u0628\u062A\u0643 \u0628\u0627\u0644\u062A\u0641\u0635\u064A\u0644...").setRequired(true).setStyle(TextInputStyle.Paragraph);
            modal.addComponents(
              new ActionRowBuilder().addComponents(rInput)
            );
            await interaction.showModal(modal);
            return;
          }
          if (customId.startsWith("hr_approve_") || customId.startsWith("hr_reject_")) {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
              return interaction.reply({ content: "\u274C \u0635\u0644\u0627\u062D\u064A\u0627\u062A\u0643 \u0636\u0639\u064A\u0641\u0629 \u0644\u062A\u0646\u0641\u064A\u0630 \u0627\u0644\u0645\u0639\u0627\u0647\u062F\u0629.", ephemeral: true });
            }
            await interaction.deferReply({ ephemeral: true });
            const isApprove = customId.startsWith("hr_approve_");
            let requestType = "leave";
            let userId = "";
            if (customId.includes("_leave_")) {
              requestType = "leave";
              userId = customId.replace(isApprove ? "hr_approve_leave_" : "hr_reject_leave_", "");
            } else if (customId.includes("_resignation_")) {
              requestType = "resignation";
              userId = customId.replace(isApprove ? "hr_approve_resignation_" : "hr_reject_resignation_", "");
            } else {
              userId = customId.replace(isApprove ? "hr_approve_" : "hr_reject_", "");
            }
            try {
              const target = await interaction.guild?.members.fetch(userId).catch(() => null);
              if (target) {
                let text = "";
                if (requestType === "leave") {
                  text = isApprove ? "\u{1F389} \u0646\u0648\u062F \u0625\u0639\u0644\u0627\u0645\u0643 \u0628\u0623\u0646\u0647 \u062A\u0645 **\u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0639\u0644\u0649 \u0637\u0644\u0628 \u0625\u062C\u0627\u0632\u062A\u0643** \u0627\u0644\u0625\u062F\u0627\u0631\u064A\u0629 \u0641\u064A \u0627\u0644\u0633\u064A\u0631\u0641\u0631 \u0628\u0646\u062C\u0627\u062D \u0648\u0627\u0644\u0627\u0639\u062A\u0645\u0627\u062F." : "\u26A0\uFE0F \u0646\u0648\u062F \u0625\u0639\u0644\u0627\u0645\u0643 \u0628\u0623\u0646\u0647 \u062A\u0645 **\u0627\u0644\u0627\u0639\u062A\u0631\u0627\u0636 \u0648\u0631\u0641\u0636 \u0637\u0644\u0628 \u0625\u062C\u0627\u0632\u062A\u0643** \u0627\u0644\u0625\u062F\u0627\u0631\u064A\u0629 \u0627\u0644\u0633\u0627\u0628\u0642\u0629 \u0646\u0638\u0631\u0627\u064B \u0644\u0644\u062D\u0627\u062C\u0629 \u0627\u0644\u0647\u0627\u0645\u0629 \u0644\u0644\u0639\u0645\u0644.";
                  if (isApprove && leaveConfig?.leaveRoleId) {
                    const role = interaction.guild?.roles.cache.get(leaveConfig.leaveRoleId) || interaction.guild?.roles.cache.find((r) => r.name.toLowerCase() === leaveConfig.leaveRoleId?.toLowerCase() || r.id === leaveConfig.leaveRoleId);
                    if (role) {
                      await target.roles.add(role).catch(() => {
                      });
                    }
                  }
                } else {
                  text = isApprove ? "\u{1F6AA} \u062A\u0645 **\u0627\u0644\u0645\u0648\u0627\u0641\u0642\u0629 \u0639\u0644\u0649 \u0637\u0644\u0628 \u0627\u0633\u062A\u0642\u0627\u0644\u062A\u0643 \u0631\u0633\u0645\u064A\u064B\u0627** \u0648\u0633\u062D\u0628 \u0643\u0627\u0641\u0629 \u0631\u062A\u0628\u0643 \u0648\u0635\u0644\u0627\u062D\u064A\u0627\u062A\u0643 \u0648\u062A\u0633\u0648\u064A\u0647 \u0645\u0633\u062A\u062D\u0642\u0627\u062A\u0643 \u0627\u0644\u0625\u062F\u0627\u0631\u064A\u0629. \u0646\u0634\u0643\u0631\u0643 \u0639\u0644\u0649 \u0641\u062A\u0631\u062A\u0643 \u0648\u062E\u062F\u0645\u062A\u0643." : "\u274C \u062A\u0645 **\u0631\u0641\u0636 \u0637\u0644\u0628 \u0627\u0633\u062A\u0642\u0627\u0644\u062A\u0643 \u0627\u0644\u0625\u062F\u0627\u0631\u064A\u0629**. \u064A\u0631\u062C\u0649 \u0645\u0631\u0627\u062C\u0639\u0629 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u0627\u0644\u0639\u0644\u064A\u0627 \u0644\u0644\u062A\u0641\u0627\u0647\u0645 \u0648\u062A\u0633\u0648\u064A\u0629 \u0627\u0644\u0623\u0648\u0636\u0627\u0639 \u0628\u0634\u0643\u0644 \u062F\u0627\u062E\u0644\u064A.";
                  if (isApprove && leaveConfig?.resignationRemoveRoleIds) {
                    const roleIds = leaveConfig.resignationRemoveRoleIds.split(",").map((id) => id.trim()).filter(Boolean);
                    for (const rId of roleIds) {
                      const role = interaction.guild?.roles.cache.get(rId) || interaction.guild?.roles.cache.find((r) => r.name.toLowerCase() === rId.toLowerCase() || r.id === rId);
                      if (role) {
                        await target.roles.remove(role).catch(() => {
                        });
                      }
                    }
                  }
                }
                await target.send({ content: text }).catch(() => {
                });
              }
              const orig = interaction.message.embeds[0];
              const updated = EmbedBuilder.from(orig).setTitle(orig.title + (isApprove ? " [\u0645\u0642\u0628\u0648\u0644\u0629 \u0625\u062F\u0627\u0631\u064A\u0627\u064B \u2705]" : " [\u0645\u0631\u0641\u0648\u0636\u0629 \u0625\u062F\u0627\u0631\u064A\u0627\u064B \u274C]")).setColor(isApprove ? 3066993 : 15158332).setFooter({ text: `\u0627\u0644\u0645\u0648\u0642\u0651\u0639: ${interaction.user.tag}` });
              await interaction.message.edit({ embeds: [updated], components: [] }).catch(() => {
              });
              await interaction.editReply({ content: "\u2705 \u062A\u0645 \u062A\u0648\u0642\u064A\u0639 \u0627\u0644\u0645\u0639\u0627\u0645\u0644\u0629 \u0628\u0627\u0644\u062E\u0627\u0635 \u0648\u0627\u0639\u062A\u0645\u0627\u062F\u0647\u0627 \u0628\u0646\u062C\u0627\u062D!" });
              addLiveBotLog(`HR petition (${requestType}) processed successfully [${isApprove ? "Approved" : "Rejected"}] for User UID: ${userId}`, "EVENT");
            } catch (err) {
              await interaction.editReply({ content: `\u274C \u0641\u0634\u0644 \u0627\u0644\u062A\u0633\u064A\u064A\u0631: ${err.message}` });
            }
            return;
          }
          if (customId.startsWith("staff_approve_") || customId.startsWith("staff_reject_")) {
            if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
              return interaction.reply({ content: "\u274C \u0644\u064A\u0633 \u0644\u062F\u064A\u0643 \u0627\u0644\u0623\u0642\u062F\u0645\u064A\u0629 \u0627\u0644\u0643\u0627\u0641\u064A\u0629 \u0644\u062A\u0642\u0631\u064A\u0631 \u0634\u0624\u0648\u0646 \u0627\u0644\u062A\u0639\u064A\u064A\u0646\u0627\u062A.", ephemeral: true });
            }
            await interaction.deferReply({ ephemeral: true });
            const isApprove = customId.startsWith("staff_approve_");
            const userId = customId.replace(isApprove ? "staff_approve_" : "staff_reject_", "");
            try {
              const target = await interaction.guild?.members.fetch(userId).catch(() => null);
              if (target) {
                const rule = isApprove ? staffApp.autoMessageOnApprove || "\u{1F389} Application Accepted!" : staffApp.autoMessageOnReject || "Thank you. App Rejected.";
                const text = rule.replace(/{user}/g, target.toString()).replace(/{username}/g, target.user.username);
                await target.send({ content: text }).catch(() => {
                });
                if (isApprove && staffApp?.approvedRoleId) {
                  const role = interaction.guild?.roles.cache.get(staffApp.approvedRoleId) || interaction.guild?.roles.cache.find((r) => r.name.toLowerCase() === staffApp.approvedRoleId?.toLowerCase() || r.id === staffApp.approvedRoleId);
                  if (role) {
                    await target.roles.add(role).catch(() => {
                    });
                  }
                }
              }
              const orig = interaction.message.embeds[0];
              const updated = EmbedBuilder.from(orig).setTitle(orig.title + (isApprove ? " [\u062A\u0645 \u0642\u0628\u0648\u0644 \u0627\u0644\u062A\u0648\u0638\u064A\u0641 \u2705]" : " [\u062A\u0645 \u0631\u0641\u0636 \u0627\u0644\u0637\u0644\u0628 \u274C]")).setColor(isApprove ? 3066993 : 15158332).setFooter({ text: `\u0627\u0644\u0639\u0645\u064A\u062F \u0627\u0644\u0645\u0633\u0624\u0648\u0644: ${interaction.user.tag}` });
              await interaction.message.edit({ embeds: [updated], components: [] }).catch(() => {
              });
              await interaction.editReply({ content: "\u2705 \u062A\u0645 \u062A\u0648\u0642\u064A\u0639 \u0648\u0627\u0633\u062A\u062F\u0639\u0627\u0621 \u0627\u0644\u0639\u0642\u062F \u0648\u0625\u0628\u0644\u0627\u063A \u0627\u0644\u0645\u062A\u0637\u0648\u0639 \u0628\u0627\u0644\u062E\u0627\u0635." });
              addLiveBotLog(`Staff Recruiting decision closed [${isApprove ? "Admitted" : "Dismissed"}] for user candidate UID: ${userId}`, "EVENT");
            } catch (err) {
              await interaction.editReply({ content: `\u274C \u0641\u0634\u0644 \u0627\u0644\u062A\u0648\u0638\u064A\u0641: ${err.message}` });
            }
            return;
          }
        }
        if (interaction.isStringSelectMenu()) {
          const { customId, values } = interaction;
          if (customId === "open_ticket_select") {
            await interaction.deferReply({ ephemeral: true });
            const chosenTypeId = values[0];
            const selectedType = ticket.ticketTypes?.find((t) => t.id === chosenTypeId);
            if (!selectedType) {
              return interaction.editReply({ content: "\u274C \u0639\u0630\u0631\u0627\u064B\u060C \u0644\u0645 \u0646\u062A\u0645\u0643\u0646 \u0645\u0646 \u062A\u062D\u062F\u064A\u062F \u0627\u0644\u0641\u0626\u0629 \u0623\u0648 \u0627\u0644\u0642\u0633\u0645 \u0627\u0644\u0645\u062E\u062A\u0627\u0631 \u0644\u0644\u062A\u0630\u0643\u0631\u0629." });
            }
            try {
              const roomName = `\u{1F3AB}-${selectedType.emoji || "\u062A\u0643\u062A"}-${selectedType.name.toLowerCase().replace(/\s+/g, "-")}-${interaction.user.username.toLowerCase()}`;
              const exists = interaction.guild?.channels.cache.find((c) => c.name === roomName);
              if (exists) {
                return interaction.editReply({ content: `\u26A0\uFE0F \u0644\u062F\u064A\u0643 \u062A\u0630\u0643\u0631\u0629 \u062F\u0639\u0645 \u0641\u0646\u064A \u0645\u0641\u062A\u0648\u062D\u0629 \u0628\u0627\u0644\u0641\u0639\u0644 \u0641\u064A \u0647\u0630\u0627 \u0627\u0644\u0642\u0633\u0645: ${exists}` });
              }
              const room = await interaction.guild?.channels.create({
                name: roomName,
                type: 0,
                // Text Channel
                permissionOverwrites: [
                  {
                    id: interaction.guild.id,
                    deny: [PermissionFlagsBits.ViewChannel]
                    // Hide for everyone
                  },
                  {
                    id: interaction.user.id,
                    allow: [
                      PermissionFlagsBits.ViewChannel,
                      PermissionFlagsBits.SendMessages,
                      PermissionFlagsBits.EmbedLinks,
                      PermissionFlagsBits.ReadMessageHistory
                    ]
                  }
                ]
              });
              const categoryPrefix = selectedType.ticketCategoryName || ticket?.ticketCategoryName || "\u062A\u0630\u0627\u0643\u0631 \u0627\u0644\u062F\u0639\u0645 Open Tickets";
              let cat = interaction.guild?.channels.cache.get(categoryPrefix);
              if (!cat) {
                cat = interaction.guild?.channels.cache.find((c) => c.name.toLowerCase().includes(categoryPrefix.toLowerCase()) && c.type === 4);
              }
              if (cat && room) {
                await room.setParent(cat.id).catch(() => {
                });
              }
              const closeRow = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId("close_ticket").setLabel("\u0625\u063A\u0644\u0627\u0642 \u0627\u0644\u062A\u0630\u0643\u0631\u0629 \u{1F512} Close Ticket").setStyle(ButtonStyle.Danger)
              );
              const welcomeText = selectedType.welcomeMessage || ticket?.welcomeMessage || "\u0633\u064A\u062A\u0648\u0627\u0635\u0644 \u0645\u0639\u0643 \u0643\u0627\u0628\u062A\u0646 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u0642\u0631\u064A\u0628\u0627\u064B \u0628\u0645\u062C\u0631\u062F \u062A\u0648\u0641\u0631\u0647. \u064A\u0631\u062C\u0649 \u062A\u0648\u0636\u064A\u062D \u0627\u0633\u062A\u0641\u0633\u0627\u0631\u0643.";
              const ticketEmbed = new EmbedBuilder().setTitle(`\u{1F3AB} \u062A\u0630\u0643\u0631\u0629 \u062C\u062F\u064A\u062F\u0629: ${selectedType.emoji || ""} ${selectedType.name}`).setDescription(`\u0645\u0631\u062D\u0628\u0627\u064B \u0628\u0643 \u064A\u0627 ${interaction.user}!

${welcomeText}`).setColor(3447003).setTimestamp();
              if (ticket?.botName) ticketEmbed.setFooter({ text: ticket.botName });
              if (room) {
                await room.send({
                  content: `${interaction.user} | @here`,
                  embeds: [ticketEmbed],
                  components: [closeRow]
                });
              }
              await interaction.editReply({ content: `\u2705 \u062A\u0645 \u0625\u0646\u0634\u0627\u0621 \u062A\u0630\u0643\u0631\u0629 \u0627\u0644\u062F\u0639\u0645 \u0627\u0644\u0641\u0646\u064A \u0627\u0644\u062E\u0627\u0635\u0629 \u0628\u0643 \u0628\u0646\u062C\u0627\u062D! \u062A\u0648\u062C\u0647 \u0625\u0644\u064A\u0647\u0627 \u0647\u0646\u0627: ${room}` });
              addLiveBotLog(`New privatized Support Channel ticket room opened for: ${interaction.user.tag} in section [${selectedType.name}]`, "EVENT");
            } catch (err) {
              await interaction.editReply({ content: `\u274C \u0644\u0645 \u064A\u0645\u0644\u0643 \u0627\u0644\u0628\u0648\u062A \u0635\u0644\u0627\u062D\u064A\u0627\u062A \u0643\u0627\u0641\u064A\u0629 \u0644\u0625\u0646\u0634\u0627\u0621 \u0648\u0625\u0639\u062F\u0627\u062F \u063A\u0631\u0641 \u0627\u0644\u062A\u0630\u0627\u0643\u0631! \u0627\u0644\u062E\u0637\u0623: ${err.message}` });
            }
            return;
          }
          if (customId === "select_rules_category" && rulesBot?.enabled) {
            await interaction.deferReply({ ephemeral: true });
            const catId = values[0];
            const cat = rulesBot.categories?.find((c) => c.id === catId);
            if (!cat) {
              return interaction.editReply({ content: "\u274C \u0627\u0644\u0642\u0633\u0645 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F." });
            }
            const lawsIntro = `\u{1F4DC} **\u0642\u0627\u0626\u0645\u0629 \u0627\u0644\u0642\u0648\u0627\u0646\u064A\u0646 \u0648\u0627\u0644\u0623\u0646\u0638\u0645\u0629 \u0627\u0644\u0631\u0633\u0645\u064A\u0629 \u062A\u062D\u062A \u0645\u0633\u0645\u0649 [ ${cat.name} ]:**

` + cat.rules.map((rule, index) => `**\u0627\u0644\u0628\u0646\u062F (${index + 1}):** ${rule}`).join("\n\n");
            const embed = new EmbedBuilder().setTitle(`${cat.icon || "\u{1F4DC}"} \u0644\u0627\u0626\u062D\u0629: ${cat.name}`).setDescription(lawsIntro || "\u0644\u0627 \u062A\u0648\u062C\u062F \u0628\u0646\u0648\u062F \u0645\u0636\u0627\u0641\u0629 \u0628\u062F\u0627\u062E\u0644 \u0647\u0630\u0647 \u0627\u0644\u0645\u062C\u0645\u0648\u0639\u0629 \u062D\u0627\u0644\u064A\u0627\u064B.").setColor(parseColor(rulesBot.embedColor, 10181046)).setTimestamp();
            if (rulesBot.botName) {
              embed.setFooter({ text: rulesBot.botName });
            }
            await interaction.editReply({ embeds: [embed] });
            return;
          }
        }
        if (interaction.type === 5) {
          const { customId } = interaction;
          if (customId === "staff_app_modal") {
            await interaction.deferReply({ ephemeral: true });
            try {
              const rQ = staffApp.questions || [];
              const answers = [];
              rQ.slice(0, 5).forEach((item, idx) => {
                answers.push({
                  q: item,
                  a: interaction.fields.getTextInputValue(`q_${idx}`) || "\u0628\u0644\u0627 \u0625\u062C\u0627\u0628\u0629"
                });
              });
              const embed = new EmbedBuilder().setTitle("\u26A1 \u0637\u0644\u0628 \u0639\u0636\u0648\u064A\u0629 \u062C\u062F\u064A\u062F \u0637\u0627\u0642\u0645 \u0627\u0644\u0625\u062F\u0627\u0631\u0629").setDescription(`\u062A\u0642\u062F\u0651\u0645 \u0627\u0644\u0633\u064A\u0631\u0629 \u0627\u0644\u0630\u0627\u062A\u064A\u0629 \u0628\u0648\u0627\u0633\u0637\u0629 \u0627\u0644\u0639\u0636\u0648: ${interaction.user} (${interaction.user.tag})
ID: \`${interaction.user.id}\``).setColor(3447003).setTimestamp();
              answers.forEach((ans, idx) => {
                embed.addFields({ name: `\u{1F4CC} ${idx + 1}. ${ans.q}`, value: ans.a });
              });
              const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`staff_approve_${interaction.user.id}`).setLabel("\u0642\u0628\u0648\u0644 \u0627\u0644\u062A\u0639\u064A\u064A\u0646 \u2705 Approve").setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(`staff_reject_${interaction.user.id}`).setLabel("\u0631\u0641\u0636 \u0627\u0644\u062A\u0639\u064A\u064A\u0646 \u274C Reject").setStyle(ButtonStyle.Danger)
              );
              let audit = null;
              if (staffApp?.reviewChannelId) {
                audit = interaction.guild?.channels.cache.get(staffApp.reviewChannelId);
              }
              if (!audit) {
                audit = interaction.guild?.channels.cache.find((c) => c.name.toLowerCase().includes("\u062A\u0642\u062F\u064A\u0645\u0627\u062A") || c.name.toLowerCase().includes("staff"));
              }
              if (!audit) {
                audit = interaction.guild?.channels.cache.find((c) => c.type === 0);
              }
              if (audit) {
                await audit.send({ embeds: [embed], components: [row] });
              }
              await interaction.editReply({ content: "\u2705 \u062A\u0645 \u062A\u0633\u064A\u064A\u0631 \u0637\u0644\u0628 \u062A\u0642\u062F\u064A\u0645\u0643 \u0628\u0646\u062C\u0627\u062D! \u0633\u064A\u062A\u0645 \u0645\u0631\u0627\u062C\u0639\u062A\u0647 \u0645\u0646 \u0642\u0628\u0644 \u0627\u0644\u0627\u0633\u062A\u062E\u0628\u0627\u0631\u0627\u062A \u0648\u0639\u0645\u062F\u0627\u0621 \u0627\u0644\u0633\u064A\u0631\u0641\u0631 \u0648\u0625\u0628\u0644\u0627\u063A\u0643 \u0628\u0627\u0644\u0646\u064A\u0627\u0628\u0629 \u0641\u064A \u0623\u0642\u0631\u0628 \u0648\u0642\u062A." });
              addLiveBotLog(`Staff Recruiting questionnaire answers captured for applicant: ${interaction.user.tag}`, "EVENT");
            } catch (err) {
              await interaction.editReply({ content: `\u274C \u0639\u0630\u0631\u0627\u064B \u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0639\u0645\u0644\u064A\u0629 \u0627\u0644\u062A\u0633\u0644\u064A\u0645: ${err.message}` });
            }
            return;
          }
          if (customId === "submit_suggestion_modal") {
            await interaction.deferReply({ ephemeral: true });
            try {
              const text = interaction.fields.getTextInputValue("suggestion_text_input");
              if (!text || text.trim().length === 0) {
                return interaction.editReply({ content: "\u274C \u0644\u0627 \u064A\u0645\u0643\u0646 \u0625\u0631\u0633\u0627\u0644 \u0627\u0642\u062A\u0631\u0627\u062D \u0641\u0627\u0631\u063A." });
              }
              const suggestEmbed = new EmbedBuilder().setTitle("\u{1F4A1} \u0627\u0642\u062A\u0631\u0627\u062D \u062C\u062F\u064A\u062F | New Suggestion").setDescription(text).setColor(parseColor(suggestion.embedColor, 15859727)).setTimestamp();
              if (suggestion.anonymous) {
                suggestEmbed.setAuthor({ name: "\u0639\u0636\u0648 \u0645\u0633\u0627\u0647\u0645 | Anonymous Member" });
              } else {
                suggestEmbed.setAuthor({
                  name: interaction.user.tag,
                  iconURL: interaction.user.displayAvatarURL()
                });
              }
              suggestEmbed.setFooter({ text: suggestion.botName || "Suggestions Bot" });
              if (suggestion.bannerUrl) {
                const cleanedBanner = suggestion.bannerUrl.trim();
                if (cleanedBanner.startsWith("http://") || cleanedBanner.startsWith("https://")) {
                  suggestEmbed.setImage(cleanedBanner);
                }
              }
              let targetChannel = null;
              if (suggestion?.channelId) {
                const rawInput = suggestion.channelId.toString().trim();
                const matchDigits = rawInput.match(/\d+/);
                const cleanSugId = matchDigits ? matchDigits[0] : rawInput;
                targetChannel = interaction.guild?.channels.cache.get(cleanSugId);
                if (!targetChannel) {
                  targetChannel = interaction.guild?.channels.cache.find(
                    (c) => c.id === cleanSugId || c.name.toLowerCase() === cleanSugId.toLowerCase() || c.name.toLowerCase().includes(cleanSugId.toLowerCase())
                  );
                }
              }
              if (!targetChannel) {
                targetChannel = interaction.channel;
              }
              const sentMsg = await targetChannel.send({ embeds: [suggestEmbed] });
              addLiveBotLog(`Generated fresh suggestion embed from ${suggestion.anonymous ? "Anonymous" : interaction.user.tag} in channel ${targetChannel.name || "Current Channel"}.`, "EVENT");
              if (suggestion.autoReact) {
                await sentMsg.react("\u{1F44D}").catch(() => {
                });
                await sentMsg.react("\u{1F44E}").catch(() => {
                });
              }
              if (!suggestion.suggestionsList) suggestion.suggestionsList = [];
              suggestion.suggestionsList.push({
                id: crypto.randomUUID(),
                username: interaction.user.tag,
                userId: interaction.user.id,
                text,
                votesUp: 0,
                votesDown: 0,
                status: "pending",
                timestamp: (/* @__PURE__ */ new Date()).toLocaleTimeString()
              });
              await interaction.editReply({ content: `\u2705 \u062A\u0645 \u062A\u0642\u062F\u064A\u0645 \u0627\u0642\u062A\u0631\u0627\u062D\u0643 \u0628\u0646\u062C\u0627\u062D \u0641\u064A \u0642\u0646\u0627\u0629 ${targetChannel}!` });
            } catch (err) {
              await interaction.editReply({ content: `\u274C \u0639\u0630\u0631\u0627\u064B \u0644\u0645 \u062A\u0643\u062A\u0645\u0644 \u0639\u0645\u0644\u064A\u0629 \u062A\u0642\u062F\u064A\u0645 \u0627\u0644\u0627\u0642\u062A\u0631\u0627\u062D: ${err.message}` });
            }
            return;
          }
          if (customId === "hr_leave_modal") {
            await interaction.deferReply({ ephemeral: true });
            try {
              const leaveReason = interaction.fields.getTextInputValue("leave_reason");
              const embed = new EmbedBuilder().setTitle("\u{1F334} \u0637\u0644\u0628 \u0625\u062C\u0627\u0632\u0629 \u0625\u062F\u0627\u0631\u064A\u0629 \u0645\u0624\u0642\u062A\u0629 \u062C\u062F\u064A\u062F").setDescription(`\u0642\u062F\u0651\u0645 \u0628\u0648\u0627\u0633\u0637\u0629 \u0627\u0644\u0645\u0648\u0638\u0641 \u0627\u0644\u0625\u062F\u0627\u0631\u064A: ${interaction.user} (${interaction.user.tag})`).setColor(3447003).addFields(
                { name: "\u{1F3F7}\uFE0F \u0646\u0648\u0639 \u0627\u0644\u062A\u0645\u0627\u0633", value: "\u0625\u062C\u0627\u0632\u0629 \u0645\u0624\u0642\u062A\u0629 \u{1F334}", inline: true },
                { name: "\u{1F4DD} \u0634\u0631\u062D \u0627\u0644\u0623\u0633\u0628\u0627\u0628 \u0648\u0627\u0644\u0645\u062F\u0629", value: leaveReason || "\u063A\u064A\u0631 \u0645\u062D\u062F\u062F", inline: false }
              ).setTimestamp();
              const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`hr_approve_leave_${interaction.user.id}`).setLabel("\u0645\u0648\u0627\u0641\u0642 \u0639\u0644\u064A\u0647\u0627 \u2705 Accept").setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(`hr_reject_leave_${interaction.user.id}`).setLabel("\u0645\u0631\u0641\u0648\u0636\u0629 \u274C Dismiss").setStyle(ButtonStyle.Danger)
              );
              let hrLogs = null;
              if (leaveConfig?.reviewChannelId) {
                hrLogs = interaction.guild?.channels.cache.get(leaveConfig.reviewChannelId);
              }
              if (!hrLogs) {
                hrLogs = interaction.guild?.channels.cache.find((c) => c.name.includes("\u0625\u062C\u0627\u0632\u0629") || c.name.includes("hr"));
              }
              if (!hrLogs) {
                hrLogs = interaction.guild?.channels.cache.find((c) => c.type === 0);
              }
              if (hrLogs) {
                await hrLogs.send({ embeds: [embed], components: [row] });
              }
              await interaction.editReply({ content: "\u2705 \u062A\u0645 \u0625\u062D\u0627\u0644\u0629 \u0637\u0644\u0628 \u0627\u0644\u0625\u062C\u0627\u0632\u0629 \u0627\u0644\u062E\u0627\u0635 \u0628\u0643 \u0644\u062C\u0647\u0627\u0632 \u0627\u0644\u0645\u0648\u0627\u0631\u062F \u0627\u0644\u0628\u0634\u0631\u064A\u0629 \u0628\u0646\u062C\u0627\u062D \u0648\u0645\u0631\u0627\u062C\u0639\u062A\u0647 \u062C\u0627\u0631\u064A\u0629!" });
              addLiveBotLog(`Employee HR Leave request submission dispatched: ${interaction.user.tag}`, "EVENT");
            } catch (err) {
              await interaction.editReply({ content: `\u274C \u0639\u0637\u0644 \u0641\u064A \u0627\u0644\u0628\u062B: ${err.message}` });
            }
            return;
          }
          if (customId === "hr_resignation_modal") {
            await interaction.deferReply({ ephemeral: true });
            try {
              const resignReason = interaction.fields.getTextInputValue("resignation_reason");
              const embed = new EmbedBuilder().setTitle("\u{1F6AA} \u0637\u0644\u0628 \u0627\u0633\u062A\u0642\u0627\u0644\u0629 \u0625\u062F\u0627\u0631\u064A\u0629 \u0631\u0633\u0645\u064A\u0629 \u062C\u062F\u064A\u062F").setDescription(`\u0642\u062F\u0651\u0645 \u0628\u0648\u0627\u0633\u0637\u0629 \u0627\u0644\u0645\u0648\u0638\u0641 \u0627\u0644\u0625\u062F\u0627\u0631\u064A: ${interaction.user} (${interaction.user.tag})`).setColor(15158332).addFields(
                { name: "\u{1F3F7}\uFE0F \u0646\u0648\u0639 \u0627\u0644\u062A\u0645\u0627\u0633", value: "\u0627\u0633\u062A\u0642\u0627\u0644\u0629 \u0631\u0633\u0645\u064A\u0629 \u{1F6AA}", inline: true },
                { name: "\u{1F4DD} \u0634\u0631\u062D \u0627\u0644\u0623\u0633\u0628\u0627\u0628 \u0648\u0627\u0644\u0627\u0644\u062A\u0632\u0627\u0645 \u0628\u0627\u0644\u062A\u0633\u0644\u064A\u0645", value: resignReason || "\u063A\u064A\u0631 \u0645\u062D\u062F\u062F", inline: false }
              ).setTimestamp();
              const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId(`hr_approve_resignation_${interaction.user.id}`).setLabel("\u0645\u0648\u0627\u0641\u0642\u0629 \u0648\u0627\u0639\u062A\u0645\u0627\u062F \u0648\u0628\u062F\u0621 \u0633\u062D\u0628 \u0627\u0644\u0631\u062A\u0628 \u{1F6AA} Approve & Demote").setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(`hr_reject_resignation_${interaction.user.id}`).setLabel("\u0645\u0631\u0641\u0648\u0636\u0629 \u274C Dismiss").setStyle(ButtonStyle.Danger)
              );
              let hrLogs = null;
              if (leaveConfig?.reviewChannelId) {
                hrLogs = interaction.guild?.channels.cache.get(leaveConfig.reviewChannelId);
              }
              if (!hrLogs) {
                hrLogs = interaction.guild?.channels.cache.find((c) => c.name.includes("\u0625\u062C\u0627\u0632\u0629") || c.name.includes("hr"));
              }
              if (!hrLogs) {
                hrLogs = interaction.guild?.channels.cache.find((c) => c.type === 0);
              }
              if (hrLogs) {
                await hrLogs.send({ embeds: [embed], components: [row] });
              }
              await interaction.editReply({ content: "\u2705 \u062A\u0645 \u0625\u062D\u0627\u0644\u0629 \u0637\u0644\u0628 \u0627\u0644\u0627\u0633\u062A\u0642\u0627\u0644\u0629 \u0627\u0644\u062E\u0627\u0635 \u0628\u0643 \u0644\u0644\u0625\u062F\u0627\u0631\u0629 \u0627\u0644\u0639\u0644\u064A\u0627 \u0644\u0644\u0645\u0631\u0627\u062C\u0639\u0629 \u0648\u0633\u062D\u0628 \u0627\u0644\u062A\u0643\u0627\u0644\u064A\u0641." });
              addLiveBotLog(`Employee HR Resignation request submission dispatched: ${interaction.user.tag}`, "EVENT");
            } catch (err) {
              await interaction.editReply({ content: `\u274C \u0639\u0637\u0644 \u0641\u064A \u0627\u0644\u0628\u062B: ${err.message}` });
            }
            return;
          }
        }
      } catch (err) {
        addLiveBotLog(`Exception in interaction handler: ${err.message || err}`, "ERROR");
        console.error("Interaction runtime failure:", err);
      }
    });
    await client.login(token);
    activeDiscordClient = client;
  } catch (err) {
    activeDiscordBotStatus = "error";
    activeDiscordBotError = err.message || "Unknown Connection Failure";
    addLiveBotLog(`Connection handshake failure! ${err.message}`, "ERROR");
  }
}
var SUBS_FILE = import_path.default.join(process.cwd(), "subscriptions.json");
function loadSubscriptions() {
  if (!import_fs.default.existsSync(SUBS_FILE)) {
    const defaultData = {
      masterCode: "ADMIN-70-VIP-MEMBERSHIP",
      keys: [
        {
          key: "LIFETIME-MASTER-PAPY615",
          duration: "Lifetime",
          status: "unused",
          createdAt: (/* @__PURE__ */ new Date()).toISOString(),
          note: "Master Custom Lifetime Key"
        },
        {
          key: "DISCORD-30DAYS-TEST",
          duration: "30 Days",
          status: "unused",
          createdAt: (/* @__PURE__ */ new Date()).toISOString(),
          note: "Trial Starter Key"
        }
      ]
    };
    import_fs.default.writeFileSync(SUBS_FILE, JSON.stringify(defaultData, null, 2), "utf-8");
    return defaultData;
  }
  try {
    const raw = import_fs.default.readFileSync(SUBS_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error("Error reading subscriptions.json", err);
    return { masterCode: "ADMIN-70-VIP-MEMBERSHIP", keys: [] };
  }
}
function saveSubscriptions(data) {
  try {
    import_fs.default.writeFileSync(SUBS_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error("Error writing subscriptions.json", err);
  }
}
async function startServer() {
  const app = (0, import_express.default)();
  app.use(import_express.default.json());
  const PORT = 3e3;
  app.post("/api/bot/chat", async (req, res) => {
    try {
      const { message, botName, personality, history } = req.body;
      const client = getGeminiClient();
      if (!client) {
        const fallbackReplies = [
          `beep boop! I am ${botName || "Discord Bot"}. I heard you say: "${message}". Please configure your GEMINI_API_KEY in the Settings panel to enable real-time artificial intelligence dialogues!`,
          `Hello! I'm acting under my "${personality || "Default"}" programming. To ignite my fully independent AI synapses, link your Gemini API key in AI Studio.`,
          `Processing command... \u{1F916} System intact! Direct integrations can be enabled securely through your workspace's Settings menu.`
        ];
        const randomReply = fallbackReplies[Math.floor(Math.random() * fallbackReplies.length)];
        return res.json({ reply: randomReply, isSimulated: true });
      }
      const systemInstruction = `You are simulated as an active Discord Bot named "${botName || "DevBot"}". 
Your custom profile/personality is: "${personality || "A helpful assistant bot inside a Discord server"}".
Respond in a friendly, conversational, authentic Discord user/bot tone. Use Discord Markdown highlights occasionally (e.g. **bold**, *italics*, \`code\` blocks, or bullet points). Keep your responses concise, engaging, and usually under 120 words to fit beautifully into a Discord chat screen. Do not prefix your messages with "[Bot]" or "Bot:"; just output your response directly.`;
      const contents = (history || []).map((h) => ({
        role: h.role,
        parts: [{ text: h.text }]
      }));
      contents.push({
        role: "user",
        parts: [{ text: message }]
      });
      const response = await client.models.generateContent({
        model: "gemini-3.5-flash",
        contents,
        config: {
          systemInstruction,
          temperature: 0.82,
          maxOutputTokens: 500
        }
      });
      const replyText = response.text || `I received your transmission, but my output parser returned empty text. Let's try again!`;
      res.json({ reply: replyText, isSimulated: false });
    } catch (error) {
      console.error("Gemini Error:", error);
      res.status(500).json({
        error: "Internal failure processing Gemini reasoning",
        message: error.message || "Unknown error"
      });
    }
  });
  app.get("/api/bot/live-status", (req, res) => {
    if (activeDiscordClient && activeDiscordBotStatus === "online") {
      try {
        activeDiscordBotConfig = {
          tag: activeDiscordClient.user?.tag || "Bot#0000",
          avatar: activeDiscordClient.user?.displayAvatarURL({ forceStatic: true }),
          guildsCount: activeDiscordClient.guilds.cache.size,
          latency: activeDiscordClient.ws.ping
        };
      } catch (err) {
      }
    }
    res.json({
      status: activeDiscordBotStatus,
      error: activeDiscordBotError,
      botUser: activeDiscordBotConfig,
      logs: activeDiscordBotLogs
    });
  });
  app.post("/api/bot/live-start", async (req, res) => {
    const {
      token,
      clientId,
      subscriptionKey,
      config,
      commands,
      welcome,
      ticket,
      staffApp,
      security,
      rulesBot,
      leaveConfig,
      suggestion,
      report,
      warning,
      autoResponse,
      giveaway,
      levelConfig,
      reactionRoles,
      voiceStats
    } = req.body;
    if (!token || !clientId) {
      return res.status(400).json({ status: "error", message: "Token and Client ID are required params." });
    }
    const cleanKey = (subscriptionKey || "").toString().trim().toUpperCase();
    if (!cleanKey) {
      return res.status(403).json({ status: "error", message: "\u064A\u062C\u0628 \u0625\u062F\u062E\u0627\u0644 \u0643\u0648\u062F \u0627\u0634\u062A\u0631\u0627\u0643 \u0646\u0634\u0637 \u0644\u062A\u0641\u0639\u064A\u0644\u0647 \u0648\u0627\u0633\u062A\u0636\u0627\u0641\u062A\u0647 \u0623\u0648\u0646\u0644\u0627\u064A\u0646!" });
    }
    const subData = loadSubscriptions();
    const foundKey = subData.keys.find((k) => k.key.toUpperCase() === cleanKey);
    if (!foundKey) {
      return res.status(403).json({ status: "error", message: "\u0643\u0648\u062F \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643 \u0627\u0644\u0645\u064F\u062F\u062E\u0644 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D \u0623\u0648 \u063A\u064A\u0631 \u0645\u062A\u0648\u0627\u062C\u062F \u0628\u0633\u062C\u0644\u0627\u062A \u0627\u0644\u0627\u0633\u062A\u0636\u0627\u0641\u0629!" });
    }
    if (foundKey.status === "expired") {
      return res.status(403).json({ status: "error", message: "\u0643\u0648\u062F \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643 \u0647\u0630\u0627 \u0627\u0646\u062A\u0647\u062A \u0635\u0644\u0627\u062D\u064A\u0629 \u0625\u064A\u062C\u0627\u0631\u0647 \u0628\u0627\u0644\u0641\u0639\u0644!" });
    }
    if (foundKey.status === "active" && foundKey.expiresAt && foundKey.expiresAt !== "lifetime") {
      const expDate = new Date(foundKey.expiresAt);
      if (expDate.getTime() < Date.now()) {
        foundKey.status = "expired";
        saveSubscriptions(subData);
        return res.status(403).json({ status: "error", message: "\u0643\u0648\u062F \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643 \u0645\u0646\u062A\u0647\u064A \u0627\u0644\u0635\u0644\u0627\u062D\u064A\u0629!" });
      }
    }
    if (foundKey.status === "unused") {
      foundKey.status = "active";
      foundKey.activatedAt = (/* @__PURE__ */ new Date()).toISOString();
      foundKey.clientId = clientId;
      if (foundKey.duration === "Lifetime") {
        foundKey.expiresAt = "lifetime";
      } else {
        const days = parseInt(foundKey.duration) || 30;
        const exp = /* @__PURE__ */ new Date();
        exp.setDate(exp.getDate() + days);
        foundKey.expiresAt = exp.toISOString();
      }
      saveSubscriptions(subData);
    }
    startDiscordBot(token, clientId, req.body);
    res.json({ status: "logging_in", message: "Bot handshake connection sequence initiated." });
  });
  app.post("/api/bot/live-stop", async (req, res) => {
    await stopDiscordBot();
    res.json({ status: "offline", message: "Live bot connection closed safely." });
  });
  app.post("/api/bot/live-clear-logs", (req, res) => {
    activeDiscordBotLogs = [];
    res.json({ status: "ok" });
  });
  const ALL_SYSTEM_MODULES = [
    "welcome",
    "ticket",
    "staff",
    "security",
    "suggestions",
    "reports",
    "warnings",
    "auto-responses",
    "giveaways",
    "rules-bot",
    "leave-resignation",
    "levels",
    "reaction-roles",
    "voice-stats"
  ];
  app.get("/api/subscription/validate", (req, res) => {
    const { key } = req.query;
    if (!key) {
      return res.status(400).json({ valid: false, message: "\u0627\u0644\u0643\u0648\u062F \u0645\u0637\u0644\u0648\u0628" });
    }
    const subData = loadSubscriptions();
    const cleanKey = key.toString().trim().toUpperCase();
    const found = subData.keys.find((k) => k.key.toUpperCase() === cleanKey);
    if (!found) {
      return res.json({ valid: false, message: "\u0643\u0648\u062F \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u063A\u064A\u0631 \u0635\u0627\u0644\u062D \u0623\u0648 \u063A\u064A\u0631 \u0645\u0648\u062C\u0648\u062F!" });
    }
    if (found.status === "active" && found.expiresAt && found.expiresAt !== "lifetime") {
      const expDate = new Date(found.expiresAt);
      if (expDate.getTime() < Date.now()) {
        found.status = "expired";
        saveSubscriptions(subData);
      }
    }
    if (found.status === "expired") {
      return res.json({ valid: false, status: "expired", message: "\u0643\u0648\u062F \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u0647\u0630\u0627 \u0627\u0646\u062A\u0647\u0649 \u0627\u0634\u062A\u0631\u0627\u0643\u0647!" });
    }
    return res.json({
      valid: true,
      key: found.key,
      duration: found.duration,
      status: found.status,
      activatedAt: found.activatedAt,
      expiresAt: found.expiresAt,
      clientId: found.clientId,
      note: found.note,
      allowedModules: found.allowedModules || ALL_SYSTEM_MODULES
    });
  });
  app.post("/api/subscription/activate", (req, res) => {
    const { key, clientId } = req.body;
    if (!key) {
      return res.status(400).json({ status: "error", message: "\u0627\u0644\u0631\u062C\u0627\u0621 \u0625\u062F\u062E\u0627\u0644 \u0643\u0648\u062F \u0627\u0644\u062A\u0641\u0639\u064A\u0644" });
    }
    const subData = loadSubscriptions();
    const cleanKey = key.toString().trim().toUpperCase();
    const index = subData.keys.findIndex((k) => k.key.toUpperCase() === cleanKey);
    if (index === -1) {
      return res.status(404).json({ status: "error", message: "\u0643\u0648\u062F \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D!" });
    }
    const found = subData.keys[index];
    if (found.status === "expired") {
      return res.status(400).json({ status: "error", message: "\u0643\u0648\u062F \u0627\u0644\u062A\u0641\u0639\u064A\u0644 \u0647\u0630\u0627 \u0645\u0646\u062A\u0647\u064A \u0627\u0644\u0635\u0644\u0627\u062D\u064A\u0629 \u0628\u0627\u0644\u0641\u0639\u0644!" });
    }
    if (found.status === "active") {
      return res.json({
        status: "success",
        message: "\u0647\u0630\u0627 \u0627\u0644\u0643\u0648\u062F \u0645\u0641\u0639\u0644 \u0648\u0646\u0634\u0637 \u0628\u0627\u0644\u0641\u0639\u0644!",
        data: {
          ...found,
          allowedModules: found.allowedModules || ALL_SYSTEM_MODULES
        }
      });
    }
    found.status = "active";
    found.activatedAt = (/* @__PURE__ */ new Date()).toISOString();
    found.clientId = clientId || null;
    if (found.duration === "Lifetime") {
      found.expiresAt = "lifetime";
    } else {
      const days = parseInt(found.duration) || 30;
      const expDate = /* @__PURE__ */ new Date();
      expDate.setDate(expDate.getDate() + days);
      found.expiresAt = expDate.toISOString();
    }
    subData.keys[index] = found;
    saveSubscriptions(subData);
    return res.json({
      status: "success",
      message: `\u062A\u0645 \u062A\u0641\u0639\u064A\u0644 \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643 \u0628\u0646\u062C\u0627\u062D \u0644\u0645\u062F\u0629 (${found.duration})!`,
      data: {
        ...found,
        allowedModules: found.allowedModules || ALL_SYSTEM_MODULES
      }
    });
  });
  app.post("/api/subscription/admin/login", (req, res) => {
    const { code } = req.body;
    if (!code) {
      return res.status(400).json({ success: false, message: "\u0631\u0645\u0632 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u0645\u0637\u0644\u0648\u0628" });
    }
    const subData = loadSubscriptions();
    if (code.toString().trim() === subData.masterCode) {
      return res.json({ success: true, message: "\u062A\u0645 \u062A\u0633\u062C\u064A\u0644 \u0627\u0644\u062F\u062E\u0648\u0644 \u0643\u0645\u0633\u0624\u0648\u0644 \u0628\u0646\u062C\u0627\u062D" });
    }
    return res.status(401).json({ success: false, message: "\u0631\u0645\u0632 \u0627\u0644\u0625\u062F\u0627\u0631\u0629 \u063A\u064A\u0631 \u0635\u062D\u064A\u062D!" });
  });
  app.post("/api/subscription/admin/keys", (req, res) => {
    const { adminCode } = req.body;
    const subData = loadSubscriptions();
    if (!adminCode || adminCode.toString().trim() !== subData.masterCode) {
      return res.status(403).json({ status: "error", message: "\u063A\u064A\u0631 \u0645\u0635\u0631\u062D \u0644\u0643 \u0628\u0627\u0633\u062A\u0639\u0631\u0627\u0636 \u0627\u0644\u0645\u0641\u0627\u062A\u064A\u062D!" });
    }
    let changed = false;
    subData.keys.forEach((key) => {
      if (key.status === "active" && key.expiresAt && key.expiresAt !== "lifetime") {
        const expDate = new Date(key.expiresAt);
        if (expDate.getTime() < Date.now()) {
          key.status = "expired";
          changed = true;
        }
      }
    });
    if (changed) {
      saveSubscriptions(subData);
    }
    const mappedKeys = subData.keys.map((k) => ({
      ...k,
      allowedModules: k.allowedModules || ALL_SYSTEM_MODULES
    }));
    return res.json({
      masterCode: subData.masterCode,
      keys: mappedKeys
    });
  });
  app.post("/api/subscription/admin/generate", (req, res) => {
    const { adminCode, count, duration, note, allowedModules } = req.body;
    const subData = loadSubscriptions();
    if (!adminCode || adminCode.toString().trim() !== subData.masterCode) {
      return res.status(403).json({ status: "error", message: "\u063A\u064A\u0631 \u0645\u0635\u0631\u062D \u0644\u0643 \u0628\u062A\u0648\u0644\u064A\u062F \u0645\u0641\u0627\u062A\u064A\u062D!" });
    }
    const numCount = parseInt(count) || 1;
    const selectedDuration = duration || "30 Days";
    const keyNote = note || "Generated Key";
    const modulesToAllow = Array.isArray(allowedModules) ? allowedModules : ALL_SYSTEM_MODULES;
    const generated = [];
    for (let i = 0; i < numCount; i++) {
      const rWord = () => Math.random().toString(36).substring(2, 6).toUpperCase();
      const generatedKey = `LIC-${rWord()}-${rWord()}-${rWord()}`;
      const newKeyObj = {
        key: generatedKey,
        duration: selectedDuration,
        status: "unused",
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        note: keyNote,
        allowedModules: modulesToAllow
      };
      subData.keys.push(newKeyObj);
      generated.push(newKeyObj);
    }
    saveSubscriptions(subData);
    return res.json({
      status: "success",
      message: `\u062A\u0645 \u062A\u0648\u0644\u064A\u062F \u0639\u062F\u062F ${numCount} \u0645\u0646 \u0627\u0644\u0623\u0643\u0648\u0627\u062F \u0628\u0646\u062C\u0627\u062D.`,
      keys: generated
    });
  });
  app.post("/api/subscription/admin/delete", (req, res) => {
    const { adminCode, keyToDelete } = req.body;
    const subData = loadSubscriptions();
    if (!adminCode || adminCode.toString().trim() !== subData.masterCode) {
      return res.status(403).json({ status: "error", message: "\u063A\u064A\u0631 \u0645\u0635\u0631\u062D \u0644\u0643 \u0628\u062D\u0630\u0641 \u0627\u0644\u0645\u0641\u0627\u062A\u064A\u062D!" });
    }
    const filtered = subData.keys.filter((k) => k.key.toUpperCase() !== keyToDelete.toString().trim().toUpperCase());
    if (filtered.length === subData.keys.length) {
      return res.status(404).json({ status: "error", message: "\u0644\u0645 \u064A\u062A\u0645 \u0627\u0644\u0639\u062B\u0648\u0631 \u0639\u0644\u0649 \u0627\u0644\u0645\u0641\u062A\u0627\u062D \u0627\u0644\u0645\u0637\u0644\u0648\u0628 \u062A\u062F\u0645\u064A\u0631\u0647" });
    }
    subData.keys = filtered;
    saveSubscriptions(subData);
    return res.json({
      status: "success",
      message: "\u062A\u0645 \u062A\u062F\u0645\u064A\u0631 \u0648\u062D\u0630\u0641 \u0643\u0648\u062F \u0627\u0644\u0627\u0634\u062A\u0631\u0627\u0643 \u0647\u0630\u0627 \u0628\u0646\u062C\u0627\u062D \u0645\u0646 \u0642\u0627\u0639\u062F\u0629 \u0627\u0644\u0628\u064A\u0627\u0646\u0627\u062A!"
    });
  });
  if (process.env.NODE_ENV !== "production") {
    const vite = await (0, import_vite.createServer)({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = import_path.default.join(process.cwd(), "dist");
    app.use(import_express.default.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(import_path.default.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}
startServer();
//# sourceMappingURL=server.cjs.map
