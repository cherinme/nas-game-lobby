export interface AvatarPreset {
  id: string;
  emoji: string;
  bg: string;
  label: string;
}

export const AVATAR_PRESETS: AvatarPreset[] = [
  { id: 'fox', emoji: '🦊', bg: 'from-orange-500 to-amber-500', label: '灵狐' },
  { id: 'cat', emoji: '🐱', bg: 'from-pink-500 to-rose-500', label: '橘猫' },
  { id: 'panda', emoji: '🐼', bg: 'from-slate-600 to-zinc-800', label: '熊猫' },
  { id: 'shiba', emoji: '🐶', bg: 'from-yellow-500 to-orange-500', label: '柴犬' },
  { id: 'frog', emoji: '🐸', bg: 'from-emerald-500 to-green-600', label: '青蛙' },
  { id: 'octo', emoji: '🐙', bg: 'from-purple-500 to-fuchsia-600', label: '章鱼' },
  { id: 'penguin', emoji: '🐧', bg: 'from-sky-500 to-blue-600', label: '企鹅' },
  { id: 'dragon', emoji: '🐲', bg: 'from-red-500 to-orange-600', label: '神龙' },
  { id: 'unicorn', emoji: '🦄', bg: 'from-violet-500 to-pink-500', label: '独角兽' },
  { id: 'alien', emoji: '👾', bg: 'from-indigo-500 to-cyan-500', label: '像素怪' },
  { id: 'robot', emoji: '🤖', bg: 'from-cyan-600 to-slate-700', label: '机甲' },
  { id: 'koala', emoji: '🐨', bg: 'from-teal-500 to-emerald-600', label: '考拉' },
];

export function getAvatarPreset(id: string): AvatarPreset {
  return AVATAR_PRESETS.find((item) => item.id === id) ?? AVATAR_PRESETS[0];
}
