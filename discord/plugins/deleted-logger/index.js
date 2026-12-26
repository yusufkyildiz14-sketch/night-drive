(() => {
  // Night Drive · Deleted Logger
  // Keeps deleted messages on screen with a red highlight and saves a log of them.
  // Runs only inside this phone's Revenge app. Sends nothing anywhere.
  const { metro, patcher, plugin, storage: vdStorage, ui, logger } = vendetta;
  const { React, ReactNative: RN, FluxDispatcher } = metro.common;
  const { Forms } = ui.components;

  const RED_BG = "#E5383B2E";
  const RED_BAR = "#E5383BFF";
  const RED_TEXT = "#FF6B6E";
  const MAX_LOG = 1000;

  const store = plugin.storage;
  store.log ??= [];
  store.keepOwn ??= true;

  const deleted = new Set();   // message ids shown red this session
  const unpatches = [];

  const MessageStore = metro.findByStoreName("MessageStore");
  const ChannelStore = metro.findByStoreName("ChannelStore");
  const GuildStore = metro.findByStoreName("GuildStore");
  const UserStore = metro.findByStoreName("UserStore");
  const RowManager = metro.findByName("RowManager");

  function channelLabel(channelId) {
    try {
      const ch = ChannelStore?.getChannel(channelId);
      if (!ch) return "unknown channel";
      if (ch.guild_id) {
        const g = GuildStore?.getGuild(ch.guild_id);
        return (g ? g.name + " · " : "") + "#" + (ch.name || "channel");
      }
      if (ch.name) return ch.name;
      const ids = ch.recipients || [];
      const names = ids.map(id => UserStore?.getUser(id)?.username).filter(Boolean);
      return names.length ? "DM · " + names.join(", ") : "DM";
    } catch { return "unknown channel"; }
  }

  function save(msg, channelId) {
    try {
      const author = msg.author || {};
      const entry = {
        id: msg.id,
        channel: channelLabel(channelId),
        author: author.globalName || author.global_name || author.username || "unknown",
        content: msg.content || "",
        files: (msg.attachments || []).map(a => a.filename || a.url).filter(Boolean),
        sent: String(msg.timestamp || ""),
        deletedAt: Date.now(),
      };
      const log = store.log.filter(e => e.id !== entry.id);
      log.unshift(entry);
      store.log = log.slice(0, MAX_LOG);
    } catch (e) { logger.error("save failed", e); }
  }

  // Turn a delete into "keep it, mark it red". Returns the replacement event, or null to let it through.
  function keep(channelId, id) {
    const msg = MessageStore?.getMessage(channelId, id);
    if (!msg) return null;
    if (msg.state && msg.state !== "SENT") return null;            // unsent / failed messages: let them go
    const me = UserStore?.getCurrentUser()?.id;
    if (!store.keepOwn && msg.author?.id === me) return null;
    if (!deleted.has(id)) save(msg, channelId);
    deleted.add(id);
    return { id, channel_id: channelId, guild_id: msg.guild_id, content: msg.content };
  }

  unpatches.push(patcher.before("dispatch", FluxDispatcher, (args) => {
    try {
      const ev = args[0];
      if (!ev || ev.__ndLogger) return;
      if (ev.type === "MESSAGE_DELETE") {
        const m = keep(ev.channelId, ev.id);
        if (m) args[0] = { type: "MESSAGE_UPDATE", message: m, __ndLogger: true };
      } else if (ev.type === "MESSAGE_DELETE_BULK") {
        const kept = [];
        const rest = [];
        for (const id of ev.ids || []) (keep(ev.channelId, id) ? kept : rest).push(id);
        if (!kept.length) return;
        args[0] = { ...ev, ids: rest, __ndLogger: true };
        setTimeout(() => {
          for (const id of kept) {
            const msg = MessageStore?.getMessage(ev.channelId, id);
            if (msg) FluxDispatcher.dispatch({ type: "MESSAGE_UPDATE", __ndLogger: true,
              message: { id, channel_id: ev.channelId, guild_id: msg.guild_id, content: msg.content } });
          }
        }, 0);
      }
    } catch (e) { logger.error("dispatch patch failed", e); }
  }));

  if (RowManager?.prototype?.generate) {
    unpatches.push(patcher.after("generate", RowManager.prototype, ([data], row) => {
      try {
        if (data?.rowType !== 1 || !deleted.has(data.message?.id) || !row) return;
        row.backgroundHighlight = {
          ...(row.backgroundHighlight || {}),
          backgroundColor: RN.processColor(RED_BG),
          gutterColor: RN.processColor(RED_BAR),
        };
        if (row.message) {
          row.message.edited = "deleted";
          row.message.textColor = RN.processColor(RED_TEXT);
        }
        // Discord marks the row "unchanged" (0) because the message itself didn't change,
        // so the native list wouldn't repaint it. 1 = changed: repaint now.
        if (!row.changeType) row.changeType = 1;
      } catch (e) { logger.error("row patch failed", e); }
    }));
  } else {
    logger.error("RowManager not found: deleted messages are saved but can't be coloured");
  }

  function fmt(ts) {
    try { return new Date(ts).toLocaleString(); } catch { return ""; }
  }

  function Settings() {
    vdStorage.useProxy(store);
    const [open, setOpen] = React.useState(null);
    const log = store.log || [];
    return React.createElement(RN.ScrollView, { style: { flex: 1 } },
      React.createElement(Forms.FormSection, { title: "Options" },
        React.createElement(Forms.FormSwitchRow, {
          label: "Keep my own deleted messages",
          subLabel: "Off = only other people's deletes are kept",
          value: store.keepOwn,
          onValueChange: v => { store.keepOwn = v; },
        }),
        React.createElement(Forms.FormRow, {
          label: "Clear saved log (" + log.length + ")",
          onPress: () => ui.alerts.showConfirmationAlert({
            title: "Clear the log?",
            content: "This deletes every saved message from this list.",
            confirmText: "Clear",
            cancelText: "Cancel",
            confirmColor: "red",
            onConfirm: () => { store.log = []; },
          }),
        }),
      ),
      React.createElement(Forms.FormSection, { title: "Deleted messages (newest first)" },
        log.length === 0
          ? React.createElement(Forms.FormRow, { label: "Nothing saved yet" })
          : log.map(e => React.createElement(Forms.FormRow, {
              key: e.id,
              label: e.author + "  ·  " + e.channel,
              subLabel: (open === e.id ? e.content : (e.content.length > 120 ? e.content.slice(0, 120) + "…" : e.content))
                + (e.files.length ? "\n📎 " + e.files.join(", ") : "")
                + "\nDeleted " + fmt(e.deletedAt),
              onPress: () => setOpen(open === e.id ? null : e.id),
              onLongPress: () => {
                metro.common.clipboard.setString(e.content);
                ui.toasts.showToast("Copied");
              },
            }))
      ),
    );
  }

  return {
    onUnload() {
      for (const u of unpatches) { try { u(); } catch {} }
      deleted.clear();
    },
    settings: Settings,
  };
})()
