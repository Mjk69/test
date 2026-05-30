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
            .setFooter({ text: `Member #${member.guild.memberCount} • ${welcome.botName || "Welcome System"}` })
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
              .setTitle("💡 اقتراح جديد | New Suggestion")
              .setDescription(content)
              .setColor(parseColor(suggestion.embedColor, 15859727))
              .setTimestamp();

            if (suggestion.anonymous) {
              suggestEmbed.setAuthor({ name: "عضو مساهم | Anonymous Member" });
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
              await sentMsg.react('👍').catch(() => {});
              await sentMsg.react('👎').catch(() => {});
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
            message.channel.send(`⚠️ ${message.author} يرجى التوقف عن السبام وتكرار الرسائل! (Anti-Spam active)`).then((m: any) => setTimeout(() => m.delete().catch(() => {}), 5000));
            addLiveBotLog(`Deleted spam message and protected channels from user: ${message.author.tag}`, 'AUTOMOD');
            
            if (security.logsChannelId) {
              const logChan = message.guild.channels.cache.get(security.logsChannelId) as any;
              if (logChan) {
                logChan.send({
                  embeds: [new EmbedBuilder()
                    .setTitle("🚨 تحذير نظام السيكيورتي: سبام مفرط")
                    .setDescription(`العضو ${message.author} (${message.author.tag}) تجاوز حد الإرسال مع تصفية رسالته المزعجة.`)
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
            message.channel.send(`⚠️ ${message.author} يُمنع استخدام الكلمات النابية والشتائم داخل هذا السيرفر!`).then((m: any) => setTimeout(() => m.delete().catch(() => {}), 5000));
            addLiveBotLog(`Filtered forbidden swear words from chatter: ${message.author.tag}`, 'AUTOMOD');

            if (security.logsChannelId) {
              const logChan = message.guild.channels.cache.get(security.logsChannelId) as any;
              if (logChan) {
                logChan.send({
                  embeds: [new EmbedBuilder()
                    .setTitle("🚨 تصفية جمل بذيئة")
                    .setDescription(`حذف رسالة تحتوي على عبارات ممنوعة من العضو ${message.author} (${message.author.tag})`)
                    .addFields({ name: "محتوى الرسالة الأصلي", value: content })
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
            message.channel.send(`⚠️ ${message.author} يُمنع نشر الروابط الخارجية أو الدعوات الإعلانية هنا!`).then((m: any) => setTimeout(() => m.delete().catch(() => {}), 5000));
            addLiveBotLog(`Deleted external link advertising invite from: ${message.author.tag}`, 'AUTOMOD');

            if (security.logsChannelId) {
              const logChan = message.guild.channels.cache.get(security.logsChannelId) as any;
              if (logChan) {
                logChan.send({
                  embeds: [new EmbedBuilder()
                    .setTitle("🚨 حماية الروابط والدعايات")
                    .setDescription(`تم حذف رابط غير مصرح به من العضو ${message.author} (${message.author.tag}).`)
                    .addFields({ name: "رابط المخالفة المكتوب", value: content })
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
            .setPlaceholder('📥 · اختر نوع التذكرة | Select Support Category...')
            .addOptions(
              ticket.ticketTypes.map((typ: any) => 
                new StringSelectMenuOptionBuilder()
                  .setLabel(typ.name)
                  .setValue(typ.id)
                  .setDescription(typ.description || `${typ.name} Support`)
                  .setEmoji(typ.emoji || '🎫')
              )
            );
          row = new ActionRowBuilder<any>().addComponents(selectMenu);
        } else {
          row = new ActionRowBuilder<any>().addComponents(
            new ButtonBuilder()
              .setCustomId('open_ticket')
              .setLabel(ticket.buttonLabel || 'فتح تذكرة | Open Ticket 📩')
              .setStyle(ButtonStyle.Primary)
          );
        }

        const chanEmbed = new EmbedBuilder()
          .setTitle(ticket.panelTitle || "🎫 نظام فتح التذاكر")
          .setDescription(ticket.panelDescription || "اضغط على الزر أدناه بالتواصل أو القائمة المخصصة للتوجيه المريح وتفادي التعطيل.")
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
            .setLabel(security.verificationButtonLabel || 'تفعيل الحساب (Verify Profile) ✅')
            .setStyle(ButtonStyle.Success)
        );
        const secEmbed = new EmbedBuilder()
          .setTitle("🔐 بوابة التحقق البشري الآمن (Server Verification Gate)")
          .setDescription("أهلاً بك في حماية السيرفر! لمنع دخول الحسابات الوهمية والسبام بوتس، من فضلك اضغط على زر تفعيل وتأكيد الحماية لتتمكن من الوصول لباقي القنوات والمحادثة أونلاين.")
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
            .setLabel('تقديم على الإدارة 🛡️ Apply for Staff')
            .setStyle(ButtonStyle.Success)
        );
        const recruitmentEmbed = new EmbedBuilder()
          .setTitle("🛡️ تقديم طلبات الانضمام لطاقم الإدارة")
          .setDescription("إذا كنت تجد في نفسك الكفاءة، الخبرة والالتزام لمساعدتنا في تنظيم شؤون السيرفر، يرجى الضغط على زر التقديم والإجابة على الاستبيان.")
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
            .setLabel('تقديم اقتراح جديد 💡 Submit Suggestion')
            .setStyle(ButtonStyle.Primary)
        );
        
        const sugEmbed = new EmbedBuilder()
          .setTitle("💡 لوحة المقترحات والترقيات التفاعلية")
          .setDescription("أهلاً بك! يمكنك المساهمة في تطوير وتحسين السيرفر عبر تقديم اقتراحاتك وآرائك مباشرة. اضغط على الزر أدناه لكتابة اقتراحك.")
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
          .setTitle("⚖️ دستور وقوانين السيرفر الرسمية")
          .setDescription("يرجى اختيار القسم أو لائحة القوانين التي تود مراجعتها من خلال القائمة المنسدلة في الأسفل لقراءة البنود والتعليمات بكل سلاسة.")
          .setColor(parseColor(rulesBot.embedColor, 10181046));
          
        if (rulesBot.botName) {
          mainEmbed.setFooter({ text: rulesBot.botName });
        }
        if (rulesBot.bannerUrl) {
          mainEmbed.setImage(rulesBot.bannerUrl);
        }

        const options = (rulesBot.categories || []).map((cat: any) => 
          new StringSelectMenuOptionBuilder()
            .setLabel(cat.name || 'قسم القوانين')
            .setValue(cat.id)
            .setEmoji(cat.icon || '📜')
        );

        if (options.length === 0) {
          options.push(
            new StringSelectMenuOptionBuilder()
              .setLabel('لا توجد أقسام حالياً')
              .setValue('none')
              .setEmoji('⚠️')
          );
        }

        const selectMenu = new StringSelectMenuBuilder()
          .setCustomId('select_rules_category')
          .setPlaceholder('اختر القسم المطلوب قراءته | Select Category 📜')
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
            .setLabel('طلب إجازة مؤقتة 🌴')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId('hr_apply_resignation')
            .setLabel('تقديم طلب الاستقالة 🚪')
            .setStyle(ButtonStyle.Danger)
        );
        const hrEmbed = new EmbedBuilder()
          .setTitle("🌴 شؤون الموظفين والإجازات والاستقالات")
          .setDescription("خاص بتقديم رغبات الإجازات المؤقتة أو تقديم طلبات الاستقالة الرسمية كعضو في الإدارة. انقر فوق الزر المناسب للبدء.")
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
              await message.channel.send("🤖 AI cognitive system is currently offline. Provide GEMINI_API_KEY in the Settings.");
              return;
            }
            const prompt = `Act as simulated Discord Bot named "${config?.name}". Custom instruction constraints: "${userCmd.responseText}". Response to this chatting text in a witty, immersive Discord style: "${content}"`;
            const output = await aiClient.models.generateContent({
              model: "gemini-3.5-flash",
              contents: [{ role: "user", parts: [{ text: prompt }] }]
            });
            await message.channel.send(output.text || "I was unable to structure thoughts.");
          } catch (err: any) {
            await message.channel.send("❌ Error indexing Gemini matrix core.");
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
            return interaction.reply({ content: "❌ لا تمتلك صلاحيات كافية لتهيئة وإعداد هذا النظام.", ephemeral: true });
          }
          
          const hasTypes = ticket.ticketTypes && ticket.ticketTypes.length > 0;
          let row;

          if (hasTypes) {
            const selectMenu = new StringSelectMenuBuilder()
              .setCustomId('open_ticket_select')
              .setPlaceholder('📥 · اختر نوع التذكرة | Select Support Category...')
              .addOptions(
                ticket.ticketTypes.map((typ: any) => 
                  new StringSelectMenuOptionBuilder()
                    .setLabel(typ.name)
                    .setValue(typ.id)
                    .setDescription(typ.description || `${typ.name} Support`)
                    .setEmoji(typ.emoji || '🎫')
                )
              );
            row = new ActionRowBuilder<any>().addComponents(selectMenu);
          } else {
            row = new ActionRowBuilder<any>().addComponents(
              new ButtonBuilder()
                .setCustomId('open_ticket')
                .setLabel(ticket.buttonLabel || 'فتح تذكرة | Open Ticket 📩')
                .setStyle(ButtonStyle.Primary)
            );
          }

          const chanEmbed = new EmbedBuilder()
            .setTitle(ticket.panelTitle || "🎫 نظام فتح التذاكر")
            .setDescription(ticket.panelDescription || "اضغط على الزر أدناه بالتواصل أو القائمة المخصصة للتوجيه المريح وتفادي التعطيل.")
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
            return interaction.reply({ content: "❌ لا تمتلك الرتبة العسكرية الكافية لتعيين البورد.", ephemeral: true });
          }
          const row = new ActionRowBuilder<any>().addComponents(
            new ButtonBuilder()
              .setCustomId('apply_staff')
              .setLabel('تقديم على الإدارة 🛡️ Apply for Staff')
              .setStyle(ButtonStyle.Success)
          );
          const embed = new EmbedBuilder()
            .setTitle("🛡️ تقديم طلبات الانضمام لطاقم الإدارة")
            .setDescription("إذا كنت تجد في نفسك الكفاءة والالتزام لمساعدتنا، اضغط على زر التقديم أدناه.")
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
            return interaction.reply({ content: "❌ حماية الكابتشا محصورة للإمبراطور والمشرف العام فقط.", ephemeral: true });
          }
          const row = new ActionRowBuilder<any>().addComponents(
            new ButtonBuilder()
              .setCustomId('verify_user')
              .setLabel(security.verificationButtonLabel || 'تفعيل الحساب (Verify Profile) ✅')
              .setStyle(ButtonStyle.Success)
          );
          const embed = new EmbedBuilder()
            .setTitle("🔐 بوابة التحقق البشري الآمن (Server Verification Gate)")
            .setDescription("اضغط على زر التفعيل لتأكيد حمايتك ومنحك الرتبة تلقائياً.")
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
            .setTitle("⚖️ دستور وقوانين السيرفر الرسمية")
            .setDescription("يرجى اختيار القسم أو لائحة القوانين التي تود مراجعتها من خلال القائمة المنسدلة في الأسفل لقراءة البنود والتعليمات بكل سلاسة.")
            .setColor(parseColor(rulesBot.embedColor, 10181046));
            
          if (rulesBot.botName) {
            mainEmbed.setFooter({ text: rulesBot.botName });
          }
          if (rulesBot.bannerUrl) {
            mainEmbed.setImage(rulesBot.bannerUrl);
          }

          const options = (rulesBot.categories || []).map((cat: any) => 
            new StringSelectMenuOptionBuilder()
              .setLabel(cat.name || 'قسم القوانين')
              .setValue(cat.id)
              .setEmoji(cat.icon || '📜')
          );

          if (options.length === 0) {
            options.push(
              new StringSelectMenuOptionBuilder()
                .setLabel('لا توجد أقسام حالياً')
                .setValue('none')
                .setEmoji('⚠️')
            );
          }

          const selectMenu = new StringSelectMenuBuilder()
            .setCustomId('select_rules_category')
            .setPlaceholder('اختر القسم المطلوب قراءته | Select Category 📜')
            .addOptions(options);

          const row = new ActionRowBuilder<any>().addComponents(selectMenu);

          await interaction.reply({ embeds: [mainEmbed], components: [row] });
          addLiveBotLog("Generated rules panel with select category dropdown menu via slash command successfully in Discord.", 'COMMAND');
          return;
        }

        if (commandName === 'setup-suggestions' && suggestion?.enabled) {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: "❌ لا تمتلك صلاحيات كافية لتهيئة وإعداد هذا النظام.", ephemeral: true });
          }
          
          const row = new ActionRowBuilder<any>().addComponents(
            new ButtonBuilder()
              .setCustomId('submit_suggestion_btn')
              .setLabel('تقديم اقتراح جديد 💡 Submit Suggestion')
              .setStyle(ButtonStyle.Primary)
          );
          
          const sugEmbed = new EmbedBuilder()
            .setTitle("💡 لوحة المقترحات والترقيات التفاعلية")
            .setDescription("أهلاً بك! يمكنك المساهمة في تطوير وتحسين السيرفر عبر تقديم اقتراحاتك وآرائك مباشرة. اضغط على الزر أدناه لكتابة اقتراحك.")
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
              .setLabel('طلب إجازة مؤقتة 🌴')
              .setStyle(ButtonStyle.Primary),
            new ButtonBuilder()
              .setCustomId('hr_apply_resignation')
              .setLabel('تقديم طلب الاستقالة 🚪')
              .setStyle(ButtonStyle.Danger)
          );
          const embed = new EmbedBuilder()
            .setTitle("🌴 شؤون الموظفين والإجازات والاستقالات")
            .setDescription("خاص بتقديم رغبات الإجازات المؤقتة أو تقديم طلبات الاستقالة الرسمية كعضو في الإدارة. انقر فوق الزر المناسب للبدء.")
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
                await interaction.editReply({ content: "🤖 Gemini core is offline! Hook up Process.env.GEMINI_API_KEY inside Settings." });
                return;
              }
              const prompt = `Act as simulated Discord Bot named "${config?.name}". Custom instruction constraints: "${userCmd.responseText}". Respond to this user query: "/${commandName}" in an engaging Discord style.`;
              const output = await aiClient.models.generateContent({
                model: "gemini-3.5-flash",
                contents: [{ role: "user", parts: [{ text: prompt }] }]
              });
              await interaction.editReply({ content: output.text || "Cannot query thoughts." });
            } catch (err: any) {
              await interaction.editReply({ content: "❌ Mindcore connection fault error." });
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
            let role = interaction.guild?.roles.cache.find((r: any) => r.name.toLowerCase() === 'member' || r.name === 'الأعضاء' || r.name === 'عضو');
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
              await interaction.editReply({ content: security?.verificationSuccessMessage || "تهانينا! تم تفعيل حسابك ومنحك رتبة الأعضاء وزوال الحظر أوتوماتيكيًا. ✅" });
              addLiveBotLog(`Security verification successful, member role granted: ${interaction.user.tag}`, 'EVENT');
            } else {
              await interaction.editReply({ content: "⚠️ لم أستطع العثور على رتبة العضو (Member) لتعيينها لك حاليًا." });
            }
          } catch (err: any) {
            await interaction.editReply({ content: "❌ لم تمتلك صلاحية كافية لتسيير الرتبة! تأكد من سحب رتبة البوت للأعلى فوق رتبة الأعضاء في إعدادات رتب السيرفر!" });
          }
          return;
        }

        // B. Active Ticket Click Launcher
        if (customId === 'open_ticket') {
          await interaction.deferReply({ ephemeral: true });
          try {
            const roomName = `🎫-تذكرة-${interaction.user.username.toLowerCase()}`;
            const exists = interaction.guild?.channels.cache.find((c: any) => c.name === roomName);
            if (exists) {
              return interaction.editReply({ content: `⚠️ لديك تذكرة دعم فني مفتوحة حالياً للحديث: ${exists}` });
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

            const categoryPrefix = ticket?.ticketCategoryName || "تذاكر الدعم Open Tickets";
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
                .setLabel('إغلاق التذكرة 🔒 Close Ticket')
                .setStyle(ButtonStyle.Danger)
            );

            const ticketEmbed = new EmbedBuilder()
              .setTitle(ticket?.panelTitle || "تذكرة الدعم المفتوحة")
              .setDescription(`مرحباً بك يا ${interaction.user}!\n\n${ticket?.welcomeMessage || "سيتواصل معك كابتن الإدارة قريباً بمجرد توفره. يرجى توضيح استفسارك."}`)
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

            await interaction.editReply({ content: `✅ تم إنشاء تذكرة الدعم الفني الخاصة بك بنجاح! توجه إليها هنا: ${room}` });
            addLiveBotLog(`New privatized Support Channel ticket room opened for: ${interaction.user.tag}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: "❌ لم يملك البوت صلاحيات كافية لإنشاء وإعداد غرف التذاكر!" });
          }
          return;
        }

        // C. Welcome Ticket Close Execution
        if (customId === 'close_ticket') {
          await interaction.reply({ content: "🔒 جاري قراءة الرسائل، توليد ملف الأرشيف وإغلاق الغرفة نهائيًا بعد 5 ثوانٍ..." });
          try {
            let transcriptText = `==================================================\n`;
            transcriptText += `📜 TICKET TRANSCRIPT (أرِشيف المحادثة لغرفة التذكرة)\n`;
            transcriptText += `==================================================\n`;
            transcriptText += `اسم الغرفة (Channel Name): ${(interaction.channel as any).name}\n`;
            transcriptText += `أغلقت بواسطة (Closed By): ${interaction.user.tag} (${interaction.user.id})\n`;
            transcriptText += `تاريخ الإغلاق (Closed At): ${new Date().toLocaleString('ar-EG')}\n`;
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
                  msgContent += ` [المرفقات: ${attachmentsUrls}]`;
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
              transcriptText += `⚠️ فشل جلب رسائل المحادثة الكاملة: ${fetchErr.message || fetchErr}\n`;
            }

            transcriptText += `\n==================================================\n`;
            transcriptText += `نهاية ملف الأرشيف (End of Ticket Transcript)\n`;
            transcriptText += `==================================================\n`;

            const buffer = Buffer.from(transcriptText, 'utf-8');
            const attachment = new AttachmentBuilder(buffer, { name: `transcript-${(interaction.channel as any).name}.txt` });

            if (ticket?.logChannelId) {
              const logChan = interaction.guild?.channels.cache.get(ticket.logChannelId) as any;
              if (logChan) {
                await logChan.send({
                  embeds: [new EmbedBuilder()
                    .setTitle("📋 أرشيف وإغلاق تذكرة")
                    .setDescription(`تم إغلاق الغرفة **${(interaction.channel as any).name}** بواسطة **${interaction.user.tag}**.\n\n📂 تم إرفاق سجل الأرشيف الكامل (Transcript.txt) أدناه للمراجعة الإدارية وسجلات الأرشفة.`)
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
            return interaction.reply({ content: "⚠️ نظام المقترحات معطل ومغلق حالياً.", ephemeral: true });
          }

          const modal = new ModalBuilder()
            .setCustomId('submit_suggestion_modal')
            .setTitle('تقديم اقتراح جديد 💡');

          const input = new TextInputBuilder()
            .setCustomId('suggestion_text_input')
            .setLabel('اكتب اقتراحك بالتفصيل | Type your suggestion:')
            .setPlaceholder('يرجى كتابة مقترحك الفعال هنا لمساعدتنا في تطوير السيرفر...')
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
            return interaction.reply({ content: "⚠️ التقديم مغلق ومحجوب حالياً.", ephemeral: true });
          }

          const rQ = staffApp.questions || [];
          if (rQ.length === 0) {
            return interaction.reply({ content: "⚠️ لم يتم إعداد استبيان أسئلة للبوت.", ephemeral: true });
          }

          const modal = new ModalBuilder()
            .setCustomId('staff_app_modal')
            .setTitle('طلب الانضمام لطاقم الإدارة 🛡️');

          const rows: any[] = [];
          rQ.slice(0, 5).forEach((q: string, idx: number) => {
            const input = new TextInputBuilder()
              .setCustomId(`q_${idx}`)
              .setLabel(q.length > 45 ? q.slice(0, 42) + '...' : q)
              .setPlaceholder('اكتب إجابتك الواضحة هنا...')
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
            return interaction.reply({ content: "⚠️ تقديم الاستقالات والإجازات معطل حالياً.", ephemeral: true });
          }

          const modal = new ModalBuilder()
            .setCustomId('hr_leave_modal')
            .setTitle('تقديم طلب إجازة مؤقتة 🌴');

          const rInput = new TextInputBuilder()
            .setCustomId('leave_reason')
            .setLabel('السبب الفعلي والمدة المقترحة للإجازة')
            .setPlaceholder('حدد مدة غيابك وظروف الإجازة بالتفصيل...')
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
            return interaction.reply({ content: "⚠️ تقديم الاستقالات والإجازات معطل حالياً.", ephemeral: true });
          }

          const modal = new ModalBuilder()
            .setCustomId('hr_resignation_modal')
            .setTitle('تقديم طلب الاستقالة الرسمية 🚪');

          const rInput = new TextInputBuilder()
            .setCustomId('resignation_reason')
            .setLabel('الأسباب الفعالة لتقديم طلب الاستقالة')
            .setPlaceholder('يرجى كتابة أسباب الاستقالة وتوضيح رغبتك بالتفصيل...')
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
            return interaction.reply({ content: "❌ صلاحياتك ضعيفة لتنفيذ المعاهدة.", ephemeral: true });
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
                  ? "🎉 نود إعلامك بأنه تم **الموافقة على طلب إجازتك** الإدارية في السيرفر بنجاح والاعتماد."
                  : "⚠️ نود إعلامك بأنه تم **الاعتراض ورفض طلب إجازتك** الإدارية السابقة نظراً للحاجة الهامة للعمل.";
                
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
                  ? "🚪 تم **الموافقة على طلب استقالتك رسميًا** وسحب كافة رتبك وصلاحياتك وتسويه مستحقاتك الإدارية. نشكرك على فترتك وخدمتك."
                  : "❌ تم **رفض طلب استقالتك الإدارية**. يرجى مراجعة الإدارة العليا للتفاهم وتسوية الأوضاع بشكل داخلي.";
                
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
              .setTitle(orig.title + (isApprove ? " [مقبولة إدارياً ✅]" : " [مرفوضة إدارياً ❌]"))
              .setColor(isApprove ? 3066993 : 15158332)
              .setFooter({ text: `الموقّع: ${interaction.user.tag}` });

            await interaction.message.edit({ embeds: [updated], components: [] }).catch(() => {});
            await interaction.editReply({ content: "✅ تم توقيع المعاملة بالخاص واعتمادها بنجاح!" });
            addLiveBotLog(`HR petition (${requestType}) processed successfully [${isApprove ? "Approved" : "Rejected"}] for User UID: ${userId}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `❌ فشل التسيير: ${err.message}` });
          }
          return;
        }

        // G. Staff recruiting candidates Approve/Reject Admin handles
        if (customId.startsWith('staff_approve_') || customId.startsWith('staff_reject_')) {
          if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
            return interaction.reply({ content: "❌ ليس لديك الأقدمية الكافية لتقرير شؤون التعيينات.", ephemeral: true });
          }
          await interaction.deferReply({ ephemeral: true });
          const isApprove = customId.startsWith('staff_approve_');
          const userId = customId.replace(isApprove ? 'staff_approve_' : 'staff_reject_', '');

          try {
            const target = await interaction.guild?.members.fetch(userId).catch(() => null);
            if (target) {
              const rule = isApprove
                ? (staffApp.autoMessageOnApprove || "🎉 Application Accepted!")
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
              .setTitle(orig.title + (isApprove ? " [تم قبول التوظيف ✅]" : " [تم رفض الطلب ❌]"))
              .setColor(isApprove ? 3066993 : 15158332)
              .setFooter({ text: `العميد المسؤول: ${interaction.user.tag}` });

            await interaction.message.edit({ embeds: [updated], components: [] }).catch(() => {});
            await interaction.editReply({ content: "✅ تم توقيع واستدعاء العقد وإبلاغ المتطوع بالخاص." });
            addLiveBotLog(`Staff Recruiting decision closed [${isApprove ? 'Admitted' : 'Dismissed'}] for user candidate UID: ${userId}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `❌ فشل التوظيف: ${err.message}` });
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
            return interaction.editReply({ content: "❌ عذراً، لم نتمكن من تحديد الفئة أو القسم المختار للتذكرة." });
          }

          try {
            const roomName = `🎫-${selectedType.emoji || 'تكت'}-${selectedType.name.toLowerCase().replace(/\s+/g, '-')}-${interaction.user.username.toLowerCase()}`;
            const exists = interaction.guild?.channels.cache.find((c: any) => c.name === roomName);
            if (exists) {
              return interaction.editReply({ content: `⚠️ لديك تذكرة دعم فني مفتوحة بالفعل في هذا القسم: ${exists}` });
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

            const categoryPrefix = selectedType.ticketCategoryName || ticket?.ticketCategoryName || "تذاكر الدعم Open Tickets";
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
                .setLabel('إغلاق التذكرة 🔒 Close Ticket')
                .setStyle(ButtonStyle.Danger)
            );

            const welcomeText = selectedType.welcomeMessage || ticket?.welcomeMessage || "سيتواصل معك كابتن الإدارة قريباً بمجرد توفره. يرجى توضيح استفسارك.";
            const ticketEmbed = new EmbedBuilder()
              .setTitle(`🎫 تذكرة جديدة: ${selectedType.emoji || ''} ${selectedType.name}`)
              .setDescription(`مرحباً بك يا ${interaction.user}!\n\n${welcomeText}`)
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

            await interaction.editReply({ content: `✅ تم إنشاء تذكرة الدعم الفني الخاصة بك بنجاح! توجه إليها هنا: ${room}` });
            addLiveBotLog(`New privatized Support Channel ticket room opened for: ${interaction.user.tag} in section [${selectedType.name}]`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `❌ لم يملك البوت صلاحيات كافية لإنشاء وإعداد غرف التذاكر! الخطأ: ${err.message}` });
          }
          return;
        }

        // Rules category select handle
        if (customId === 'select_rules_category' && rulesBot?.enabled) {
          await interaction.deferReply({ ephemeral: true });
          const catId = values[0];
          const cat = rulesBot.categories?.find((c: any) => c.id === catId);
          if (!cat) {
            return interaction.editReply({ content: "❌ القسم غير موجود." });
          }
          const lawsIntro = `📜 **قائمة القوانين والأنظمة الرسمية تحت مسمى [ ${cat.name} ]:**\n\n` + 
            cat.rules.map((rule: string, index: number) => `**البند (${index+1}):** ${rule}`).join("\n\n");
          
          const embed = new EmbedBuilder()
            .setTitle(`${cat.icon || '📜'} لائحة: ${cat.name}`)
            .setDescription(lawsIntro || "لا توجد بنود مضافة بداخل هذه المجموعة حالياً.")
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
                a: interaction.fields.getTextInputValue(`q_${idx}`) || "بلا إجابة"
              });
            });

            const embed = new EmbedBuilder()
              .setTitle("⚡ طلب عضوية جديد طاقم الإدارة")
              .setDescription(`تقدّم السيرة الذاتية بواسطة العضو: ${interaction.user} (${interaction.user.tag})\nID: \`${interaction.user.id}\``)
              .setColor(3447003)
              .setTimestamp();

            answers.forEach((ans, idx) => {
              embed.addFields({ name: `📌 ${idx + 1}. ${ans.q}`, value: ans.a });
            });

            const row = new ActionRowBuilder<any>().addComponents(
              new ButtonBuilder()
                .setCustomId(`staff_approve_${interaction.user.id}`)
                .setLabel("قبول التعيين ✅ Approve")
                .setStyle(ButtonStyle.Success),
              new ButtonBuilder()
                .setCustomId(`staff_reject_${interaction.user.id}`)
                .setLabel("رفض التعيين ❌ Reject")
                .setStyle(ButtonStyle.Danger)
            );

            let audit = null;
            if (staffApp?.reviewChannelId) {
              audit = interaction.guild?.channels.cache.get(staffApp.reviewChannelId) as any;
            }
            if (!audit) {
              audit = interaction.guild?.channels.cache.find((c: any) => c.name.toLowerCase().includes("تقديمات") || c.name.toLowerCase().includes("staff")) as any;
            }
            if (!audit) {
              audit = interaction.guild?.channels.cache.find((c: any) => c.type === 0) as any; // general text room
            }

            if (audit) {
              await audit.send({ embeds: [embed], components: [row] });
            }

            await interaction.editReply({ content: "✅ تم تسيير طلب تقديمك بنجاح! سيتم مراجعته من قبل الاستخبارات وعمداء السيرفر وإبلاغك بالنيابة في أقرب وقت." });
            addLiveBotLog(`Staff Recruiting questionnaire answers captured for applicant: ${interaction.user.tag}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `❌ عذراً لم تكتمل عملية التسليم: ${err.message}` });
          }
          return;
        }

        // Suggestions modal submit
        if (customId === 'submit_suggestion_modal') {
          await interaction.deferReply({ ephemeral: true });
          try {
            const text = interaction.fields.getTextInputValue('suggestion_text_input');
            if (!text || text.trim().length === 0) {
              return interaction.editReply({ content: "❌ لا يمكن إرسال اقتراح فارغ." });
            }

            const suggestEmbed = new EmbedBuilder()
              .setTitle("💡 اقتراح جديد | New Suggestion")
              .setDescription(text)
              .setColor(parseColor(suggestion.embedColor, 15859727))
              .setTimestamp();

            if (suggestion.anonymous) {
              suggestEmbed.setAuthor({ name: "عضو مساهم | Anonymous Member" });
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
              await sentMsg.react('👍').catch(() => {});
              await sentMsg.react('👎').catch(() => {});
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

            await interaction.editReply({ content: `✅ تم تقديم اقتراحك بنجاح في قناة ${targetChannel}!` });
          } catch (err: any) {
            await interaction.editReply({ content: `❌ عذراً لم تكتمل عملية تقديم الاقتراح: ${err.message}` });
          }
          return;
        }

        // Leaves request form submit
        if (customId === 'hr_leave_modal') {
          await interaction.deferReply({ ephemeral: true });
          try {
            const leaveReason = interaction.fields.getTextInputValue('leave_reason');

            const embed = new EmbedBuilder()
              .setTitle("🌴 طلب إجازة إدارية مؤقتة جديد")
              .setDescription(`قدّم بواسطة الموظف الإداري: ${interaction.user} (${interaction.user.tag})`)
              .setColor(3447003)
              .addFields(
                { name: "🏷️ نوع التماس", value: "إجازة مؤقتة 🌴", inline: true },
                { name: "📝 شرح الأسباب والمدة", value: leaveReason || "غير محدد", inline: false }
              )
              .setTimestamp();

            const row = new ActionRowBuilder<any>().addComponents(
              new ButtonBuilder()
                .setCustomId(`hr_approve_leave_${interaction.user.id}`)
                .setLabel("موافق عليها ✅ Accept")
                .setStyle(ButtonStyle.Success),
              new ButtonBuilder()
                .setCustomId(`hr_reject_leave_${interaction.user.id}`)
                .setLabel("مرفوضة ❌ Dismiss")
                .setStyle(ButtonStyle.Danger)
            );

            let hrLogs = null;
            if (leaveConfig?.reviewChannelId) {
              hrLogs = interaction.guild?.channels.cache.get(leaveConfig.reviewChannelId) as any;
            }
            if (!hrLogs) {
              hrLogs = interaction.guild?.channels.cache.find((c: any) => c.name.includes("إجازة") || c.name.includes("hr")) as any;
            }
            if (!hrLogs) {
              hrLogs = interaction.guild?.channels.cache.find((c: any) => c.type === 0) as any;
            }

            if (hrLogs) {
              await hrLogs.send({ embeds: [embed], components: [row] });
            }

            await interaction.editReply({ content: "✅ تم إحالة طلب الإجازة الخاص بك لجهاز الموارد البشرية بنجاح ومراجعته جارية!" });
            addLiveBotLog(`Employee HR Leave request submission dispatched: ${interaction.user.tag}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `❌ عطل في البث: ${err.message}` });
          }
          return;
        }

        // Resignation request form submit
        if (customId === 'hr_resignation_modal') {
          await interaction.deferReply({ ephemeral: true });
          try {
            const resignReason = interaction.fields.getTextInputValue('resignation_reason');

            const embed = new EmbedBuilder()
              .setTitle("🚪 طلب استقالة إدارية رسمية جديد")
              .setDescription(`قدّم بواسطة الموظف الإداري: ${interaction.user} (${interaction.user.tag})`)
              .setColor(15158332)
              .addFields(
                { name: "🏷️ نوع التماس", value: "استقالة رسمية 🚪", inline: true },
                { name: "📝 شرح الأسباب والالتزام بالتسليم", value: resignReason || "غير محدد", inline: false }
              )
              .setTimestamp();

            const row = new ActionRowBuilder<any>().addComponents(
              new ButtonBuilder()
                .setCustomId(`hr_approve_resignation_${interaction.user.id}`)
                .setLabel("موافقة واعتماد وبدء سحب الرتب 🚪 Approve & Demote")
                .setStyle(ButtonStyle.Success),
              new ButtonBuilder()
                .setCustomId(`hr_reject_resignation_${interaction.user.id}`)
                .setLabel("مرفوضة ❌ Dismiss")
                .setStyle(ButtonStyle.Danger)
            );

            let hrLogs = null;
            if (leaveConfig?.reviewChannelId) {
              hrLogs = interaction.guild?.channels.cache.get(leaveConfig.reviewChannelId) as any;
            }
            if (!hrLogs) {
              hrLogs = interaction.guild?.channels.cache.find((c: any) => c.name.includes("إجازة") || c.name.includes("hr")) as any;
            }
            if (!hrLogs) {
              hrLogs = interaction.guild?.channels.cache.find((c: any) => c.type === 0) as any;
            }

            if (hrLogs) {
              await hrLogs.send({ embeds: [embed], components: [row] });
            }

            await interaction.editReply({ content: "✅ تم إحالة طلب الاستقالة الخاص بك للإدارة العليا للمراجعة وسحب التكاليف." });
            addLiveBotLog(`Employee HR Resignation request submission dispatched: ${interaction.user.tag}`, 'EVENT');
          } catch (err: any) {
            await interaction.editReply({ content: `❌ عطل في البث: ${err.message}` });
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
          `Processing command... 🤖 System intact! Direct integrations can be enabled securely through your workspace's Settings menu.`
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
      return res.status(403).json({ status: "error", message: "يجب إدخال كود اشتراك نشط لتفعيله واستضافته أونلاين!" });
    }

    const subData = loadSubscriptions();
    const foundKey = subData.keys.find((k: any) => k.key.toUpperCase() === cleanKey);

    if (!foundKey) {
      return res.status(403).json({ status: "error", message: "كود الاشتراك المُدخل غير صحيح أو غير متواجد بسجلات الاستضافة!" });
    }

    // Expired check
    if (foundKey.status === "expired") {
      return res.status(403).json({ status: "error", message: "كود الاشتراك هذا انتهت صلاحية إيجاره بالفعل!" });
    }

    if (foundKey.status === "active" && foundKey.expiresAt && foundKey.expiresAt !== "lifetime") {
      const expDate = new Date(foundKey.expiresAt);
      if (expDate.getTime() < Date.now()) {
        foundKey.status = "expired";
        saveSubscriptions(subData);
        return res.status(403).json({ status: "error", message: "كود الاشتراك منتهي الصلاحية!" });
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
      return res.status(400).json({ valid: false, message: "الكود مطلوب" });
    }

    const subData = loadSubscriptions();
    const cleanKey = key.toString().trim().toUpperCase();
    const found = subData.keys.find((k: any) => k.key.toUpperCase() === cleanKey);

    if (!found) {
      return res.json({ valid: false, message: "كود التفعيل غير صالح أو غير موجود!" });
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
      return res.json({ valid: false, status: "expired", message: "كود التفعيل هذا انتهى اشتراكه!" });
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
      return res.status(400).json({ status: "error", message: "الرجاء إدخال كود التفعيل" });
    }

    const subData = loadSubscriptions();
    const cleanKey = key.toString().trim().toUpperCase();
    const index = subData.keys.findIndex((k: any) => k.key.toUpperCase() === cleanKey);

    if (index === -1) {
      return res.status(404).json({ status: "error", message: "كود التفعيل غير صحيح!" });
    }

    const found = subData.keys[index];

    if (found.status === "expired") {
      return res.status(400).json({ status: "error", message: "كود التفعيل هذا منتهي الصلاحية بالفعل!" });
    }

    if (found.status === "active") {
      // If active, allow verification pass
      return res.json({ 
        status: "success", 
        message: "هذا الكود مفعل ونشط بالفعل!", 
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
      message: `تم تفعيل الاشتراك بنجاح لمدة (${found.duration})!`,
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
      return res.status(400).json({ success: false, message: "رمز الإدارة مطلوب" });
    }

    const subData = loadSubscriptions();
    if (code.toString().trim() === subData.masterCode) {
      return res.json({ success: true, message: "تم تسجيل الدخول كمسؤول بنجاح" });
    }

    return res.status(401).json({ success: false, message: "رمز الإدارة غير صحيح!" });
  });

  // 4. Admin fetch all keys
  app.post("/api/subscription/admin/keys", (req, res) => {
    const { adminCode } = req.body;
    const subData = loadSubscriptions();

    if (!adminCode || adminCode.toString().trim() !== subData.masterCode) {
      return res.status(403).json({ status: "error", message: "غير مصرح لك باستعراض المفاتيح!" });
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
      return res.status(403).json({ status: "error", message: "غير مصرح لك بتوليد مفاتيح!" });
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
      message: `تم توليد عدد ${numCount} من الأكواد بنجاح.`,
      keys: generated
    });
  });

  // 6. Admin delete key
  app.post("/api/subscription/admin/delete", (req, res) => {
    const { adminCode, keyToDelete } = req.body;
    const subData = loadSubscriptions();

    if (!adminCode || adminCode.toString().trim() !== subData.masterCode) {
      return res.status(403).json({ status: "error", message: "غير مصرح لك بحذف المفاتيح!" });
    }

    const filtered = subData.keys.filter((k: any) => k.key.toUpperCase() !== keyToDelete.toString().trim().toUpperCase());
    
    if (filtered.length === subData.keys.length) {
      return res.status(404).json({ status: "error", message: "لم يتم العثور على المفتاح المطلوب تدميره" });
    }

    subData.keys = filtered;
    saveSubscriptions(subData);

    return res.json({
      status: "success",
      message: "تم تدمير وحذف كود الاشتراك هذا بنجاح من قاعدة البيانات!"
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
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();
