import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";

// Global process exception/rejection safety fallback to keep the bot server running
process.on('unhandledRejection', (reason, promise) => {
  console.error('[CRITICAL-WARN] Unhandled Rejection at promise:', promise, 'reason:', reason);
});
process.on('uncaughtException', (error) => {
  console.error('[CRITICAL-WARN] Uncaught Exception thrown:', error);
});

let aiInstance: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  if (!aiInstance) {
    const key = process.env.GEMINI_API_KEY;
    if (key && key !== "MY_GEMINI_API_KEY" && key.trim() !== "") {
      aiInstance = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          }
        }
      });
    }
  }
  return aiInstance;
}

// ============================================
// LIVE DISCORD BOT HOST STATE CONTROLLER
// ============================================
let activeDiscordClient: any = null;
let activeDiscordBotConfig: any = null;
let activeDiscordBotStatus: 'offline' | 'logging_in' | 'online' | 'error' = 'offline';
let activeDiscordBotError: string | null = null;
let activeDiscordBotLogs: string[] = [];

function addLiveBotLog(message: string, level: 'READY' | 'ERROR' | 'SETUP' | 'EVENT' | 'AUTOMOD' | 'COMMAND' | 'INFO' = 'INFO') {
  const time = new Date().toLocaleTimeString();
  const logLine = `[${time}] ${level === 'INFO' ? '' : `[${level}] `}${message}`;
  activeDiscordBotLogs.push(logLine);
  
  // Keep last 150 items to optimize memory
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
    } catch (err: any) {
      console.error("Destroy Discord Bot Client Error:", err);
    }
    activeDiscordClient = null;
  }
  activeDiscordBotStatus = 'offline';
}

