// Built-in emoji set: no network request and no API key needed.
const split = (s) => s.trim().split(/\s+/);

export const EMOJI_CATEGORIES = [
  {
    id: 'smileys',
    icon: '😀',
    label: 'Smileys',
    emojis: split(
      '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😙 😋 😛 😜 🤪 😝 🤗 🤭 🤫 🤔 🤐 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 ☹️ 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 💩 🤡 👻 👽 🤖',
    ),
  },
  {
    id: 'people',
    icon: '👍',
    label: 'People',
    emojis: split(
      '👍 👎 👌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 🤝 🙏 👏 🙌 👐 🤲 💪 🦾 🧠 👀 👁️ 👅 👄 👶 🧒 👦 👧 🧑 👨 👩 🧔 👴 👵 🙋 🙆 🙅 🤷 🤦 💁 🙇 🕺 💃 🚶 🏃',
    ),
  },
  {
    id: 'hearts',
    icon: '❤️',
    label: 'Hearts',
    emojis: split(
      '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ♥️ 💋 💯 💢 💥 💫 💦 💨 🔥 ✨ ⭐ 🌟 ⚡ 🎉 🎊 🎈 🎁 🏆 🥇 🎯',
    ),
  },
  {
    id: 'nature',
    icon: '🐶',
    label: 'Nature',
    emojis: split(
      '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🦅 🦉 🐺 🐴 🦄 🐝 🦋 🐌 🐞 🐢 🐍 🐙 🐬 🐳 🦈 🌸 🌹 🌻 🌼 🌷 🌴 🌵 🍀 🍁 🌍 🌙 ☀️ ⛅ ☁️ 🌧️ ⛈️ ❄️ 🌈',
    ),
  },
  {
    id: 'food',
    icon: '🍕',
    label: 'Food',
    emojis: split(
      '🍎 🍊 🍋 🍌 🍉 🍇 🍓 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🥑 🌽 🥕 🍞 🧀 🍳 🥞 🍗 🍖 🌭 🍔 🍟 🍕 🌮 🌯 🍝 🍜 🍣 🍤 🍚 🍦 🍩 🍪 🎂 🍰 🍫 🍬 ☕ 🍵 🥤 🍺 🍷 🥂',
    ),
  },
  {
    id: 'activity',
    icon: '⚽',
    label: 'Activity',
    emojis: split(
      '⚽ 🏀 🏈 ⚾ 🎾 🏐 🏉 🎱 🏓 🏸 🥊 🎮 🕹️ 🎲 🎵 🎶 🎤 🎧 🎸 🎹 🥁 🎬 📷 📚 ✈️ 🚗 🚕 🚌 🏍️ 🚲 🚀 🏠 🏝️ ⛰️ 🗺️',
    ),
  },
  {
    id: 'symbols',
    icon: '✅',
    label: 'Symbols',
    emojis: split(
      '✅ ❌ ❓ ❗ ‼️ ⚠️ 🚫 ✔️ ➕ ➖ ➡️ ⬅️ ⬆️ ⬇️ 🔔 🔕 🔒 🔓 🔑 📌 📎 ✏️ 📝 📅 ⏰ 💡 🔋 📱 💻 🖥️ 💰 💳 🎵',
    ),
  },
];

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