async function startDiscordBot(token: string, clientId: string, botPayload: any) {
  // Destructure payloads from request body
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

  const parseColor = (colorValue: any, defaultVal: number = 3447003): number => {
    if (!colorValue) return defaultVal;
    if (typeof colorValue === 'number') return colorValue;
    const cleaned = colorValue.toString().replace(/[^0-9a-fA-F]/g, '');
    if (!cleaned) return defaultVal;
    const parsed = parseInt(cleaned, 16);
    return isNaN(parsed) ? defaultVal : parsed;
  };
  
  // Stop existing first
  await stopDiscordBot();
  
  activeDiscordBotStatus = 'logging_in';
  activeDiscordBotError = null;
  addLiveBotLog(`Start request initiated for Bot Profile: ${config?.name || "SystemAI"}.`, 'INFO');
  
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

    // 1. Publish commands first to Discord global router
    addLiveBotLog("Compiling and packaging slash command manifests for Discord Gateway API...", "SETUP");
    const deployList: any[] = [];
    
    // Core user-custom slash commands
    for (const cmd of (commands || [])) {
      if (cmd.type === 'slash') {
        const cleanName = cmd.trigger.replace('/', '').toLowerCase().trim();
        deployList.push({
          name: cleanName,
          description: cmd.description || "Custom interactive command"
        });
      }
    }

    // Include interactive system slash commands if they are toggled as active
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

    const rest = new REST({ version: '10' }).setToken(token);
    addLiveBotLog(`Pushing ${deployList.length} slash commands registering to Discord API...`, "SETUP");
    
    await rest.put(
      Routes.applicationCommands(clientId),
      { body: deployList }
    );
    addLiveBotLog("Slash commands registered successfully with Discord global API scope!", "SETUP");

    // 2. Initialize the Client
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

    // Capture connection/socket and API failures without crashing
    client.on('error', (error: any) => {
      addLiveBotLog(`Discord connection or API request error: ${error.message || error}`, 'ERROR');
      console.error('Discord client error:', error);
    });

    // Keep cache for anti-spam Protection
    const messageTimestamps = new Map<string, number[]>();

    // Client Ready handle
    client.once('ready', () => {
      activeDiscordBotStatus = 'online';
      activeDiscordBotConfig = {
        tag: client.user?.tag || "Bot#0000",
        avatar: client.user?.displayAvatarURL({ forceStatic: true }),
        guildsCount: client.guilds.cache.size,
        latency: client.ws.ping
      };
      
      addLiveBotLog(`Connected securely! Logged in as: ${client.user?.tag}`, 'READY');
      
      const activityMap: Record<string, number> = { 'PLAYING': 0, 'STREAMING': 1, 'LISTENING': 2, 'WATCHING': 3 };
      client.user?.setPresence({
        activities: [{ 
          name: config?.activityName || "with developers!", 
          type: activityMap[config?.activityType || 'PLAYING'] || 0
        }],
        status: config?.status || 'online'
      });
    });

    // Welcomer Event Router
    client.on('guildMemberAdd', async (member: any) => {
      if (!welcome || !welcome.enabled) return;
      try {
        const welcomeChanId = welcome.channelId;
        const channel = member.guild.channels.cache.get(welcomeChanId) as any;
        if (channel) {
          const uP = (text: string) => {
            if (!text) return "";
            return text
              .replace(/{user}/g, member.toString())
              .replace(/{username}/g, member.user.username)
              .replace(/{memberCount}/g, member.guild.memberCount.toString());
          };

          const pTitle = uP(welcome.welcomeTitle || "Welcome {username}");
          const pMsg = uP(welcome.welcomeMessage || "Welcome {user} to our community!");

          const welcomeEmbed = new EmbedBuilder()
            .setTitle(pTitle)
            .setDescription(pMsg)
            .setColor(parseColor(welcome.embedColor, 5793266)) // dynamic or blurple
            .setThumbnail(member.user.displayAvatarURL({ forceStatic: true }))
            .setFooter({ text: `Member #${member.guild.memberCount} â€¢ ${welcome.botName || "Welcome System"}` })
            .setTimestamp();

          if (welcome.bannerUrl) {
            welcomeEmbed.setImage(welcome.bannerUrl);
          }

          await channel.send({ content: member.toString(), embeds: [welcomeEmbed] });
          addLiveBotLog(`Welcomer card broadcasted for new user: ${member.user.tag}`, 'EVENT');
        }

        if (welcome.dmGreeting && welcome.dmMessage) {
          const dmText = welcome.dmMessage
            .replace(/{user}/g, member.toString())
            .replace(/{username}/g, member.user.username)
            .replace(/{memberCount}/g, member.guild.memberCount.toString());
          await member.send({ content: dmText }).catch(() => {});
        }
      } catch (err: any) {
        addLiveBotLog(`Welcomer system logical fault: ${err.message}`, 'ERROR');
      }
    });

    // Placeholder rendering helpers
    const renderPlaceholders = (text: string, interactionOrMessage: any, isInteraction = false) => {
      if (!text) return "";
      const user = isInteraction ? interactionOrMessage.user : interactionOrMessage.author;
      const channel = interactionOrMessage.channel;
      const guild = interactionOrMessage.guild;
      
      return text
        .replace(/{user}/g, user.toString())
        .replace(/{username}/g, user.username)
        .replace(/{channel}/g, channel ? channel.name : 'dm')
        .replace(/{memberCount}/g, guild ? guild.memberCount.toString() : '1')
        .replace(/{time}/g, new Date().toUTCString());
    };

    // Helper inside server to replace visual embeds
    const makeEmbedFromCommand = (cmd: any, interactionOrMsg: any, isInteraction = false) => {
      const p = (txt: string) => renderPlaceholders(txt, interactionOrMsg, isInteraction);
      
      const customEmbed = new EmbedBuilder()
        .setTitle(p(cmd.embedTitle || ""))
        .setDescription(p(cmd.embedDescription || ""))
        .setColor(parseColor(cmd.embedColor, 5793266))
        .setTimestamp();
      
      if (cmd.embedThumbnail) customEmbed.setThumbnail(cmd.embedThumbnail);
      if (cmd.embedImage) customEmbed.setImage(cmd.embedImage);
      if (cmd.embedFooter) customEmbed.setFooter({ text: p(cmd.embedFooter) });
      
      if (cmd.embedFields && cmd.embedFields.length > 0) {
        customEmbed.addFields(cmd.embedFields.map((f: any) => ({
          name: p(f.name),
          value: p(f.value),
          inline: !f.inline ? false : f.inline
        })));
      }
      return customEmbed;
    };

    // Message events, spam protection, word filtering & prefix commands
    client.on('messageCreate', async (message: any) => {
      if (message.author.bot || !message.guild) return;

      const content = message.content.trim();
      const prefix = config?.prefix || '!';

      // A. Live Suggestions System Message-Level Handler
      if (suggestion && suggestion.enabled) {
        const rawInput = (suggestion.channelId || "").toString().trim();
        const matchDigits = rawInput.match(/\d+/);
        const cleanSugId = matchDigits ? matchDigits[0] : rawInput.toLowerCase();
        
        const isSuggestionsChannel = cleanSugId && (
          message.channel.id === cleanSugId ||
          message.channel.name.toLowerCase() === cleanSugId ||
          message.channel.name.toLowerCase().includes(cleanSugId) ||
          cleanSugId.includes(message.channel.name.toLowerCase())
        );
        if (isSuggestionsChannel && content.length > 0) {
          try {
            await message.delete().catch(() => {});
            
            const suggestEmbed = new EmbedBuilder()
              .setTitle("Ø§Ù‚ØªØ±Ø§Ø­ Ø¬Ø¯ÙŠØ¯ | New Suggestion")
              .setDescription(content)
              .setColor(parseColor(suggestion.embedColor, 15859727))
              .setTimestamp();

            if (suggestion.anonymous) {
              suggestEmbed.setAuthor({ name: "Ø¹Ø¶Ùˆ Ù…Ø³Ø§Ù‡Ù… | Anonymous Member" });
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
            addLiveBotLog(`Generated fresh suggestion embed from ${suggestion.anonymous ? 'Anonymous' : message.author.tag} in target channel.`, 'EVENT');
            
            if (suggestion.autoReact) {
              await sentMsg.react('').catch(() => {});
              await sentMsg.react('').catch(() => {});
            }
            return;
          } catch (err: any) {
            console.error("Error creating suggestion inside live bot:", err);
            addLiveBotLog(`Error post suggestion: ${err.message}`, 'ERROR');
          }
        }
      }

      // Security checking automod protection
      if (security && security.enabled) {
        
        // AntiSpam checking
        if (security.spamProtectionEnabled) {
          const now = Date.now();
          const userLogs = messageTimestamps.get(message.author.id) || [];
          const recentLogs = userLogs.filter(ts => now - ts < 60000);
          recentLogs.push(now);
          messageTimestamps.set(message.author.id, recentLogs);

          const maxLimit = security.maxMessagesPerMinute || 6;
          if (recentLogs.length > maxLimit) {
            await message.delete().catch(() => {});
            message.channel.send(`${message.author} ÙŠØ±Ø¬Ù‰ Ø§Ù„ØªÙˆÙ‚Ù Ø¹Ù† Ø§Ù„Ø³Ø¨Ø§Ù… ÙˆØªÙƒØ±Ø§Ø± Ø§Ù„Ø±Ø³Ø§Ø¦Ù„! (Anti-Spam active)`).then((m: any) => setTimeout(() => m.delete().catch(() => {}), 5000));
            addLiveBotLog(`Deleted spam message and protected channels from user: ${message.author.tag}`, 'AUTOMOD');
            
            if (security.logsChannelId) {
              const logChan = message.guild.channels.cache.get(security.logsChannelId) as any;
              if (logChan) {
                logChan.send({
                  embeds: [new EmbedBuilder()
                    .setTitle("ØªØ­Ø°ÙŠØ± Ù†Ø¸Ø§Ù… Ø§Ù„Ø³ÙŠÙƒÙŠÙˆØ±ØªÙŠ: Ø³Ø¨Ø§Ù… Ù…ÙØ±Ø·")
                    .setDescription(`Ø§Ù„Ø¹Ø¶Ùˆ ${message.author} (${message.author.tag}) ØªØ¬Ø§ÙˆØ² Ø­Ø¯ Ø§Ù„Ø¥Ø±Ø³Ø§Ù„ Ù…Ø¹ ØªØµÙÙŠØ© Ø±Ø³Ø§Ù„ØªÙ‡ Ø§Ù„Ù…Ø²Ø¹Ø¬Ø©.`)
                    .setColor(15158332)
                    .setTimestamp()
                  ]
                }).catch(() => {});
              }
            }
            return;
          }
        }

        // Word filtering list
        if (security.wordFilterEnabled && security.badWordsList && security.badWordsList.length > 0) {
          const containsBadWord = security.badWordsList.some((badWord: string) => {
            const regex = new RegExp(`\\b${badWord}\\b`, 'i');
            return regex.test(content) || content.toLowerCase().includes(badWord.toLowerCase());
          });

          if (containsBadWord) {
            await message.delete().catch(() => {});
            message.channel.send(`${message.author} ÙŠÙÙ…Ù†Ø¹ Ø§Ø³ØªØ®Ø¯Ø§Ù… Ø§Ù„ÙƒÙ„Ù…Ø§Øª Ø§Ù„Ù†Ø§Ø¨ÙŠØ© ÙˆØ§Ù„Ø´ØªØ§Ø¦Ù… Ø¯Ø§Ø®Ù„ Ù‡Ø°Ø§ Ø§Ù„Ø³ÙŠØ±ÙØ±!`).then((m: any) => setTimeout(() => m.delete().catch(() => {}), 5000));
            addLiveBotLog(`Filtered forbidden swear words from chatter: ${message.author.tag}`, 'AUTOMOD');

            if (security.logsChannelId) {
              const logChan = message.guild.channels.cache.get(security.logsChannelId) as any;
              if (logChan) {
                logChan.send({
                  embeds: [new EmbedBuilder()
                    .setTitle("ØªØµÙÙŠØ© Ø¬Ù…Ù„ Ø¨Ø°ÙŠØ¦Ø©")
                    .setDescription(`Ø­Ø°Ù Ø±Ø³Ø§Ù„Ø© ØªØ­ØªÙˆÙŠ Ø¹Ù„Ù‰ Ø¹Ø¨Ø§Ø±Ø§Øª Ù…Ù…Ù†ÙˆØ¹Ø© Ù…Ù† Ø§Ù„Ø¹Ø¶Ùˆ ${message.author} (${message.author.tag})`)
                    .addFields({ name: "Ù…Ø­ØªÙˆÙ‰ Ø§Ù„Ø±Ø³Ø§Ù„Ø© Ø§Ù„Ø£ØµÙ„ÙŠ", value: content })
                    .setColor(15158332)
                    .setTimestamp()
                  ]
                }).catch(() => {});
              }
            }
            return;
          }
        }

        // Link invite advertise spam blocking
        if (security.linkFilterEnabled) {
          const linkRegex = /(https?:\/\/[^\s]+|discord\.gg\/[^\s]+)/i;
          const isAdmin = message.member?.permissions.has(PermissionFlagsBits.Administrator);
          if (linkRegex.test(content) && !isAdmin) {
            await message.delete().catch(() => {});
            message.channel.send(`${message.author} ÙŠÙÙ…Ù†Ø¹ Ù†Ø´Ø± Ø§Ù„Ø±ÙˆØ§Ø¨Ø· Ø§Ù„Ø®Ø§Ø±Ø¬ÙŠØ© Ø£Ùˆ Ø§Ù„Ø¯Ø¹ÙˆØ§Øª Ø§Ù„Ø¥Ø¹Ù„Ø§Ù†ÙŠØ© Ù‡Ù†Ø§!`).then((m: any) => setTimeout(() => m.delete().catch(() => {}), 5000));
            addLiveBotLog(`Deleted external link advertising invite from: ${message.author.tag}`, 'AUTOMOD');

            if (security.logsChannelId) {
              const logChan = message.guild.channels.cache.get(security.logsChannelId) as any;
              if (logChan) {
                logChan.send({
                  embeds: [new EmbedBuilder()
                    .setTitle("Ø­Ù…Ø§ÙŠØ© Ø§Ù„Ø±ÙˆØ§Ø¨Ø· ÙˆØ§Ù„Ø¯Ø¹Ø§ÙŠØ§Øª")
                    .setDescription(`ØªÙ… Ø­Ø°Ù Ø±Ø§Ø¨Ø· ØºÙŠØ± Ù…ØµØ±Ø­ Ø¨Ù‡ Ù…Ù† Ø§Ù„Ø¹Ø¶Ùˆ ${message.author} (${message.author.tag}).`)
                    .addFields({ name: "Ø±Ø§Ø¨Ø· Ø§Ù„Ù…Ø®Ø§Ù„ÙØ© Ø§Ù„Ù…ÙƒØªÙˆØ¨", value: content })
                    .setColor(15158332)
                    .setTimestamp()
                  ]
                }).catch(() => {});
              }
            }
            return;
          }
        }
      }

      // Check prefix trigger
      if (!content.startsWith(prefix)) return;

      const args = content.slice(prefix.length).split(/ +/);
      const commandName = args.shift()?.toLowerCase();
      if (!commandName) return;

      // Custom systems Prefix setups
      if (commandName === 'setup-tickets' && ticket?.enabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        
        const hasTypes = ticket.ticketTypes && ticket.ticketTypes.length > 0;
        let row;

        if (hasTypes) {
          const selectMenu = new StringSelectMenuBuilder()
            .setCustomId('open_ticket_select')
            .setPlaceholder('Â· Ø§Ø®ØªØ± Ù†ÙˆØ¹ Ø§Ù„ØªØ°ÙƒØ±Ø© | Select Support Category...')
            .addOptions(
              ticket.ticketTypes.map((typ: any) => 
                new StringSelectMenuOptionBuilder()
                  .setLabel(typ.name)
                  .setValue(typ.id)
                  .setDescription(typ.description || `${typ.name} Support`)
                  .setEmoji(typ.emoji || '')
              )
            );
          row = new ActionRowBuilder<any>().addComponents(selectMenu);
        } else {
          row = new ActionRowBuilder<any>().addComponents(
            new ButtonBuilder()
              .setCustomId('open_ticket')
              .setLabel(ticket.buttonLabel || 'ÙØªØ­ ØªØ°ÙƒØ±Ø© | Open Ticket')
              .setStyle(ButtonStyle.Primary)
          );
        }

        const chanEmbed = new EmbedBuilder()
          .setTitle(ticket.panelTitle || "Ù†Ø¸Ø§Ù… ÙØªØ­ Ø§Ù„ØªØ°Ø§ÙƒØ±")
          .setDescription(ticket.panelDescription || "Ø§Ø¶ØºØ· Ø¹Ù„Ù‰ Ø§Ù„Ø²Ø± Ø£Ø¯Ù†Ø§Ù‡ Ø¨Ø§Ù„ØªÙˆØ§ØµÙ„ Ø£Ùˆ Ø§Ù„Ù‚Ø§Ø¦Ù…Ø© Ø§Ù„Ù…Ø®ØµØµØ© Ù„Ù„ØªÙˆØ¬ÙŠÙ‡ Ø§Ù„Ù…Ø±ÙŠØ­ ÙˆØªÙØ§Ø¯ÙŠ Ø§Ù„ØªØ¹Ø·ÙŠÙ„.")
          .setColor(parseColor(ticket.embedColor, 3447003));
          
        if (ticket.bannerUrl) {
          chanEmbed.setImage(ticket.bannerUrl);
        }
        
        if (ticket.botName) chanEmbed.setFooter({ text: ticket.botName });
        
        await message.channel.send({ embeds: [chanEmbed], components: [row] });
        addLiveBotLog(`Placed support ticket panel (${hasTypes ? "select menu" : "button"}) on channel: ${message.channel?.name}`, 'COMMAND');
        return;
      }

      if (commandName === 'setup-verify' && security?.enabled && security.verificationEnabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        const row = new ActionRowBuilder<any>().addComponents(
          new ButtonBuilder()
            .setCustomId('verify_user')
            .setLabel(security.verificationButtonLabel || 'ØªÙØ¹ÙŠÙ„ Ø§Ù„Ø­Ø³Ø§Ø¨ (Verify Profile)')
            .setStyle(ButtonStyle.Success)
        );
        const secEmbed = new EmbedBuilder()
          .setTitle("Ø¨ÙˆØ§Ø¨Ø© Ø§Ù„ØªØ­Ù‚Ù‚ Ø§Ù„Ø¨Ø´Ø±ÙŠ Ø§Ù„Ø¢Ù…Ù† (Server Verification Gate)")
          .setDescription("Ø£Ù‡Ù„Ø§Ù‹ Ø¨Ùƒ ÙÙŠ Ø­Ù…Ø§ÙŠØ© Ø§Ù„Ø³ÙŠØ±ÙØ±! Ù„Ù…Ù†Ø¹ Ø¯Ø®ÙˆÙ„ Ø§Ù„Ø­Ø³Ø§Ø¨Ø§Øª Ø§Ù„ÙˆÙ‡Ù…ÙŠØ© ÙˆØ§Ù„Ø³Ø¨Ø§Ù… Ø¨ÙˆØªØ³ØŒ Ù…Ù† ÙØ¶Ù„Ùƒ Ø§Ø¶ØºØ· Ø¹Ù„Ù‰ Ø²Ø± ØªÙØ¹ÙŠÙ„ ÙˆØªØ£ÙƒÙŠØ¯ Ø§Ù„Ø­Ù…Ø§ÙŠØ© Ù„ØªØªÙ…ÙƒÙ† Ù…Ù† Ø§Ù„ÙˆØµÙˆÙ„ Ù„Ø¨Ø§Ù‚ÙŠ Ø§Ù„Ù‚Ù†ÙˆØ§Øª ÙˆØ§Ù„Ù…Ø­Ø§Ø¯Ø«Ø© Ø£ÙˆÙ†Ù„Ø§ÙŠÙ†.")
          .setColor(parseColor(security.embedColor, 3447003));
        
        if (security.bannerUrl) {
          secEmbed.setImage(security.bannerUrl);
        }
        
        await message.channel.send({ embeds: [secEmbed], components: [row] });
        addLiveBotLog(`Placed Verification Capture gate panel on channel: ${message.channel?.name}`, 'COMMAND');
        return;
      }

      if (commandName === 'setup-staff' && staffApp?.enabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        const row = new ActionRowBuilder<any>().addComponents(
          new ButtonBuilder()
            .setCustomId('apply_staff')
            .setLabel('ØªÙ‚Ø¯ÙŠÙ… Ø¹Ù„Ù‰ Ø§Ù„Ø¥Ø¯Ø§Ø±Ø© Apply for Staff')
            .setStyle(ButtonStyle.Success)
        );
        const recruitmentEmbed = new EmbedBuilder()
          .setTitle("ØªÙ‚Ø¯ÙŠÙ… Ø·Ù„Ø¨Ø§Øª Ø§Ù„Ø§Ù†Ø¶Ù…Ø§Ù… Ù„Ø·Ø§Ù‚Ù… Ø§Ù„Ø¥Ø¯Ø§Ø±Ø©")
          .setDescription("Ø¥Ø°Ø§ ÙƒÙ†Øª ØªØ¬Ø¯ ÙÙŠ Ù†ÙØ³Ùƒ Ø§Ù„ÙƒÙØ§Ø¡Ø©ØŒ Ø§Ù„Ø®Ø¨Ø±Ø© ÙˆØ§Ù„Ø§Ù„ØªØ²Ø§Ù… Ù„Ù…Ø³Ø§Ø¹Ø¯ØªÙ†Ø§ ÙÙŠ ØªÙ†Ø¸ÙŠÙ… Ø´Ø¤ÙˆÙ† Ø§Ù„Ø³ÙŠØ±ÙØ±ØŒ ÙŠØ±Ø¬Ù‰ Ø§Ù„Ø¶ØºØ· Ø¹Ù„Ù‰ Ø²Ø± Ø§Ù„ØªÙ‚Ø¯ÙŠÙ… ÙˆØ§Ù„Ø¥Ø¬Ø§Ø¨Ø© Ø¹Ù„Ù‰ Ø§Ù„Ø§Ø³ØªØ¨ÙŠØ§Ù†.")
          .setColor(parseColor(staffApp.embedColor, 3066993));
        if (staffApp.botName) recruitmentEmbed.setFooter({ text: staffApp.botName });
        
        if (staffApp.bannerUrl) {
          recruitmentEmbed.setImage(staffApp.bannerUrl);
        }
        
        await message.channel.send({ embeds: [recruitmentEmbed], components: [row] });
        addLiveBotLog(`Placed Administration recruitment submission board on channel: ${message.channel?.name}`, 'COMMAND');
        return;
      }

      if (commandName === 'setup-suggestions' && suggestion?.enabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        
        const row = new ActionRowBuilder<any>().addComponents(
          new ButtonBuilder()
            .setCustomId('submit_suggestion_btn')
            .setLabel('ØªÙ‚Ø¯ÙŠÙ… Ø§Ù‚ØªØ±Ø§Ø­ Ø¬Ø¯ÙŠØ¯ Submit Suggestion')
            .setStyle(ButtonStyle.Primary)
        );
        
        const sugEmbed = new EmbedBuilder()
          .setTitle("Ù„ÙˆØ­Ø© Ø§Ù„Ù…Ù‚ØªØ±Ø­Ø§Øª ÙˆØ§Ù„ØªØ±Ù‚ÙŠØ§Øª Ø§Ù„ØªÙØ§Ø¹Ù„ÙŠØ©")
          .setDescription("Ø£Ù‡Ù„Ø§Ù‹ Ø¨Ùƒ! ÙŠÙ…ÙƒÙ†Ùƒ Ø§Ù„Ù…Ø³Ø§Ù‡Ù…Ø© ÙÙŠ ØªØ·ÙˆÙŠØ± ÙˆØªØ­Ø³ÙŠÙ† Ø§Ù„Ø³ÙŠØ±ÙØ± Ø¹Ø¨Ø± ØªÙ‚Ø¯ÙŠÙ… Ø§Ù‚ØªØ±Ø§Ø­Ø§ØªÙƒ ÙˆØ¢Ø±Ø§Ø¦Ùƒ Ù…Ø¨Ø§Ø´Ø±Ø©. Ø§Ø¶ØºØ· Ø¹Ù„Ù‰ Ø§Ù„Ø²Ø± Ø£Ø¯Ù†Ø§Ù‡ Ù„ÙƒØªØ§Ø¨Ø© Ø§Ù‚ØªØ±Ø§Ø­Ùƒ.")
          .setColor(parseColor(suggestion.embedColor, 15859727));
          
        if (suggestion.botName) sugEmbed.setFooter({ text: suggestion.botName });
        if (suggestion.bannerUrl) sugEmbed.setImage(suggestion.bannerUrl);

        await message.channel.send({ embeds: [sugEmbed], components: [row] });
        addLiveBotLog(`Placed Interactive suggestions panel on channel: ${message.channel?.name}`, 'COMMAND');
        return;
      }

      if (commandName === 'setup-rules' && rulesBot?.enabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        
        const mainEmbed = new EmbedBuilder()
          .setTitle("Ø¯Ø³ØªÙˆØ± ÙˆÙ‚ÙˆØ§Ù†ÙŠÙ† Ø§Ù„Ø³ÙŠØ±ÙØ± Ø§Ù„Ø±Ø³Ù…ÙŠØ©")
          .setDescription("ÙŠØ±Ø¬Ù‰ Ø§Ø®ØªÙŠØ§Ø± Ø§Ù„Ù‚Ø³Ù… Ø£Ùˆ Ù„Ø§Ø¦Ø­Ø© Ø§Ù„Ù‚ÙˆØ§Ù†ÙŠÙ† Ø§Ù„ØªÙŠ ØªÙˆØ¯ Ù…Ø±Ø§Ø¬Ø¹ØªÙ‡Ø§ Ù…Ù† Ø®Ù„Ø§Ù„ Ø§Ù„Ù‚Ø§Ø¦Ù…Ø© Ø§Ù„Ù…Ù†Ø³Ø¯Ù„Ø© ÙÙŠ Ø§Ù„Ø£Ø³ÙÙ„ Ù„Ù‚Ø±Ø§Ø¡Ø© Ø§Ù„Ø¨Ù†ÙˆØ¯ ÙˆØ§Ù„ØªØ¹Ù„ÙŠÙ…Ø§Øª Ø¨ÙƒÙ„ Ø³Ù„Ø§Ø³Ø©.")
          .setColor(parseColor(rulesBot.embedColor, 10181046));
          
        if (rulesBot.botName) {
          mainEmbed.setFooter({ text: rulesBot.botName });
        }
        if (rulesBot.bannerUrl) {
          mainEmbed.setImage(rulesBot.bannerUrl);
        }

        const options = (rulesBot.categories || []).map((cat: any) => 
          new StringSelectMenuOptionBuilder()
            .setLabel(cat.name || 'Ù‚Ø³Ù… Ø§Ù„Ù‚ÙˆØ§Ù†ÙŠÙ†')
            .setValue(cat.id)
            .setEmoji(cat.icon || '')
        );

        if (options.length === 0) {
          options.push(
            new StringSelectMenuOptionBuilder()
              .setLabel('Ù„Ø§ ØªÙˆØ¬Ø¯ Ø£Ù‚Ø³Ø§Ù… Ø­Ø§Ù„ÙŠØ§Ù‹')
              .setValue('none')
              .setEmoji('')
          );
        }

        const selectMenu = new StringSelectMenuBuilder()
          .setCustomId('select_rules_category')
          .setPlaceholder('Ø§Ø®ØªØ± Ø§Ù„Ù‚Ø³Ù… Ø§Ù„Ù…Ø·Ù„ÙˆØ¨ Ù‚Ø±Ø§Ø¡ØªÙ‡ | Select Category')
          .addOptions(options);

        const row = new ActionRowBuilder<any>().addComponents(selectMenu);

        await message.channel.send({ embeds: [mainEmbed], components: [row] });
        addLiveBotLog("Generated rules panel with select category dropdown menu successfully in Discord.", 'COMMAND');
        return;
      }

      if (commandName === 'setup-hr' && leaveConfig?.enabled) {
        if (!message.member?.permissions.has(PermissionFlagsBits.Administrator)) return;
        const row = new ActionRowBuilder<any>().addComponents(
          new ButtonBuilder()
            .setCustomId('hr_apply_leave')
            .setLabel('Ø·Ù„Ø¨ Ø¥Ø¬Ø§Ø²Ø© Ù…Ø¤Ù‚ØªØ©')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId('hr_apply_resignation')
            .setLabel('ØªÙ‚Ø¯ÙŠÙ… Ø·Ù„Ø¨ Ø§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø©')
            .setStyle(ButtonStyle.Danger)
        );
        const hrEmbed = new EmbedBuilder()
          .setTitle("Ø´Ø¤ÙˆÙ† Ø§Ù„Ù…ÙˆØ¸ÙÙŠÙ† ÙˆØ§Ù„Ø¥Ø¬Ø§Ø²Ø§Øª ÙˆØ§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø§Øª")
          .setDescription("Ø®Ø§Øµ Ø¨ØªÙ‚Ø¯ÙŠÙ… Ø±ØºØ¨Ø§Øª Ø§Ù„Ø¥Ø¬Ø§Ø²Ø§Øª Ø§Ù„Ù…Ø¤Ù‚ØªØ© Ø£Ùˆ ØªÙ‚Ø¯ÙŠÙ… Ø·Ù„Ø¨Ø§Øª Ø§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø© Ø§Ù„Ø±Ø³Ù…ÙŠØ© ÙƒØ¹Ø¶Ùˆ ÙÙŠ Ø§Ù„Ø¥Ø¯Ø§Ø±Ø©. Ø§Ù†Ù‚Ø± ÙÙˆÙ‚ Ø§Ù„Ø²Ø± Ø§Ù„Ù…Ù†Ø§Ø³Ø¨ Ù„Ù„Ø¨Ø¯Ø¡.")
          .setColor(parseColor(leaveConfig.embedColor, 1752220));
        
        if (leaveConfig.bannerUrl) {
          hrEmbed.setImage(leaveConfig.bannerUrl);
        }
        
        await message.channel.send({ embeds: [hrEmbed], components: [row] });
        addLiveBotLog(`Placed HR staffing separate panels with separate buttons on channel: ${message.channel?.name}`, 'COMMAND');
        return;
      }

      // Check standard prefix command
      const userCmd = (commands || []).find((c: any) => c.type === 'prefix' && c.trigger.toLowerCase().trim() === commandName);
      if (userCmd) {
        addLiveBotLog(`Executed prefix command: ${prefix}${commandName} [User: ${message.author.tag}]`, 'COMMAND');
        
        if (userCmd.responseType === 'text') {
          const processed = renderPlaceholders(userCmd.responseText, message, false);
          await message.channel.send(processed);
        } else if (userCmd.responseType === 'embed') {
          const embed = makeEmbedFromCommand(userCmd, message, false);
          await message.channel.send({ embeds: [embed] });
        } else if (userCmd.responseType === 'ai') {
          await message.channel.sendTyping();
          try {
            const aiClient = getGeminiClient();
            if (!aiClient) {
              await message.channel.send("AI cognitive system is currently offline. Provide GEMINI_API_KEY in the Settings.");
              return;
            }
            const prompt = `Act as simulated Discord Bot named "${config?.name}". Custom instruction constraints: "${userCmd.responseText}". Response to this chatting text in a witty, immersive Discord style: "${content}"`;
            const output = await aiClient.models.generateContent({
              model: "gemini-3.5-flash",
              contents: [{ role: "user", parts: [{ text: prompt }] }]
            });
            await message.channel.send(output.text || "I was unable to structure thoughts.");
          } catch (err: any) {
            await message.channel.send("Error indexing Gemini matrix core.");
          }
        }
      }
    });

    // Interaction commands routing
    client.on('interactionCreate', async (interaction: any) => {
      try {
        // SLASH CHAT INPUT
      if (interaction.isChatInputCommand()) {
        const { commandName } = interaction;
        addLiveBotLog(`Executed Slash command: /${commandName} [User: ${interaction.user.tag}]`, 'COMMAND');

        // Setup commands
        if (commandName === 'setup-tickets' && ticket?.enabled) {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: "Ù„Ø§ ØªÙ…ØªÙ„Ùƒ ØµÙ„Ø§Ø­ÙŠØ§Øª ÙƒØ§ÙÙŠØ© Ù„ØªÙ‡ÙŠØ¦Ø© ÙˆØ¥Ø¹Ø¯Ø§Ø¯ Ù‡Ø°Ø§ Ø§Ù„Ù†Ø¸Ø§Ù….", ephemeral: true });
          }
          
          const hasTypes = ticket.ticketTypes && ticket.ticketTypes.length > 0;
          let row;

          if (hasTypes) {
            const selectMenu = new StringSelectMenuBuilder()
              .setCustomId('open_ticket_select')
              .setPlaceholder('Â· Ø§Ø®ØªØ± Ù†ÙˆØ¹ Ø§Ù„ØªØ°ÙƒØ±Ø© | Select Support Category...')
              .addOptions(
                ticket.ticketTypes.map((typ: any) => 
                  new StringSelectMenuOptionBuilder()
                    .setLabel(typ.name)
                    .setValue(typ.id)
                    .setDescription(typ.description || `${typ.name} Support`)
                    .setEmoji(typ.emoji || '')
                )
              );
            row = new ActionRowBuilder<any>().addComponents(selectMenu);
          } else {
            row = new ActionRowBuilder<any>().addComponents(
              new ButtonBuilder()
                .setCustomId('open_ticket')
                .setLabel(ticket.buttonLabel || 'ÙØªØ­ ØªØ°ÙƒØ±Ø© | Open Ticket')
                .setStyle(ButtonStyle.Primary)
            );
          }

          const chanEmbed = new EmbedBuilder()
            .setTitle(ticket.panelTitle || "Ù†Ø¸Ø§Ù… ÙØªØ­ Ø§Ù„ØªØ°Ø§ÙƒØ±")
            .setDescription(ticket.panelDescription || "Ø§Ø¶ØºØ· Ø¹Ù„Ù‰ Ø§Ù„Ø²Ø± Ø£Ø¯Ù†Ø§Ù‡ Ø¨Ø§Ù„ØªÙˆØ§ØµÙ„ Ø£Ùˆ Ø§Ù„Ù‚Ø§Ø¦Ù…Ø© Ø§Ù„Ù…Ø®ØµØµØ© Ù„Ù„ØªÙˆØ¬ÙŠÙ‡ Ø§Ù„Ù…Ø±ÙŠØ­ ÙˆØªÙØ§Ø¯ÙŠ Ø§Ù„ØªØ¹Ø·ÙŠÙ„.")
            .setColor(parseColor(ticket.embedColor, 3447003));
            
          if (ticket.bannerUrl) {
            chanEmbed.setImage(ticket.bannerUrl);
          }
          
          if (ticket.botName) chanEmbed.setFooter({ text: ticket.botName });

          await interaction.reply({ embeds: [chanEmbed], components: [row] });
          return;
        }

        if (commandName === 'setup-staff' && staffApp?.enabled) {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: "Ù„Ø§ ØªÙ…ØªÙ„Ùƒ Ø§Ù„Ø±ØªØ¨Ø© Ø§Ù„Ø¹Ø³ÙƒØ±ÙŠØ© Ø§Ù„ÙƒØ§ÙÙŠØ© Ù„ØªØ¹ÙŠÙŠÙ† Ø§Ù„Ø¨ÙˆØ±Ø¯.", ephemeral: true });
          }
          const row = new ActionRowBuilder<any>().addComponents(
            new ButtonBuilder()
              .setCustomId('apply_staff')
              .setLabel('ØªÙ‚Ø¯ÙŠÙ… Ø¹Ù„Ù‰ Ø§Ù„Ø¥Ø¯Ø§Ø±Ø© Apply for Staff')
              .setStyle(ButtonStyle.Success)
          );
          const embed = new EmbedBuilder()
            .setTitle("ØªÙ‚Ø¯ÙŠÙ… Ø·Ù„Ø¨Ø§Øª Ø§Ù„Ø§Ù†Ø¶Ù…Ø§Ù… Ù„Ø·Ø§Ù‚Ù… Ø§Ù„Ø¥Ø¯Ø§Ø±Ø©")
            .setDescription("Ø¥Ø°Ø§ ÙƒÙ†Øª ØªØ¬Ø¯ ÙÙŠ Ù†ÙØ³Ùƒ Ø§Ù„ÙƒÙØ§Ø¡Ø© ÙˆØ§Ù„Ø§Ù„ØªØ²Ø§Ù… Ù„Ù…Ø³Ø§Ø¹Ø¯ØªÙ†Ø§ØŒ Ø§Ø¶ØºØ· Ø¹Ù„Ù‰ Ø²Ø± Ø§Ù„ØªÙ‚Ø¯ÙŠÙ… Ø£Ø¯Ù†Ø§Ù‡.")
            .setColor(parseColor(staffApp.embedColor, 3066993));
          if (staffApp.botName) embed.setFooter({ text: staffApp.botName });
          if (staffApp.bannerUrl) {
            embed.setImage(staffApp.bannerUrl);
          }

          await interaction.reply({ embeds: [embed], components: [row] });
          return;
        }

        if (commandName === 'setup-verify' && security?.enabled && security.verificationEnabled) {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: "Ø­Ù…Ø§ÙŠØ© Ø§Ù„ÙƒØ§Ø¨ØªØ´Ø§ Ù…Ø­ØµÙˆØ±Ø© Ù„Ù„Ø¥Ù…Ø¨Ø±Ø§Ø·ÙˆØ± ÙˆØ§Ù„Ù…Ø´Ø±Ù Ø§Ù„Ø¹Ø§Ù… ÙÙ‚Ø·.", ephemeral: true });
          }
          const row = new ActionRowBuilder<any>().addComponents(
            new ButtonBuilder()
              .setCustomId('verify_user')
              .setLabel(security.verificationButtonLabel || 'ØªÙØ¹ÙŠÙ„ Ø§Ù„Ø­Ø³Ø§Ø¨ (Verify Profile)')
              .setStyle(ButtonStyle.Success)
          );
          const embed = new EmbedBuilder()
            .setTitle("Ø¨ÙˆØ§Ø¨Ø© Ø§Ù„ØªØ­Ù‚Ù‚ Ø§Ù„Ø¨Ø´Ø±ÙŠ Ø§Ù„Ø¢Ù…Ù† (Server Verification Gate)")
            .setDescription("Ø§Ø¶ØºØ· Ø¹Ù„Ù‰ Ø²Ø± Ø§Ù„ØªÙØ¹ÙŠÙ„ Ù„ØªØ£ÙƒÙŠØ¯ Ø­Ù…Ø§ÙŠØªÙƒ ÙˆÙ…Ù†Ø­Ùƒ Ø§Ù„Ø±ØªØ¨Ø© ØªÙ„Ù‚Ø§Ø¦ÙŠØ§Ù‹.")
            .setColor(parseColor(security.embedColor, 3447003));

          if (security.bannerUrl) {
            embed.setImage(security.bannerUrl);
          }

          await interaction.reply({ embeds: [embed], components: [row] });
          return;
        }

        if (commandName === 'setup-rules' && rulesBot?.enabled) {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return;
          
          const mainEmbed = new EmbedBuilder()
            .setTitle("Ø¯Ø³ØªÙˆØ± ÙˆÙ‚ÙˆØ§Ù†ÙŠÙ† Ø§Ù„Ø³ÙŠØ±ÙØ± Ø§Ù„Ø±Ø³Ù…ÙŠØ©")
            .setDescription("ÙŠØ±Ø¬Ù‰ Ø§Ø®ØªÙŠØ§Ø± Ø§Ù„Ù‚Ø³Ù… Ø£Ùˆ Ù„Ø§Ø¦Ø­Ø© Ø§Ù„Ù‚ÙˆØ§Ù†ÙŠÙ† Ø§Ù„ØªÙŠ ØªÙˆØ¯ Ù…Ø±Ø§Ø¬Ø¹ØªÙ‡Ø§ Ù…Ù† Ø®Ù„Ø§Ù„ Ø§Ù„Ù‚Ø§Ø¦Ù…Ø© Ø§Ù„Ù…Ù†Ø³Ø¯Ù„Ø© ÙÙŠ Ø§Ù„Ø£Ø³ÙÙ„ Ù„Ù‚Ø±Ø§Ø¡Ø© Ø§Ù„Ø¨Ù†ÙˆØ¯ ÙˆØ§Ù„ØªØ¹Ù„ÙŠÙ…Ø§Øª Ø¨ÙƒÙ„ Ø³Ù„Ø§Ø³Ø©.")
            .setColor(parseColor(rulesBot.embedColor, 10181046));
            
          if (rulesBot.botName) {
            mainEmbed.setFooter({ text: rulesBot.botName });
          }
          if (rulesBot.bannerUrl) {
            mainEmbed.setImage(rulesBot.bannerUrl);
          }

          const options = (rulesBot.categories || []).map((cat: any) => 
            new StringSelectMenuOptionBuilder()
              .setLabel(cat.name || 'Ù‚Ø³Ù… Ø§Ù„Ù‚ÙˆØ§Ù†ÙŠÙ†')
              .setValue(cat.id)
              .setEmoji(cat.icon || '')
          );

          if (options.length === 0) {
            options.push(
              new StringSelectMenuOptionBuilder()
                .setLabel('Ù„Ø§ ØªÙˆØ¬Ø¯ Ø£Ù‚Ø³Ø§Ù… Ø­Ø§Ù„ÙŠØ§Ù‹')
                .setValue('none')
                .setEmoji('')
            );
          }

          const selectMenu = new StringSelectMenuBuilder()
            .setCustomId('select_rules_category')
            .setPlaceholder('Ø§Ø®ØªØ± Ø§Ù„Ù‚Ø³Ù… Ø§Ù„Ù…Ø·Ù„ÙˆØ¨ Ù‚Ø±Ø§Ø¡ØªÙ‡ | Select Category')
            .addOptions(options);

          const row = new ActionRowBuilder<any>().addComponents(selectMenu);

          await interaction.reply({ embeds: [mainEmbed], components: [row] });
          addLiveBotLog("Generated rules panel with select category dropdown menu via slash command successfully in Discord.", 'COMMAND');
          return;
        }

        if (commandName === 'setup-suggestions' && suggestion?.enabled) {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: "Ù„Ø§ ØªÙ…ØªÙ„Ùƒ ØµÙ„Ø§Ø­ÙŠØ§Øª ÙƒØ§ÙÙŠØ© Ù„ØªÙ‡ÙŠØ¦Ø© ÙˆØ¥Ø¹Ø¯Ø§Ø¯ Ù‡Ø°Ø§ Ø§Ù„Ù†Ø¸Ø§Ù….", ephemeral: true });
          }
          
          const row = new ActionRowBuilder<any>().addComponents(
            new ButtonBuilder()
              .setCustomId('submit_suggestion_btn')
              .setLabel('ØªÙ‚Ø¯ÙŠÙ… Ø§Ù‚ØªØ±Ø§Ø­ Ø¬Ø¯ÙŠØ¯ Submit Suggestion')
              .setStyle(ButtonStyle.Primary)
          );
          
          const sugEmbed = new EmbedBuilder()
            .setTitle("Ù„ÙˆØ­Ø© Ø§Ù„Ù…Ù‚ØªØ±Ø­Ø§Øª ÙˆØ§Ù„ØªØ±Ù‚ÙŠØ§Øª Ø§Ù„ØªÙØ§Ø¹Ù„ÙŠØ©")
            .setDescription("Ø£Ù‡Ù„Ø§Ù‹ Ø¨Ùƒ! ÙŠÙ…ÙƒÙ†Ùƒ Ø§Ù„Ù…Ø³Ø§Ù‡Ù…Ø© ÙÙŠ ØªØ·ÙˆÙŠØ± ÙˆØªØ­Ø³ÙŠÙ† Ø§Ù„Ø³ÙŠØ±ÙØ± Ø¹Ø¨Ø± ØªÙ‚Ø¯ÙŠÙ… Ø§Ù‚ØªØ±Ø§Ø­Ø§ØªÙƒ ÙˆØ¢Ø±Ø§Ø¦Ùƒ Ù…Ø¨Ø§Ø´Ø±Ø©. Ø§Ø¶ØºØ· Ø¹Ù„Ù‰ Ø§Ù„Ø²Ø± Ø£Ø¯Ù†Ø§Ù‡ Ù„ÙƒØªØ§Ø¨Ø© Ø§Ù‚ØªØ±Ø§Ø­Ùƒ.")
            .setColor(parseColor(suggestion.embedColor, 15859727));
            
          if (suggestion.botName) sugEmbed.setFooter({ text: suggestion.botName });
          if (suggestion.bannerUrl) sugEmbed.setImage(suggestion.bannerUrl);

          await interaction.reply({ embeds: [sugEmbed], components: [row] });
          addLiveBotLog(`Placed Interactive suggestions panel on channel via slash command: ${interaction.channel?.name}`, 'COMMAND');
          return;
        }

        if (commandName === 'setup-hr' && leaveConfig?.enabled) {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return;
          const row = new ActionRowBuilder<any>().addComponents(
            new ButtonBuilder()
              .setCustomId('hr_apply_leave')
              .setLabel('Ø·Ù„Ø¨ Ø¥Ø¬Ø§Ø²Ø© Ù…Ø¤Ù‚ØªØ©')
              .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
              .setCustomId('hr_apply_resignation')
              .setLabel('ØªÙ‚Ø¯ÙŠÙ… Ø·Ù„Ø¨ Ø§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø©')
              .setStyle(ButtonStyle.Danger)
          );
          const embed = new EmbedBuilder()
            .setTitle("Ø´Ø¤ÙˆÙ† Ø§Ù„Ù…ÙˆØ¸ÙÙŠÙ† ÙˆØ§Ù„Ø¥Ø¬Ø§Ø²Ø§Øª ÙˆØ§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø§Øª")
            .setDescription("Ø®Ø§Øµ Ø¨ØªÙ‚Ø¯ÙŠÙ… Ø±ØºØ¨Ø§Øª Ø§Ù„Ø¥Ø¬Ø§Ø²Ø§Øª Ø§Ù„Ù…Ø¤Ù‚ØªØ© Ø£Ùˆ ØªÙ‚Ø¯ÙŠÙ… Ø·Ù„Ø¨Ø§Øª Ø§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø© Ø§Ù„Ø±Ø³Ù…ÙŠØ© ÙƒØ¹Ø¶Ùˆ ÙÙŠ Ø§Ù„Ø¥Ø¯Ø§Ø±Ø©. Ø§Ù†Ù‚Ø± ÙÙˆÙ‚ Ø§Ù„Ø²Ø± Ø§Ù„Ù…Ù†Ø§Ø³Ø¨ Ù„Ù„Ø¨Ø¯Ø¡.")
            .setColor(parseColor(leaveConfig.embedColor, 1752220));

          if (leaveConfig.bannerUrl) {
            embed.setImage(leaveConfig.bannerUrl);
          }

          await interaction.reply({ embeds: [embed], components: [row] });
          return;
        }

        // Custom designer slash commands
        const cleanName = commandName.toLowerCase().trim();
        const userCmd = (commands || []).find((c: any) => c.type === 'slash' && c.trigger.replace('/', '').toLowerCase().trim() === cleanName);
        if (userCmd) {
          if (userCmd.responseType === 'text') {
            const reply = renderPlaceholders(userCmd.responseText, interaction, true);
            await interaction.reply({ content: reply });
          } else if (userCmd.responseType === 'embed') {
            const embed = makeEmbedFromCommand(userCmd, interaction, true);
            await interaction.reply({ embeds: [embed] });
          } else if (userCmd.responseType === 'ai') {
            await interaction.deferReply();
            try {
              const aiClient = getGeminiClient();
              if (!aiClient) {
                await interaction.editReply({ content: "Gemini core is offline! Hook up Process.env.GEMINI_API_KEY inside Settings." });
                return;
              }
              const prompt = `Act as simulated Discord Bot named "${config?.name}". Custom instruction constraints: "${userCmd.responseText}". Respond to this user query: "/${commandName}" in an engaging Discord style.`;
              const output = await aiClient.models.generateContent({
                model: "gemini-3.5-flash",
                contents: [{ role: "user", parts: [{ text: prompt }] }]
              });
              await interaction.editReply({ content: output.text || "Cannot query thoughts." });
            } catch (err: any) {
              await interaction.editReply({ content: "Mindcore connection fault error." });
            }
          }
        }
      }

      // BUTTON CLICK EVENTS
      if (interaction.isButton()) {
        const { customId } = interaction;

        // A. Security Verification Captcha Profile
        if (customId === 'verify_user') {
          await interaction.deferReply({ ephemeral: true });
          try {
            let role = interaction.guild?.roles.cache.find((r: any) => r.name.toLowerCase() === 'member' || r.name === 'Ø§Ù„Ø£Ø¹Ø¶Ø§Ø¡' || r.name === 'Ø¹Ø¶Ùˆ');
            if (!role) {
              // Create role
              role = await interaction.guild?.roles.create({
                name: 'Member',
                color: '#3498db',
                reason: 'Automated verified member role generation'
              }).catch(() => undefined);
            }

            if (role) {
              await interaction.member.roles.add(role);
              await interaction.editReply({ content: security?.verificationSuccessMessage || "ØªÙ‡Ø§Ù†ÙŠÙ†Ø§! ØªÙ… ØªÙØ¹ÙŠÙ„ Ø­Ø³Ø§Ø¨Ùƒ ÙˆÙ…Ù†Ø­Ùƒ Ø±ØªØ¨Ø© Ø§Ù„Ø£Ø¹Ø¶Ø§Ø¡ ÙˆØ²ÙˆØ§Ù„ Ø§Ù„Ø­Ø¸Ø± Ø£ÙˆØªÙˆÙ…Ø§ØªÙŠÙƒÙŠÙ‹Ø§." });
              addLiveBotLog(`Security verification successful, member role granted: ${interaction.user.tag}`, 'EVENT');
            } else {
              await interaction.editReply({ content: "Ù„Ù… Ø£Ø³ØªØ·Ø¹ Ø§Ù„Ø¹Ø«ÙˆØ± Ø¹Ù„Ù‰ Ø±ØªØ¨Ø© Ø§Ù„Ø¹Ø¶Ùˆ (Member) Ù„ØªØ¹ÙŠÙŠÙ†Ù‡Ø§ Ù„Ùƒ Ø­Ø§Ù„ÙŠÙ‹Ø§." });
            }
          } catch (err: any) {
            await interaction.editReply({ content: "Ù„Ù… ØªÙ…ØªÙ„Ùƒ ØµÙ„Ø§Ø­ÙŠØ© ÙƒØ§ÙÙŠØ© Ù„ØªØ³ÙŠÙŠØ± Ø§Ù„Ø±ØªØ¨Ø©! ØªØ£ÙƒØ¯ Ù…Ù† Ø³Ø­Ø¨ Ø±ØªØ¨Ø© Ø§Ù„Ø¨ÙˆØª Ù„Ù„Ø£Ø¹Ù„Ù‰ ÙÙˆÙ‚ Ø±ØªØ¨Ø© Ø§Ù„Ø£Ø¹Ø¶Ø§Ø¡ ÙÙŠ Ø¥Ø¹Ø¯Ø§Ø¯Ø§Øª Ø±ØªØ¨ Ø§Ù„Ø³ÙŠØ±ÙØ±!" });
          }
          return;
        }

        // B. Active Ticket Click Launcher
        if (customId === 'open_ticket') {
          await interaction.deferReply({ ephemeral: true });
          try {
            const roomName = `-ØªØ°ÙƒØ±Ø©-${interaction.user.username.toLowerCase()}`;
            const exists = interaction.guild?.channels.cache.find((c: any) => c.name === roomName);
            if (exists) {
              return interaction.editReply({ content: `Ù„Ø¯ÙŠÙƒ ØªØ°ÙƒØ±Ø© Ø¯Ø¹Ù… ÙÙ†ÙŠ Ù…ÙØªÙˆØ­Ø© Ø­Ø§Ù„ÙŠØ§Ù‹ Ù„Ù„Ø­Ø¯ÙŠØ«: ${exists}` });
            }

            // Create private text room channel in server
            const room = await interaction.guild?.channels.create({
              name: roomName,
              type: 0, // Text Channel
              permissionOverwrites: [
                {
                  id: interaction.guild.id,
                  deny: [PermissionFlagsBits.ViewChannel] // Hide for everyone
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
            } as any);

            const categoryPrefix = ticket?.ticketCategoryName || "ØªØ°Ø§ÙƒØ± Ø§Ù„Ø¯Ø¹Ù… Open Tickets";
            let cat = interaction.guild?.channels.cache.get(categoryPrefix) as any;
            if (!cat) {
              cat = interaction.guild?.channels.cache.find((c: any) => c.name.toLowerCase().includes(categoryPrefix.toLowerCase()) && c.type === 4);
            }
            if (cat && room) {
              await (room as any).setParent(cat.id).catch(() => {});
            }

            const closeRow = new ActionRowBuilder<any>().addComponents(
              new ButtonBuilder()
                .setCustomId('close_ticket')
                .setLabel('Ø¥ØºÙ„Ø§Ù‚ Ø§Ù„ØªØ°ÙƒØ±Ø© Close Ticket')
                .setStyle(ButtonStyle.Danger)
            );

            const ticketEmbed = new EmbedBuilder()
              .setTitle(ticket?.panelTitle || "ØªØ°ÙƒØ±Ø© Ø§Ù„Ø¯Ø¹Ù… Ø§Ù„Ù…ÙØªÙˆØ­Ø©")
              .setDescription(`Ù…Ø±Ø­Ø¨Ø§Ù‹ Ø¨Ùƒ ÙŠØ§ ${interaction.user}!\n\n${ticket?.welcomeMessage || "Ø³ÙŠØªÙˆØ§ØµÙ„ Ù…Ø¹Ùƒ ÙƒØ§Ø¨ØªÙ† Ø§Ù„Ø¥Ø¯Ø§Ø±Ø© Ù‚Ø±ÙŠØ¨Ø§Ù‹ Ø¨Ù…Ø¬Ø±Ø¯ ØªÙˆÙØ±Ù‡. ÙŠØ±Ø¬Ù‰ ØªÙˆØ¶ÙŠØ­ Ø§Ø³ØªÙØ³Ø§Ø±Ùƒ."}`)
              .setColor(3447003)
              .setTimestamp();
            if (ticket?.botName) ticketEmbed.setFooter({ text: ticket.botName });

            if (room) {
              await (room as any).send({
                content: `${interaction.user} | @here`,
                embeds: [ticketEmbed],
                components: [closeRow]
              });
            }

            await interaction.editReply({ content: `ØªÙ… Ø¥Ù†Ø´Ø§Ø¡ ØªØ°ÙƒØ±Ø© Ø§Ù„Ø¯Ø¹Ù… Ø§Ù„ÙÙ†ÙŠ Ø§Ù„Ø®Ø§ØµØ© Ø¨Ùƒ Ø¨Ù†Ø¬Ø§Ø­! ØªÙˆØ¬Ù‡ Ø¥Ù„ÙŠÙ‡Ø§ Ù‡Ù†Ø§: ${room}` });
            addLiveBotLog(`New privatized Support Channel ticket room opened for: ${interaction.user.tag}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: "Ù„Ù… ÙŠÙ…Ù„Ùƒ Ø§Ù„Ø¨ÙˆØª ØµÙ„Ø§Ø­ÙŠØ§Øª ÙƒØ§ÙÙŠØ© Ù„Ø¥Ù†Ø´Ø§Ø¡ ÙˆØ¥Ø¹Ø¯Ø§Ø¯ ØºØ±Ù Ø§Ù„ØªØ°Ø§ÙƒØ±!" });
          }
          return;
        }

        // C. Welcome Ticket Close Execution
        if (customId === 'close_ticket') {
          await interaction.reply({ content: "Ø¬Ø§Ø±ÙŠ Ù‚Ø±Ø§Ø¡Ø© Ø§Ù„Ø±Ø³Ø§Ø¦Ù„ØŒ ØªÙˆÙ„ÙŠØ¯ Ù…Ù„Ù Ø§Ù„Ø£Ø±Ø´ÙŠÙ ÙˆØ¥ØºÙ„Ø§Ù‚ Ø§Ù„ØºØ±ÙØ© Ù†Ù‡Ø§Ø¦ÙŠÙ‹Ø§ Ø¨Ø¹Ø¯ 5 Ø«ÙˆØ§Ù†Ù..." });
          try {
            let transcriptText = `==================================================\n`;
            transcriptText += `TICKET TRANSCRIPT (Ø£Ø±ÙØ´ÙŠÙ Ø§Ù„Ù…Ø­Ø§Ø¯Ø«Ø© Ù„ØºØ±ÙØ© Ø§Ù„ØªØ°ÙƒØ±Ø©)\n`;
            transcriptText += `==================================================\n`;
            transcriptText += `Ø§Ø³Ù… Ø§Ù„ØºØ±ÙØ© (Channel Name): ${(interaction.channel as any).name}\n`;
            transcriptText += `Ø£ØºÙ„Ù‚Øª Ø¨ÙˆØ§Ø³Ø·Ø© (Closed By): ${interaction.user.tag} (${interaction.user.id})\n`;
            transcriptText += `ØªØ§Ø±ÙŠØ® Ø§Ù„Ø¥ØºÙ„Ø§Ù‚ (Closed At): ${new Date().toLocaleString('ar-EG')}\n`;
            transcriptText += `==================================================\n\n`;

            try {
              const fetchedMessages = await (interaction.channel as any).messages.fetch({ limit: 100 });
              const sorted = Array.from(fetchedMessages.values()).reverse() as any[];
              for (const msg of sorted) {
                const timestamp = msg.createdAt ? new Date(msg.createdAt).toLocaleString('ar-EG') : "Unknown";
                const author = msg.author ? `${msg.author.tag} (${msg.author.id})` : "System/Unknown";
                let msgContent = msg.content || "";
                
                if (msg.attachments && msg.attachments.size > 0) {
                  const attachmentsUrls = Array.from(msg.attachments.values()).map((a: any) => a.url).join(", ");
                  msgContent += ` [Ø§Ù„Ù…Ø±ÙÙ‚Ø§Øª: ${attachmentsUrls}]`;
                }

                if (msg.embeds && msg.embeds.length > 0) {
                  const embedsText = msg.embeds.map((emb: any) => {
                    let text = `[Embed: `;
                    if (emb.title) text += `Title: ${emb.title} | `;
                    if (emb.description) text += `Description: ${emb.description}`;
                    text += `]`;
                    return text;
                  }).join(" ");
                  msgContent += ` ${embedsText}`;
                }

                transcriptText += `[${timestamp}] ${author}:\n  ${msgContent}\n\n`;
              }
            } catch (fetchErr: any) {
              transcriptText += `ÙØ´Ù„ Ø¬Ù„Ø¨ Ø±Ø³Ø§Ø¦Ù„ Ø§Ù„Ù…Ø­Ø§Ø¯Ø«Ø© Ø§Ù„ÙƒØ§Ù…Ù„Ø©: ${fetchErr.message || fetchErr}\n`;
            }

            transcriptText += `\n==================================================\n`;
            transcriptText += `Ù†Ù‡Ø§ÙŠØ© Ù…Ù„Ù Ø§Ù„Ø£Ø±Ø´ÙŠÙ (End of Ticket Transcript)\n`;
            transcriptText += `==================================================\n`;

            const buffer = Buffer.from(transcriptText, 'utf-8');
            const attachment = new AttachmentBuilder(buffer, { name: `transcript-${(interaction.channel as any).name}.txt` });

            if (ticket?.logChannelId) {
              const logChan = interaction.guild?.channels.cache.get(ticket.logChannelId) as any;
              if (logChan) {
                await logChan.send({
                  embeds: [new EmbedBuilder()
                    .setTitle("Ø£Ø±Ø´ÙŠÙ ÙˆØ¥ØºÙ„Ø§Ù‚ ØªØ°ÙƒØ±Ø©")
                    .setDescription(`ØªÙ… Ø¥ØºÙ„Ø§Ù‚ Ø§Ù„ØºØ±ÙØ© **${(interaction.channel as any).name}** Ø¨ÙˆØ§Ø³Ø·Ø© **${interaction.user.tag}**.\n\n ØªÙ… Ø¥Ø±ÙØ§Ù‚ Ø³Ø¬Ù„ Ø§Ù„Ø£Ø±Ø´ÙŠÙ Ø§Ù„ÙƒØ§Ù…Ù„ (Transcript.txt) Ø£Ø¯Ù†Ø§Ù‡ Ù„Ù„Ù…Ø±Ø§Ø¬Ø¹Ø© Ø§Ù„Ø¥Ø¯Ø§Ø±ÙŠØ© ÙˆØ³Ø¬Ù„Ø§Øª Ø§Ù„Ø£Ø±Ø´ÙØ©.`)
                    .setColor(15158332)
                    .setTimestamp()
                  ],
                  files: [attachment]
                }).catch(() => {});
              }
            }
          } catch (err) {}

          setTimeout(async () => {
            await interaction.channel?.delete().catch(() => {});
          }, 5000);
          addLiveBotLog(`Closed support room: ${(interaction.channel as any).name}`, 'EVENT');
          return;
        }

        // Suggestions Board Apply Form Launcher
        if (customId === 'submit_suggestion_btn') {
          if (!suggestion || !suggestion.enabled) {
            return interaction.reply({ content: "Ù†Ø¸Ø§Ù… Ø§Ù„Ù…Ù‚ØªØ±Ø­Ø§Øª Ù…Ø¹Ø·Ù„ ÙˆÙ…ØºÙ„Ù‚ Ø­Ø§Ù„ÙŠØ§Ù‹.", ephemeral: true });
          }

          const modal = new ModalBuilder()
            .setCustomId('submit_suggestion_modal')
            .setTitle('ØªÙ‚Ø¯ÙŠÙ… Ø§Ù‚ØªØ±Ø§Ø­ Ø¬Ø¯ÙŠØ¯');

          const input = new TextInputBuilder()
            .setCustomId('suggestion_text_input')
            .setLabel('Ø§ÙƒØªØ¨ Ø§Ù‚ØªØ±Ø§Ø­Ùƒ Ø¨Ø§Ù„ØªÙØµÙŠÙ„ | Type your suggestion:')
            .setPlaceholder('ÙŠØ±Ø¬Ù‰ ÙƒØªØ§Ø¨Ø© Ù…Ù‚ØªØ±Ø­Ùƒ Ø§Ù„ÙØ¹Ø§Ù„ Ù‡Ù†Ø§ Ù„Ù…Ø³Ø§Ø¹Ø¯ØªÙ†Ø§ ÙÙŠ ØªØ·ÙˆÙŠØ± Ø§Ù„Ø³ÙŠØ±ÙØ±...')
            .setStyle(TextInputStyle.Paragraph)
            .setRequired(true);

          const row = new ActionRowBuilder<any>().addComponents(input);
          modal.addComponents(row);

          await interaction.showModal(modal);
          return;
        }

        // D. Recruiting Board Apply Form Launcher
        if (customId === 'apply_staff') {
          if (!staffApp || !staffApp.enabled) {
            return interaction.reply({ content: "Ø§Ù„ØªÙ‚Ø¯ÙŠÙ… Ù…ØºÙ„Ù‚ ÙˆÙ…Ø­Ø¬ÙˆØ¨ Ø­Ø§Ù„ÙŠØ§Ù‹.", ephemeral: true });
          }

          const rQ = staffApp.questions || [];
          if (rQ.length === 0) {
            return interaction.reply({ content: "Ù„Ù… ÙŠØªÙ… Ø¥Ø¹Ø¯Ø§Ø¯ Ø§Ø³ØªØ¨ÙŠØ§Ù† Ø£Ø³Ø¦Ù„Ø© Ù„Ù„Ø¨ÙˆØª.", ephemeral: true });
          }

          const modal = new ModalBuilder()
            .setCustomId('staff_app_modal')
            .setTitle('Ø·Ù„Ø¨ Ø§Ù„Ø§Ù†Ø¶Ù…Ø§Ù… Ù„Ø·Ø§Ù‚Ù… Ø§Ù„Ø¥Ø¯Ø§Ø±Ø©');

          const rows: any[] = [];
          rQ.slice(0, 5).forEach((q: string, idx: number) => {
            const input = new TextInputBuilder()
              .setCustomId(`q_${idx}`)
              .setLabel(q.length > 45 ? q.slice(0, 42) + '...' : q)
              .setPlaceholder('Ø§ÙƒØªØ¨ Ø¥Ø¬Ø§Ø¨ØªÙƒ Ø§Ù„ÙˆØ§Ø¶Ø­Ø© Ù‡Ù†Ø§...')
              .setStyle(TextInputStyle.Paragraph)
              .setRequired(true);
            rows.push(new ActionRowBuilder<any>().addComponents(input));
          });

          modal.addComponents(rows);
          await interaction.showModal(modal);
          return;
        }

        // E. Employee Leaves Apply Form Launcher (Leave)
        if (customId === 'hr_apply_leave') {
          if (!leaveConfig || !leaveConfig.enabled) {
            return interaction.reply({ content: "ØªÙ‚Ø¯ÙŠÙ… Ø§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø§Øª ÙˆØ§Ù„Ø¥Ø¬Ø§Ø²Ø§Øª Ù…Ø¹Ø·Ù„ Ø­Ø§Ù„ÙŠØ§Ù‹.", ephemeral: true });
          }

          const modal = new ModalBuilder()
            .setCustomId('hr_leave_modal')
            .setTitle('ØªÙ‚Ø¯ÙŠÙ… Ø·Ù„Ø¨ Ø¥Ø¬Ø§Ø²Ø© Ù…Ø¤Ù‚ØªØ©');

          const rInput = new TextInputBuilder()
            .setCustomId('leave_reason')
            .setLabel('Ø§Ù„Ø³Ø¨Ø¨ Ø§Ù„ÙØ¹Ù„ÙŠ ÙˆØ§Ù„Ù…Ø¯Ø© Ø§Ù„Ù…Ù‚ØªØ±Ø­Ø© Ù„Ù„Ø¥Ø¬Ø§Ø²Ø©')
            .setPlaceholder('Ø­Ø¯Ø¯ Ù…Ø¯Ø© ØºÙŠØ§Ø¨Ùƒ ÙˆØ¸Ø±ÙˆÙ Ø§Ù„Ø¥Ø¬Ø§Ø²Ø© Ø¨Ø§Ù„ØªÙØµÙŠÙ„...')
            .setRequired(true)
            .setStyle(TextInputStyle.Paragraph);

          modal.addComponents(
            new ActionRowBuilder<any>().addComponents(rInput)
          );

          await interaction.showModal(modal);
          return;
        }

        // Employee Resignation Apply Form Launcher (Resignation)
        if (customId === 'hr_apply_resignation') {
          if (!leaveConfig || !leaveConfig.enabled) {
            return interaction.reply({ content: "ØªÙ‚Ø¯ÙŠÙ… Ø§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø§Øª ÙˆØ§Ù„Ø¥Ø¬Ø§Ø²Ø§Øª Ù…Ø¹Ø·Ù„ Ø­Ø§Ù„ÙŠØ§Ù‹.", ephemeral: true });
          }

          const modal = new ModalBuilder()
            .setCustomId('hr_resignation_modal')
            .setTitle('ØªÙ‚Ø¯ÙŠÙ… Ø·Ù„Ø¨ Ø§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø© Ø§Ù„Ø±Ø³Ù…ÙŠØ©');

          const rInput = new TextInputBuilder()
            .setCustomId('resignation_reason')
            .setLabel('Ø§Ù„Ø£Ø³Ø¨Ø§Ø¨ Ø§Ù„ÙØ¹Ø§Ù„Ø© Ù„ØªÙ‚Ø¯ÙŠÙ… Ø·Ù„Ø¨ Ø§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø©')
            .setPlaceholder('ÙŠØ±Ø¬Ù‰ ÙƒØªØ§Ø¨Ø© Ø£Ø³Ø¨Ø§Ø¨ Ø§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø© ÙˆØªÙˆØ¶ÙŠØ­ Ø±ØºØ¨ØªÙƒ Ø¨Ø§Ù„ØªÙØµÙŠÙ„...')
            .setRequired(true)
            .setStyle(TextInputStyle.Paragraph);

          modal.addComponents(
            new ActionRowBuilder<any>().addComponents(rInput)
          );

          await interaction.showModal(modal);
          return;
        }

        // F. Leave requests Approve/Reject Admin handles
        if (customId.startsWith('hr_approve_') || customId.startsWith('hr_reject_')) {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: "ØµÙ„Ø§Ø­ÙŠØ§ØªÙƒ Ø¶Ø¹ÙŠÙØ© Ù„ØªÙ†ÙÙŠØ° Ø§Ù„Ù…Ø¹Ø§Ù‡Ø¯Ø©.", ephemeral: true });
          }
          await interaction.deferReply({ ephemeral: true });
          const isApprove = customId.startsWith('hr_approve_');
          
          let requestType: 'leave' | 'resignation' = 'leave';
          let userId = '';
          if (customId.includes('_leave_')) {
            requestType = 'leave';
            userId = customId.replace(isApprove ? 'hr_approve_leave_' : 'hr_reject_leave_', '');
          } else if (customId.includes('_resignation_')) {
            requestType = 'resignation';
            userId = customId.replace(isApprove ? 'hr_approve_resignation_' : 'hr_reject_resignation_', '');
          } else {
            userId = customId.replace(isApprove ? 'hr_approve_' : 'hr_reject_', '');
          }

          try {
            const target = await interaction.guild?.members.fetch(userId).catch(() => null);
            if (target) {
              let text = '';
              if (requestType === 'leave') {
                text = isApprove
                  ? "Ù†ÙˆØ¯ Ø¥Ø¹Ù„Ø§Ù…Ùƒ Ø¨Ø£Ù†Ù‡ ØªÙ… **Ø§Ù„Ù…ÙˆØ§ÙÙ‚Ø© Ø¹Ù„Ù‰ Ø·Ù„Ø¨ Ø¥Ø¬Ø§Ø²ØªÙƒ** Ø§Ù„Ø¥Ø¯Ø§Ø±ÙŠØ© ÙÙŠ Ø§Ù„Ø³ÙŠØ±ÙØ± Ø¨Ù†Ø¬Ø§Ø­ ÙˆØ§Ù„Ø§Ø¹ØªÙ…Ø§Ø¯."
                  : "Ù†ÙˆØ¯ Ø¥Ø¹Ù„Ø§Ù…Ùƒ Ø¨Ø£Ù†Ù‡ ØªÙ… **Ø§Ù„Ø§Ø¹ØªØ±Ø§Ø¶ ÙˆØ±ÙØ¶ Ø·Ù„Ø¨ Ø¥Ø¬Ø§Ø²ØªÙƒ** Ø§Ù„Ø¥Ø¯Ø§Ø±ÙŠØ© Ø§Ù„Ø³Ø§Ø¨Ù‚Ø© Ù†Ø¸Ø±Ø§Ù‹ Ù„Ù„Ø­Ø§Ø¬Ø© Ø§Ù„Ù‡Ø§Ù…Ø© Ù„Ù„Ø¹Ù…Ù„.";
                
                // Add leave role if configured
                if (isApprove && leaveConfig?.leaveRoleId) {
                  const role = interaction.guild?.roles.cache.get(leaveConfig.leaveRoleId) || 
                               interaction.guild?.roles.cache.find((r: any) => r.name.toLowerCase() === leaveConfig.leaveRoleId?.toLowerCase() || r.id === leaveConfig.leaveRoleId);
                  if (role) {
                    await target.roles.add(role).catch(() => {});
                  }
                }
              } else {
                text = isApprove
                  ? "ØªÙ… **Ø§Ù„Ù…ÙˆØ§ÙÙ‚Ø© Ø¹Ù„Ù‰ Ø·Ù„Ø¨ Ø§Ø³ØªÙ‚Ø§Ù„ØªÙƒ Ø±Ø³Ù…ÙŠÙ‹Ø§** ÙˆØ³Ø­Ø¨ ÙƒØ§ÙØ© Ø±ØªØ¨Ùƒ ÙˆØµÙ„Ø§Ø­ÙŠØ§ØªÙƒ ÙˆØªØ³ÙˆÙŠÙ‡ Ù…Ø³ØªØ­Ù‚Ø§ØªÙƒ Ø§Ù„Ø¥Ø¯Ø§Ø±ÙŠØ©. Ù†Ø´ÙƒØ±Ùƒ Ø¹Ù„Ù‰ ÙØªØ±ØªÙƒ ÙˆØ®Ø¯Ù…ØªÙƒ."
                  : "ØªÙ… **Ø±ÙØ¶ Ø·Ù„Ø¨ Ø§Ø³ØªÙ‚Ø§Ù„ØªÙƒ Ø§Ù„Ø¥Ø¯Ø§Ø±ÙŠØ©**. ÙŠØ±Ø¬Ù‰ Ù…Ø±Ø§Ø¬Ø¹Ø© Ø§Ù„Ø¥Ø¯Ø§Ø±Ø© Ø§Ù„Ø¹Ù„ÙŠØ§ Ù„Ù„ØªÙØ§Ù‡Ù… ÙˆØªØ³ÙˆÙŠØ© Ø§Ù„Ø£ÙˆØ¶Ø§Ø¹ Ø¨Ø´ÙƒÙ„ Ø¯Ø§Ø®Ù„ÙŠ.";
                
                // Remove resignation roles if configured
                if (isApprove && leaveConfig?.resignationRemoveRoleIds) {
                  const roleIds = leaveConfig.resignationRemoveRoleIds.split(',').map((id: string) => id.trim()).filter(Boolean);
                  for (const rId of roleIds) {
                    const role = interaction.guild?.roles.cache.get(rId) || 
                                 interaction.guild?.roles.cache.find((r: any) => r.name.toLowerCase() === rId.toLowerCase() || r.id === rId);
                    if (role) {
                      await target.roles.remove(role).catch(() => {});
                    }
                  }
                }
              }
              await target.send({ content: text }).catch(() => {});
            }

            const orig = interaction.message.embeds[0];
            const updated = EmbedBuilder.from(orig)
              .setTitle(orig.title + (isApprove ? "[Ù…Ù‚Ø¨ÙˆÙ„Ø© Ø¥Ø¯Ø§Ø±ÙŠØ§Ù‹ ]" : "[Ù…Ø±ÙÙˆØ¶Ø© Ø¥Ø¯Ø§Ø±ÙŠØ§Ù‹ ]"))
              .setColor(isApprove ? 3066993 : 15158332)
              .setFooter({ text: `Ø§Ù„Ù…ÙˆÙ‚Ù‘Ø¹: ${interaction.user.tag}` });

            await interaction.message.edit({ embeds: [updated], components: [] }).catch(() => {});
            await interaction.editReply({ content: "ØªÙ… ØªÙˆÙ‚ÙŠØ¹ Ø§Ù„Ù…Ø¹Ø§Ù…Ù„Ø© Ø¨Ø§Ù„Ø®Ø§Øµ ÙˆØ§Ø¹ØªÙ…Ø§Ø¯Ù‡Ø§ Ø¨Ù†Ø¬Ø§Ø­!" });
            addLiveBotLog(`HR petition (${requestType}) processed successfully [${isApprove ? "Approved" : "Rejected"}] for User UID: ${userId}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `ÙØ´Ù„ Ø§Ù„ØªØ³ÙŠÙŠØ±: ${err.message}` });
          }
          return;
        }

        // G. Staff recruiting candidates Approve/Reject Admin handles
        if (customId.startsWith('staff_approve_') || customId.startsWith('staff_reject_')) {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: "Ù„ÙŠØ³ Ù„Ø¯ÙŠÙƒ Ø§Ù„Ø£Ù‚Ø¯Ù…ÙŠØ© Ø§Ù„ÙƒØ§ÙÙŠØ© Ù„ØªÙ‚Ø±ÙŠØ± Ø´Ø¤ÙˆÙ† Ø§Ù„ØªØ¹ÙŠÙŠÙ†Ø§Øª.", ephemeral: true });
          }
          await interaction.deferReply({ ephemeral: true });
          const isApprove = customId.startsWith('staff_approve_');
          const userId = customId.replace(isApprove ? 'staff_approve_' : 'staff_reject_', '');

          try {
            const target = await interaction.guild?.members.fetch(userId).catch(() => null);
            if (target) {
              const rule = isApprove
                ? (staffApp.autoMessageOnApprove || "Application Accepted!")
                : (staffApp.autoMessageOnReject || "Thank you. App Rejected.");
              
              const text = rule
                .replace(/{user}/g, target.toString())
                .replace(/{username}/g, target.user.username);
              
              await target.send({ content: text }).catch(() => {});

              // Auto-assign role on approval
              if (isApprove && staffApp?.approvedRoleId) {
                const role = interaction.guild?.roles.cache.get(staffApp.approvedRoleId) || 
                             interaction.guild?.roles.cache.find((r: any) => r.name.toLowerCase() === staffApp.approvedRoleId?.toLowerCase() || r.id === staffApp.approvedRoleId);
                if (role) {
                  await target.roles.add(role).catch(() => {});
                }
              }
            }

            const orig = interaction.message.embeds[0];
            const updated = EmbedBuilder.from(orig)
              .setTitle(orig.title + (isApprove ? "[ØªÙ… Ù‚Ø¨ÙˆÙ„ Ø§Ù„ØªÙˆØ¸ÙŠÙ ]" : "[ØªÙ… Ø±ÙØ¶ Ø§Ù„Ø·Ù„Ø¨ ]"))
              .setColor(isApprove ? 3066993 : 15158332)
              .setFooter({ text: `Ø§Ù„Ø¹Ù…ÙŠØ¯ Ø§Ù„Ù…Ø³Ø¤ÙˆÙ„: ${interaction.user.tag}` });

            await interaction.message.edit({ embeds: [updated], components: [] }).catch(() => {});
            await interaction.editReply({ content: "ØªÙ… ØªÙˆÙ‚ÙŠØ¹ ÙˆØ§Ø³ØªØ¯Ø¹Ø§Ø¡ Ø§Ù„Ø¹Ù‚Ø¯ ÙˆØ¥Ø¨Ù„Ø§Øº Ø§Ù„Ù…ØªØ·ÙˆØ¹ Ø¨Ø§Ù„Ø®Ø§Øµ." });
            addLiveBotLog(`Staff Recruiting decision closed [${isApprove ? 'Admitted' : 'Dismissed'}] for user candidate UID: ${userId}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `ÙØ´Ù„ Ø§Ù„ØªÙˆØ¸ÙŠÙ: ${err.message}` });
          }
          return;
        }
      }

      // SELECT MENU INTERACTIONS
      if (interaction.isStringSelectMenu()) {
        const { customId, values } = interaction;
        if (customId === 'open_ticket_select') {
          await interaction.deferReply({ ephemeral: true });
          const chosenTypeId = values[0];
          const selectedType = ticket.ticketTypes?.find((t: any) => t.id === chosenTypeId);
          
          if (!selectedType) {
            return interaction.editReply({ content: "Ø¹Ø°Ø±Ø§Ù‹ØŒ Ù„Ù… Ù†ØªÙ…ÙƒÙ† Ù…Ù† ØªØ­Ø¯ÙŠØ¯ Ø§Ù„ÙØ¦Ø© Ø£Ùˆ Ø§Ù„Ù‚Ø³Ù… Ø§Ù„Ù…Ø®ØªØ§Ø± Ù„Ù„ØªØ°ÙƒØ±Ø©." });
          }

          try {
            const roomName = `-${selectedType.emoji || 'ØªÙƒØª'}-${selectedType.name.toLowerCase().replace(/\s+/g, '-')}-${interaction.user.username.toLowerCase()}`;
            const exists = interaction.guild?.channels.cache.find((c: any) => c.name === roomName);
            if (exists) {
              return interaction.editReply({ content: `Ù„Ø¯ÙŠÙƒ ØªØ°ÙƒØ±Ø© Ø¯Ø¹Ù… ÙÙ†ÙŠ Ù…ÙØªÙˆØ­Ø© Ø¨Ø§Ù„ÙØ¹Ù„ ÙÙŠ Ù‡Ø°Ø§ Ø§Ù„Ù‚Ø³Ù…: ${exists}` });
            }

            // Create private text room channel in server
            const room = await interaction.guild?.channels.create({
              name: roomName,
              type: 0, // Text Channel
              permissionOverwrites: [
                {
                  id: interaction.guild.id,
                  deny: [PermissionFlagsBits.ViewChannel] // Hide for everyone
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
            } as any);

            const categoryPrefix = selectedType.ticketCategoryName || ticket?.ticketCategoryName || "ØªØ°Ø§ÙƒØ± Ø§Ù„Ø¯Ø¹Ù… Open Tickets";
            let cat = interaction.guild?.channels.cache.get(categoryPrefix) as any;
            if (!cat) {
              cat = interaction.guild?.channels.cache.find((c: any) => c.name.toLowerCase().includes(categoryPrefix.toLowerCase()) && c.type === 4);
            }
            if (cat && room) {
              await (room as any).setParent(cat.id).catch(() => {});
            }

            const closeRow = new ActionRowBuilder<any>().addComponents(
              new ButtonBuilder()
                .setCustomId('close_ticket')
                .setLabel('Ø¥ØºÙ„Ø§Ù‚ Ø§Ù„ØªØ°ÙƒØ±Ø© Close Ticket')
                .setStyle(ButtonStyle.Danger)
            );

            const welcomeText = selectedType.welcomeMessage || ticket?.welcomeMessage || "Ø³ÙŠØªÙˆØ§ØµÙ„ Ù…Ø¹Ùƒ ÙƒØ§Ø¨ØªÙ† Ø§Ù„Ø¥Ø¯Ø§Ø±Ø© Ù‚Ø±ÙŠØ¨Ø§Ù‹ Ø¨Ù…Ø¬Ø±Ø¯ ØªÙˆÙØ±Ù‡. ÙŠØ±Ø¬Ù‰ ØªÙˆØ¶ÙŠØ­ Ø§Ø³ØªÙØ³Ø§Ø±Ùƒ.";
            const ticketEmbed = new EmbedBuilder()
              .setTitle(`ØªØ°ÙƒØ±Ø© Ø¬Ø¯ÙŠØ¯Ø©: ${selectedType.emoji || ''} ${selectedType.name}`)
              .setDescription(`Ù…Ø±Ø­Ø¨Ø§Ù‹ Ø¨Ùƒ ÙŠØ§ ${interaction.user}!\n\n${welcomeText}`)
              .setColor(3447003)
              .setTimestamp();
            if (ticket?.botName) ticketEmbed.setFooter({ text: ticket.botName });

            if (room) {
              await (room as any).send({
                content: `${interaction.user} | @here`,
                embeds: [ticketEmbed],
                components: [closeRow]
              });
            }

            await interaction.editReply({ content: `ØªÙ… Ø¥Ù†Ø´Ø§Ø¡ ØªØ°ÙƒØ±Ø© Ø§Ù„Ø¯Ø¹Ù… Ø§Ù„ÙÙ†ÙŠ Ø§Ù„Ø®Ø§ØµØ© Ø¨Ùƒ Ø¨Ù†Ø¬Ø§Ø­! ØªÙˆØ¬Ù‡ Ø¥Ù„ÙŠÙ‡Ø§ Ù‡Ù†Ø§: ${room}` });
            addLiveBotLog(`New privatized Support Channel ticket room opened for: ${interaction.user.tag} in section [${selectedType.name}]`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `Ù„Ù… ÙŠÙ…Ù„Ùƒ Ø§Ù„Ø¨ÙˆØª ØµÙ„Ø§Ø­ÙŠØ§Øª ÙƒØ§ÙÙŠØ© Ù„Ø¥Ù†Ø´Ø§Ø¡ ÙˆØ¥Ø¹Ø¯Ø§Ø¯ ØºØ±Ù Ø§Ù„ØªØ°Ø§ÙƒØ±! Ø§Ù„Ø®Ø·Ø£: ${err.message}` });
          }
          return;
        }

        // Rules category select handle
        if (customId === 'select_rules_category' && rulesBot?.enabled) {
          await interaction.deferReply({ ephemeral: true });
          const catId = values[0];
          const cat = rulesBot.categories?.find((c: any) => c.id === catId);
          if (!cat) {
            return interaction.editReply({ content: "Ø§Ù„Ù‚Ø³Ù… ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯." });
          }
          const lawsIntro = `**Ù‚Ø§Ø¦Ù…Ø© Ø§Ù„Ù‚ÙˆØ§Ù†ÙŠÙ† ÙˆØ§Ù„Ø£Ù†Ø¸Ù…Ø© Ø§Ù„Ø±Ø³Ù…ÙŠØ© ØªØ­Øª Ù…Ø³Ù…Ù‰ [ ${cat.name} ]:**\n\n` + 
            cat.rules.map((rule: string, index: number) => `**Ø§Ù„Ø¨Ù†Ø¯ (${index+1}):** ${rule}`).join("\n\n");
          
          const embed = new EmbedBuilder()
            .setTitle(`${cat.icon || ''} Ù„Ø§Ø¦Ø­Ø©: ${cat.name}`)
            .setDescription(lawsIntro || "Ù„Ø§ ØªÙˆØ¬Ø¯ Ø¨Ù†ÙˆØ¯ Ù…Ø¶Ø§ÙØ© Ø¨Ø¯Ø§Ø®Ù„ Ù‡Ø°Ù‡ Ø§Ù„Ù…Ø¬Ù…ÙˆØ¹Ø© Ø­Ø§Ù„ÙŠØ§Ù‹.")
            .setColor(parseColor(rulesBot.embedColor, 10181046))
            .setTimestamp();
            
          if (rulesBot.botName) {
            embed.setFooter({ text: rulesBot.botName });
          }
          
          await interaction.editReply({ embeds: [embed] });
          return;
        }
      }

      // MODALS FORM RECEIVED
      if (interaction.type === 5) {
        const { customId } = interaction;

        // Recruitments form submit
        if (customId === 'staff_app_modal') {
          await interaction.deferReply({ ephemeral: true });
          try {
            const rQ = staffApp.questions || [];
            const answers: { q: string, a: string }[] = [];
            rQ.slice(0, 5).forEach((item: string, idx: number) => {
              answers.push({
                q: item,
                a: interaction.fields.getTextInputValue(`q_${idx}`) || "Ø¨Ù„Ø§ Ø¥Ø¬Ø§Ø¨Ø©"
              });
            });

            const embed = new EmbedBuilder()
              .setTitle("Ø·Ù„Ø¨ Ø¹Ø¶ÙˆÙŠØ© Ø¬Ø¯ÙŠØ¯ Ø·Ø§Ù‚Ù… Ø§Ù„Ø¥Ø¯Ø§Ø±Ø©")
              .setDescription(`ØªÙ‚Ø¯Ù‘Ù… Ø§Ù„Ø³ÙŠØ±Ø© Ø§Ù„Ø°Ø§ØªÙŠØ© Ø¨ÙˆØ§Ø³Ø·Ø© Ø§Ù„Ø¹Ø¶Ùˆ: ${interaction.user} (${interaction.user.tag})\nID: \`${interaction.user.id}\``)
              .setColor(3447003)
              .setTimestamp();

            answers.forEach((ans, idx) => {
              embed.addFields({ name: `${idx + 1}. ${ans.q}`, value: ans.a });
            });

            const row = new ActionRowBuilder<any>().addComponents(
              new ButtonBuilder()
                .setCustomId(`staff_approve_${interaction.user.id}`)
                .setLabel("Ù‚Ø¨ÙˆÙ„ Ø§Ù„ØªØ¹ÙŠÙŠÙ† Approve")
                .setStyle(ButtonStyle.Success),
              new ButtonBuilder()
                .setCustomId(`staff_reject_${interaction.user.id}`)
                .setLabel("Ø±ÙØ¶ Ø§Ù„ØªØ¹ÙŠÙŠÙ† Reject")
                .setStyle(ButtonStyle.Danger)
            );

            let audit = null;
            if (staffApp?.reviewChannelId) {
              audit = interaction.guild?.channels.cache.get(staffApp.reviewChannelId) as any;
            }
            if (!audit) {
              audit = interaction.guild?.channels.cache.find((c: any) => c.name.toLowerCase().includes("ØªÙ‚Ø¯ÙŠÙ…Ø§Øª") || c.name.toLowerCase().includes("staff")) as any;
            }
            if (!audit) {
              audit = interaction.guild?.channels.cache.find((c: any) => c.type === 0) as any; // general text room
            }

            if (audit) {
              await audit.send({ embeds: [embed], components: [row] });
            }

            await interaction.editReply({ content: "ØªÙ… ØªØ³ÙŠÙŠØ± Ø·Ù„Ø¨ ØªÙ‚Ø¯ÙŠÙ…Ùƒ Ø¨Ù†Ø¬Ø§Ø­! Ø³ÙŠØªÙ… Ù…Ø±Ø§Ø¬Ø¹ØªÙ‡ Ù…Ù† Ù‚Ø¨Ù„ Ø§Ù„Ø§Ø³ØªØ®Ø¨Ø§Ø±Ø§Øª ÙˆØ¹Ù…Ø¯Ø§Ø¡ Ø§Ù„Ø³ÙŠØ±ÙØ± ÙˆØ¥Ø¨Ù„Ø§ØºÙƒ Ø¨Ø§Ù„Ù†ÙŠØ§Ø¨Ø© ÙÙŠ Ø£Ù‚Ø±Ø¨ ÙˆÙ‚Øª." });
            addLiveBotLog(`Staff Recruiting questionnaire answers captured for applicant: ${interaction.user.tag}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `Ø¹Ø°Ø±Ø§Ù‹ Ù„Ù… ØªÙƒØªÙ…Ù„ Ø¹Ù…Ù„ÙŠØ© Ø§Ù„ØªØ³Ù„ÙŠÙ…: ${err.message}` });
          }
          return;
        }

        // Suggestions modal submit
        if (customId === 'submit_suggestion_modal') {
          await interaction.deferReply({ ephemeral: true });
          try {
            const text = interaction.fields.getTextInputValue('suggestion_text_input');
            if (!text || text.trim().length === 0) {
              return interaction.editReply({ content: "Ù„Ø§ ÙŠÙ…ÙƒÙ† Ø¥Ø±Ø³Ø§Ù„ Ø§Ù‚ØªØ±Ø§Ø­ ÙØ§Ø±Øº." });
            }

            const suggestEmbed = new EmbedBuilder()
              .setTitle("Ø§Ù‚ØªØ±Ø§Ø­ Ø¬Ø¯ÙŠØ¯ | New Suggestion")
              .setDescription(text)
              .setColor(parseColor(suggestion.embedColor, 15859727))
              .setTimestamp();

            if (suggestion.anonymous) {
              suggestEmbed.setAuthor({ name: "Ø¹Ø¶Ùˆ Ù…Ø³Ø§Ù‡Ù… | Anonymous Member" });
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

            // Find target suggestions channel
            let targetChannel = null;
            if (suggestion?.channelId) {
              const rawInput = suggestion.channelId.toString().trim();
              const matchDigits = rawInput.match(/\d+/);
              const cleanSugId = matchDigits ? matchDigits[0] : rawInput;
              
              targetChannel = interaction.guild?.channels.cache.get(cleanSugId);
              if (!targetChannel) {
                targetChannel = interaction.guild?.channels.cache.find((c: any) => 
                  c.id === cleanSugId ||
                  c.name.toLowerCase() === cleanSugId.toLowerCase() ||
                  c.name.toLowerCase().includes(cleanSugId.toLowerCase())
                );
              }
            }

            if (!targetChannel) {
              targetChannel = interaction.channel;
            }

            const sentMsg = await targetChannel.send({ embeds: [suggestEmbed] });
            addLiveBotLog(`Generated fresh suggestion embed from ${suggestion.anonymous ? 'Anonymous' : interaction.user.tag} in channel ${targetChannel.name || 'Current Channel'}.`, 'EVENT');
            
            if (suggestion.autoReact) {
              await sentMsg.react('').catch(() => {});
              await sentMsg.react('').catch(() => {});
            }

            // Also keep track of the suggestion locally on-dashboard if we want!
            if (!suggestion.suggestionsList) suggestion.suggestionsList = [];
            suggestion.suggestionsList.push({
              id: crypto.randomUUID(),
              username: interaction.user.tag,
              userId: interaction.user.id,
              text: text,
              votesUp: 0,
              votesDown: 0,
              status: "pending",
              timestamp: new Date().toLocaleTimeString()
            });

            await interaction.editReply({ content: `ØªÙ… ØªÙ‚Ø¯ÙŠÙ… Ø§Ù‚ØªØ±Ø§Ø­Ùƒ Ø¨Ù†Ø¬Ø§Ø­ ÙÙŠ Ù‚Ù†Ø§Ø© ${targetChannel}!` });
          } catch (err: any) {
            await interaction.editReply({ content: `Ø¹Ø°Ø±Ø§Ù‹ Ù„Ù… ØªÙƒØªÙ…Ù„ Ø¹Ù…Ù„ÙŠØ© ØªÙ‚Ø¯ÙŠÙ… Ø§Ù„Ø§Ù‚ØªØ±Ø§Ø­: ${err.message}` });
          }
          return;
        }

        // Leaves request form submit
        if (customId === 'hr_leave_modal') {
          await interaction.deferReply({ ephemeral: true });
          try {
            const leaveReason = interaction.fields.getTextInputValue('leave_reason');

            const embed = new EmbedBuilder()
              .setTitle("Ø·Ù„Ø¨ Ø¥Ø¬Ø§Ø²Ø© Ø¥Ø¯Ø§Ø±ÙŠØ© Ù…Ø¤Ù‚ØªØ© Ø¬Ø¯ÙŠØ¯")
              .setDescription(`Ù‚Ø¯Ù‘Ù… Ø¨ÙˆØ§Ø³Ø·Ø© Ø§Ù„Ù…ÙˆØ¸Ù Ø§Ù„Ø¥Ø¯Ø§Ø±ÙŠ: ${interaction.user} (${interaction.user.tag})`)
              .setColor(3447003)
              .addFields(
                { name: "Ù†ÙˆØ¹ Ø§Ù„ØªÙ…Ø§Ø³", value: "Ø¥Ø¬Ø§Ø²Ø© Ù…Ø¤Ù‚ØªØ©", inline: true },
                { name: "Ø´Ø±Ø­ Ø§Ù„Ø£Ø³Ø¨Ø§Ø¨ ÙˆØ§Ù„Ù…Ø¯Ø©", value: leaveReason || "ØºÙŠØ± Ù…Ø­Ø¯Ø¯", inline: false }
              )
              .setTimestamp();

            const row = new ActionRowBuilder<any>().addComponents(
              new ButtonBuilder()
                .setCustomId(`hr_approve_leave_${interaction.user.id}`)
                .setLabel("Ù…ÙˆØ§ÙÙ‚ Ø¹Ù„ÙŠÙ‡Ø§ Accept")
                .setStyle(ButtonStyle.Success),
              new ButtonBuilder()
                .setCustomId(`hr_reject_leave_${interaction.user.id}`)
                .setLabel("Ù…Ø±ÙÙˆØ¶Ø© Dismiss")
                .setStyle(ButtonStyle.Danger)
            );

            let hrLogs = null;
            if (leaveConfig?.reviewChannelId) {
              hrLogs = interaction.guild?.channels.cache.get(leaveConfig.reviewChannelId) as any;
            }
            if (!hrLogs) {
              hrLogs = interaction.guild?.channels.cache.find((c: any) => c.name.includes("Ø¥Ø¬Ø§Ø²Ø©") || c.name.includes("hr")) as any;
            }
            if (!hrLogs) {
              hrLogs = interaction.guild?.channels.cache.find((c: any) => c.type === 0) as any;
            }

            if (hrLogs) {
              await hrLogs.send({ embeds: [embed], components: [row] });
            }

            await interaction.editReply({ content: "ØªÙ… Ø¥Ø­Ø§Ù„Ø© Ø·Ù„Ø¨ Ø§Ù„Ø¥Ø¬Ø§Ø²Ø© Ø§Ù„Ø®Ø§Øµ Ø¨Ùƒ Ù„Ø¬Ù‡Ø§Ø² Ø§Ù„Ù…ÙˆØ§Ø±Ø¯ Ø§Ù„Ø¨Ø´Ø±ÙŠØ© Ø¨Ù†Ø¬Ø§Ø­ ÙˆÙ…Ø±Ø§Ø¬Ø¹ØªÙ‡ Ø¬Ø§Ø±ÙŠØ©!" });
            addLiveBotLog(`Employee HR Leave request submission dispatched: ${interaction.user.tag}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `Ø¹Ø·Ù„ ÙÙŠ Ø§Ù„Ø¨Ø«: ${err.message}` });
          }
          return;
        }

        // Resignation request form submit
        if (customId === 'hr_resignation_modal') {
          await interaction.deferReply({ ephemeral: true });
          try {
            const resignReason = interaction.fields.getTextInputValue('resignation_reason');

            const embed = new EmbedBuilder()
              .setTitle("Ø·Ù„Ø¨ Ø§Ø³ØªÙ‚Ø§Ù„Ø© Ø¥Ø¯Ø§Ø±ÙŠØ© Ø±Ø³Ù…ÙŠØ© Ø¬Ø¯ÙŠØ¯")
              .setDescription(`Ù‚Ø¯Ù‘Ù… Ø¨ÙˆØ§Ø³Ø·Ø© Ø§Ù„Ù…ÙˆØ¸Ù Ø§Ù„Ø¥Ø¯Ø§Ø±ÙŠ: ${interaction.user} (${interaction.user.tag})`)
              .setColor(15158332)
              .addFields(
                { name: "Ù†ÙˆØ¹ Ø§Ù„ØªÙ…Ø§Ø³", value: "Ø§Ø³ØªÙ‚Ø§Ù„Ø© Ø±Ø³Ù…ÙŠØ©", inline: true },
                { name: "Ø´Ø±Ø­ Ø§Ù„Ø£Ø³Ø¨Ø§Ø¨ ÙˆØ§Ù„Ø§Ù„ØªØ²Ø§Ù… Ø¨Ø§Ù„ØªØ³Ù„ÙŠÙ…", value: resignReason || "ØºÙŠØ± Ù…Ø­Ø¯Ø¯", inline: false }
              )
              .setTimestamp();

            const row = new ActionRowBuilder<any>().addComponents(
              new ButtonBuilder()
                .setCustomId(`hr_approve_resignation_${interaction.user.id}`)
                .setLabel("Ù…ÙˆØ§ÙÙ‚Ø© ÙˆØ§Ø¹ØªÙ…Ø§Ø¯ ÙˆØ¨Ø¯Ø¡ Ø³Ø­Ø¨ Ø§Ù„Ø±ØªØ¨ Approve & Demote")
                .setStyle(ButtonStyle.Success),
              new ButtonBuilder()
                .setCustomId(`hr_reject_resignation_${interaction.user.id}`)
                .setLabel("Ù…Ø±ÙÙˆØ¶Ø© Dismiss")
                .setStyle(ButtonStyle.Danger)
            );

            let hrLogs = null;
            if (leaveConfig?.reviewChannelId) {
              hrLogs = interaction.guild?.channels.cache.get(leaveConfig.reviewChannelId) as any;
            }
            if (!hrLogs) {
              hrLogs = interaction.guild?.channels.cache.find((c: any) => c.name.includes("Ø¥Ø¬Ø§Ø²Ø©") || c.name.includes("hr")) as any;
            }
            if (!hrLogs) {
              hrLogs = interaction.guild?.channels.cache.find((c: any) => c.type === 0) as any;
            }

            if (hrLogs) {
              await hrLogs.send({ embeds: [embed], components: [row] });
            }

            await interaction.editReply({ content: "ØªÙ… Ø¥Ø­Ø§Ù„Ø© Ø·Ù„Ø¨ Ø§Ù„Ø§Ø³ØªÙ‚Ø§Ù„Ø© Ø§Ù„Ø®Ø§Øµ Ø¨Ùƒ Ù„Ù„Ø¥Ø¯Ø§Ø±Ø© Ø§Ù„Ø¹Ù„ÙŠØ§ Ù„Ù„Ù…Ø±Ø§Ø¬Ø¹Ø© ÙˆØ³Ø­Ø¨ Ø§Ù„ØªÙƒØ§Ù„ÙŠÙ." });
            addLiveBotLog(`Employee HR Resignation request submission dispatched: ${interaction.user.tag}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `Ø¹Ø·Ù„ ÙÙŠ Ø§Ù„Ø¨Ø«: ${err.message}` });
          }
          return;
        }
      }
      } catch (err: any) {
        addLiveBotLog(`Exception in interaction handler: ${err.message || err}`, 'ERROR');
        console.error("Interaction runtime failure:", err);
      }
    });

    // Fire login thread sequence
    await client.login(token);
    activeDiscordClient = client;

  } catch (err: any) {
    activeDiscordBotStatus = 'error';
    activeDiscordBotError = err.message || "Unknown Connection Failure";
    addLiveBotLog(`Connection handshake failure! ${err.message}`, 'ERROR');
  }
}

const SUBS_FILE = path.join(process.cwd(), "subscriptions.json");

interface SubscriptionKey {
  key: string;
  duration: string;
  status: "unused" | "active" | "expired";
  createdAt: string;
  activatedAt?: string | null;
  expiresAt?: string | null;
  clientId?: string | null;
  note?: string;
  allowedModules?: string[];
}

function loadSubscriptions() {
  if (!fs.existsSync(SUBS_FILE)) {
    const defaultData = {
      masterCode: "ADMIN-70-VIP-MEMBERSHIP",
      keys: [
        {
          key: "LIFETIME-MASTER-PAPY615",
          duration: "Lifetime",
          status: "unused",
          createdAt: new Date().toISOString(),
          note: "Master Custom Lifetime Key"
        },
        {
          key: "DISCORD-30DAYS-TEST",
          duration: "30 Days",
          status: "unused",
          createdAt: new Date().toISOString(),
          note: "Trial Starter Key"
        }
      ]
    };
    fs.writeFileSync(SUBS_FILE, JSON.stringify(defaultData, null, 2), "utf-8");
    return defaultData;
  }
  try {
    const raw = fs.readFileSync(SUBS_FILE, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.error("Error reading subscriptions.json", err);
    return { masterCode: "ADMIN-70-VIP-MEMBERSHIP", keys: [] };
  }
}

function saveSubscriptions(data: any) {
  try {
    fs.writeFileSync(SUBS_FILE, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error("Error writing subscriptions.json", err);
  }
}

async function startServer() {
  const app = express();
  app.use(express.json());
  const PORT = 3000;

  // AI Discord Bot Chat endpoint
  app.post("/api/bot/chat", async (req, res) => {
    try {
      const { message, botName, personality, history } = req.body;
      const client = getGeminiClient();

      if (!client) {
        const fallbackReplies = [
          `beep boop! I am ${botName || "Discord Bot"}. I heard you say: "${message}". Please configure your GEMINI_API_KEY in the Settings panel to enable real-time artificial intelligence dialogues!`,
          `Hello! I'm acting under my "${personality || "Default"}" programming. To ignite my fully independent AI synapses, link your Gemini API key in AI Studio.`,
          `Processing command... System intact! Direct integrations can be enabled securely through your workspace's Settings menu.`
        ];
        const randomReply = fallbackReplies[Math.floor(Math.random() * fallbackReplies.length)];
        return res.json({ reply: randomReply, isSimulated: true });
      }

      const systemInstruction = `You are simulated as an active Discord Bot named "${botName || "DevBot"}". 
Your custom profile/personality is: "${personality || "A helpful assistant bot inside a Discord server"}".
Respond in a friendly, conversational, authentic Discord user/bot tone. Use Discord Markdown highlights occasionally (e.g. **bold**, *italics*, \`code\` blocks, or bullet points). Keep your responses concise, engaging, and usually under 120 words to fit beautifully into a Discord chat screen. Do not prefix your messages with "[Bot]" or "Bot:"; just output your response directly.`;

      const contents = (history || []).map((h: { role: 'user' | 'model'; text: string }) => ({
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
          maxOutputTokens: 500,
        }
      });

      const replyText = response.text || `I received your transmission, but my output parser returned empty text. Let's try again!`;
      res.json({ reply: replyText, isSimulated: false });
    } catch (error: any) {
      console.error("Gemini Error:", error);
      res.status(500).json({ 
        error: "Internal failure processing Gemini reasoning", 
        message: error.message || "Unknown error" 
      });
    }
  });

  // ============================================
  // LIVE DISCORD BOT CONTROLLER ENDPOINTS
  // ============================================
  
  app.get("/api/bot/live-status", (req, res) => {
    // Dynamically query ping/latency of client connection if active
    if (activeDiscordClient && activeDiscordBotStatus === 'online') {
      try {
        activeDiscordBotConfig = {
          tag: activeDiscordClient.user?.tag || "Bot#0000",
          avatar: activeDiscordClient.user?.displayAvatarURL({ forceStatic: true }),
          guildsCount: activeDiscordClient.guilds.cache.size,
          latency: activeDiscordClient.ws.ping
        };
      } catch (err) {}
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

    // Subscription & License Check
    const cleanKey = (subscriptionKey || "").toString().trim().toUpperCase();
    if (!cleanKey) {
      return res.status(403).json({ status: "error", message: "ÙŠØ¬Ø¨ Ø¥Ø¯Ø®Ø§Ù„ ÙƒÙˆØ¯ Ø§Ø´ØªØ±Ø§Ùƒ Ù†Ø´Ø· Ù„ØªÙØ¹ÙŠÙ„Ù‡ ÙˆØ§Ø³ØªØ¶Ø§ÙØªÙ‡ Ø£ÙˆÙ†Ù„Ø§ÙŠÙ†!" });
    }

    const subData = loadSubscriptions();
    const foundKey = subData.keys.find((k: any) => k.key.toUpperCase() === cleanKey);

    if (!foundKey) {
      return res.status(403).json({ status: "error", message: "ÙƒÙˆØ¯ Ø§Ù„Ø§Ø´ØªØ±Ø§Ùƒ Ø§Ù„Ù…ÙØ¯Ø®Ù„ ØºÙŠØ± ØµØ­ÙŠØ­ Ø£Ùˆ ØºÙŠØ± Ù…ØªÙˆØ§Ø¬Ø¯ Ø¨Ø³Ø¬Ù„Ø§Øª Ø§Ù„Ø§Ø³ØªØ¶Ø§ÙØ©!" });
    }

    // Expired check
    if (foundKey.status === "expired") {
      return res.status(403).json({ status: "error", message: "ÙƒÙˆØ¯ Ø§Ù„Ø§Ø´ØªØ±Ø§Ùƒ Ù‡Ø°Ø§ Ø§Ù†ØªÙ‡Øª ØµÙ„Ø§Ø­ÙŠØ© Ø¥ÙŠØ¬Ø§Ø±Ù‡ Ø¨Ø§Ù„ÙØ¹Ù„!" });
    }

    if (foundKey.status === "active" && foundKey.expiresAt && foundKey.expiresAt !== "lifetime") {
      const expDate = new Date(foundKey.expiresAt);
      if (expDate.getTime() < Date.now()) {
        foundKey.status = "expired";
        saveSubscriptions(subData);
        return res.status(403).json({ status: "error", message: "ÙƒÙˆØ¯ Ø§Ù„Ø§Ø´ØªØ±Ø§Ùƒ Ù…Ù†ØªÙ‡ÙŠ Ø§Ù„ØµÙ„Ø§Ø­ÙŠØ©!" });
      }
    }

    // In unused case, first start will activate it
    if (foundKey.status === "unused") {
      foundKey.status = "active";
      foundKey.activatedAt = new Date().toISOString();
      foundKey.clientId = clientId;
      if (foundKey.duration === "Lifetime") {
        foundKey.expiresAt = "lifetime";
      } else {
        const days = parseInt(foundKey.duration) || 30;
        const exp = new Date();
        exp.setDate(exp.getDate() + days);
        foundKey.expiresAt = exp.toISOString();
      }
      saveSubscriptions(subData);
    }
    
    // Launch in background asynchronously to prevent HTTP blocks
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

  // ============================================
  // SUBSCRIPTION & LICENSE ENDPOINTS
  // ============================================

  const ALL_SYSTEM_MODULES = [
    "welcome", "ticket", "staff", "security", "suggestions", "reports", 
    "warnings", "auto-responses", "giveaways", "rules-bot", 
    "leave-resignation", "levels", "reaction-roles", "voice-stats"
  ];

  // 1. Validate key
  app.get("/api/subscription/validate", (req, res) => {
    const { key } = req.query;
    if (!key) {
      return res.status(400).json({ valid: false, message: "Ø§Ù„ÙƒÙˆØ¯ Ù…Ø·Ù„ÙˆØ¨" });
    }

    const subData = loadSubscriptions();
    const cleanKey = key.toString().trim().toUpperCase();
    const found = subData.keys.find((k: any) => k.key.toUpperCase() === cleanKey);

    if (!found) {
      return res.json({ valid: false, message: "ÙƒÙˆØ¯ Ø§Ù„ØªÙØ¹ÙŠÙ„ ØºÙŠØ± ØµØ§Ù„Ø­ Ø£Ùˆ ØºÙŠØ± Ù…ÙˆØ¬ÙˆØ¯!" });
    }

    // Check expiration dynamically if active
    if (found.status === "active" && found.expiresAt && found.expiresAt !== "lifetime") {
      const expDate = new Date(found.expiresAt);
      if (expDate.getTime() < Date.now()) {
        found.status = "expired";
        saveSubscriptions(subData);
      }
    }

    if (found.status === "expired") {
      return res.json({ valid: false, status: "expired", message: "ÙƒÙˆØ¯ Ø§Ù„ØªÙØ¹ÙŠÙ„ Ù‡Ø°Ø§ Ø§Ù†ØªÙ‡Ù‰ Ø§Ø´ØªØ±Ø§ÙƒÙ‡!" });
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

  // 2. Activate an unused key
  app.post("/api/subscription/activate", (req, res) => {
    const { key, clientId } = req.body;
    if (!key) {
      return res.status(400).json({ status: "error", message: "Ø§Ù„Ø±Ø¬Ø§Ø¡ Ø¥Ø¯Ø®Ø§Ù„ ÙƒÙˆØ¯ Ø§Ù„ØªÙØ¹ÙŠÙ„" });
    }

    const subData = loadSubscriptions();
    const cleanKey = key.toString().trim().toUpperCase();
    const index = subData.keys.findIndex((k: any) => k.key.toUpperCase() === cleanKey);

    if (index === -1) {
      return res.status(404).json({ status: "error", message: "ÙƒÙˆØ¯ Ø§Ù„ØªÙØ¹ÙŠÙ„ ØºÙŠØ± ØµØ­ÙŠØ­!" });
    }

    const found = subData.keys[index];

    if (found.status === "expired") {
      return res.status(400).json({ status: "error", message: "ÙƒÙˆØ¯ Ø§Ù„ØªÙØ¹ÙŠÙ„ Ù‡Ø°Ø§ Ù…Ù†ØªÙ‡ÙŠ Ø§Ù„ØµÙ„Ø§Ø­ÙŠØ© Ø¨Ø§Ù„ÙØ¹Ù„!" });
    }

    if (found.status === "active") {
      // If active, allow verification pass
      return res.json({ 
        status: "success", 
        message: "Ù‡Ø°Ø§ Ø§Ù„ÙƒÙˆØ¯ Ù…ÙØ¹Ù„ ÙˆÙ†Ø´Ø· Ø¨Ø§Ù„ÙØ¹Ù„!", 
        data: {
          ...found,
          allowedModules: found.allowedModules || ALL_SYSTEM_MODULES
        } 
      });
    }

    // Activate the key
    found.status = "active";
    found.activatedAt = new Date().toISOString();
    found.clientId = clientId || null;

    if (found.duration === "Lifetime") {
      found.expiresAt = "lifetime";
    } else {
      // Calculate expiration date
      const days = parseInt(found.duration) || 30;
      const expDate = new Date();
      expDate.setDate(expDate.getDate() + days);
      found.expiresAt = expDate.toISOString();
    }

    subData.keys[index] = found;
    saveSubscriptions(subData);

    return res.json({
      status: "success",
      message: `ØªÙ… ØªÙØ¹ÙŠÙ„ Ø§Ù„Ø§Ø´ØªØ±Ø§Ùƒ Ø¨Ù†Ø¬Ø§Ø­ Ù„Ù…Ø¯Ø© (${found.duration})!`,
      data: {
        ...found,
        allowedModules: found.allowedModules || ALL_SYSTEM_MODULES
      }
    });
  });

  // 3. Admin login check
  app.post("/api/subscription/admin/login", (req, res) => {
    const { code } = req.body;
    if (!code) {
      return res.status(400).json({ success: false, message: "Ø±Ù…Ø² Ø§Ù„Ø¥Ø¯Ø§Ø±Ø© Ù…Ø·Ù„ÙˆØ¨" });
    }

    const subData = loadSubscriptions();
    if (code.toString().trim() === subData.masterCode) {
      return res.json({ success: true, message: "ØªÙ… ØªØ³Ø¬ÙŠÙ„ Ø§Ù„Ø¯Ø®ÙˆÙ„ ÙƒÙ…Ø³Ø¤ÙˆÙ„ Ø¨Ù†Ø¬Ø§Ø­" });
    }

    return res.status(401).json({ success: false, message: "Ø±Ù…Ø² Ø§Ù„Ø¥Ø¯Ø§Ø±Ø© ØºÙŠØ± ØµØ­ÙŠØ­!" });
  });

  // 4. Admin fetch all keys
  app.post("/api/subscription/admin/keys", (req, res) => {
    const { adminCode } = req.body;
    const subData = loadSubscriptions();

    if (!adminCode || adminCode.toString().trim() !== subData.masterCode) {
      return res.status(403).json({ status: "error", message: "ØºÙŠØ± Ù…ØµØ±Ø­ Ù„Ùƒ Ø¨Ø§Ø³ØªØ¹Ø±Ø§Ø¶ Ø§Ù„Ù…ÙØ§ØªÙŠØ­!" });
    }

    // Before returning, sweep and update expired status on any old keys
    let changed = false;
    subData.keys.forEach((key: any) => {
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

    // Default modules for older keys inside lists
    const mappedKeys = subData.keys.map((k: any) => ({
      ...k,
      allowedModules: k.allowedModules || ALL_SYSTEM_MODULES
    }));

    return res.json({
      masterCode: subData.masterCode,
      keys: mappedKeys
    });
  });

  // 5. Admin generate keys
  app.post("/api/subscription/admin/generate", (req, res) => {
    const { adminCode, count, duration, note, allowedModules } = req.body;
    const subData = loadSubscriptions();

    if (!adminCode || adminCode.toString().trim() !== subData.masterCode) {
      return res.status(403).json({ status: "error", message: "ØºÙŠØ± Ù…ØµØ±Ø­ Ù„Ùƒ Ø¨ØªÙˆÙ„ÙŠØ¯ Ù…ÙØ§ØªÙŠØ­!" });
    }

    const numCount = parseInt(count) || 1;
    const selectedDuration = duration || "30 Days";
    const keyNote = note || "Generated Key";
    const modulesToAllow = Array.isArray(allowedModules) ? allowedModules : ALL_SYSTEM_MODULES;

    const generated = [];
    for (let i = 0; i < numCount; i++) {
      // Format: LIC-XXXX-XXXX-XXXX
      const rWord = () => Math.random().toString(36).substring(2, 6).toUpperCase();
      const generatedKey = `LIC-${rWord()}-${rWord()}-${rWord()}`;
      
      const newKeyObj = {
        key: generatedKey,
        duration: selectedDuration,
        status: "unused",
        createdAt: new Date().toISOString(),
        note: keyNote,
        allowedModules: modulesToAllow
      };
      
      subData.keys.push(newKeyObj);
      generated.push(newKeyObj);
    }

    saveSubscriptions(subData);

    return res.json({
      status: "success",
      message: `ØªÙ… ØªÙˆÙ„ÙŠØ¯ Ø¹Ø¯Ø¯ ${numCount} Ù…Ù† Ø§Ù„Ø£ÙƒÙˆØ§Ø¯ Ø¨Ù†Ø¬Ø§Ø­.`,
      keys: generated
    });
  });

  // 6. Admin delete key
  app.post("/api/subscription/admin/delete", (req, res) => {
    const { adminCode, keyToDelete } = req.body;
    const subData = loadSubscriptions();

    if (!adminCode || adminCode.toString().trim() !== subData.masterCode) {
      return res.status(403).json({ status: "error", message: "ØºÙŠØ± Ù…ØµØ±Ø­ Ù„Ùƒ Ø¨Ø­Ø°Ù Ø§Ù„Ù…ÙØ§ØªÙŠØ­!" });
    }

    const filtered = subData.keys.filter((k: any) => k.key.toUpperCase() !== keyToDelete.toString().trim().toUpperCase());
    
    if (filtered.length === subData.keys.length) {
      return res.status(404).json({ status: "error", message: "Ù„Ù… ÙŠØªÙ… Ø§Ù„Ø¹Ø«ÙˆØ± Ø¹Ù„Ù‰ Ø§Ù„Ù…ÙØªØ§Ø­ Ø§Ù„Ù…Ø·Ù„ÙˆØ¨ ØªØ¯Ù…ÙŠØ±Ù‡" });
    }

    subData.keys = filtered;
    saveSubscriptions(subData);

    return res.json({
      status: "success",
      message: "ØªÙ… ØªØ¯Ù…ÙŠØ± ÙˆØ­Ø°Ù ÙƒÙˆØ¯ Ø§Ù„Ø§Ø´ØªØ±Ø§Ùƒ Ù‡Ø°Ø§ Ø¨Ù†Ø¬Ø§Ø­ Ù…Ù† Ù‚Ø§Ø¹Ø¯Ø© Ø§Ù„Ø¨ÙŠØ§Ù†Ø§Øª!"
    });
  });

  // Serve static UI assets and route appropriately
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath, {
      maxAge: '1y',
      immutable: true,
      etag: true,
      setHeaders: (res, filePath) => {
        // HTML files must always be revalidated so new builds are picked up
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();
